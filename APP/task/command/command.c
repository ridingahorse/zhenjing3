#include "command.h"
#include "calibration_table/calibration_update.h"
#include "app_dma.h"
#include "parser.h"
#include "param.h"
#include "framework.h"
#include <string.h>

/* 回显用于联调。POINT 的 argv 已由 parser 替换为入环结果。 */
static uint8_t copy_reply(uint8_t argc, const uint8_t *argv,
                          uint8_t *reply, uint8_t capacity)
{
    if (argc > capacity) return 0;
    memcpy(reply, argv, argc);
    return argc;
}

static const calibration_config_t *settings;
static uint8_t device_info(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity);

/* 只计算，不进入位置通道。STM32 小端顺序为 wx、wy。 */
static uint8_t preview(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity)
{
    if (!capacity) return 0;
    if (argc != 6 || capacity < 4) {
        reply[0] = CMD_BAD_LENGTH;
        return 1;
    }
    point_t point = parser_decode_point(argv, true);
    position_msg_t position;
    if (!calibration_compute(settings, &point, &position)) {
        reply[0] = CMD_INVALID_POINT;
        return 1;
    }
    memcpy(reply, &position.wx, 2);
    memcpy(reply + 2, &position.wy, 2);
    return 4;
}

/* 返回 5 个参数，顺序为 0x01~0x05，各为小端 uint16。 */
static uint8_t get_params(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity)
{
    (void)argv;
    if (!capacity) return 0;
    if (argc || capacity < PARAM_COUNT * 2) {
        reply[0] = CMD_BAD_LENGTH;
        return 1;
    }
    const param_table_t *table = param_table();
    const uint16_t values[PARAM_COUNT] = {
        table->center_x, table->center_y, table->t1_us,
        table->t2_100us, table->theta_max,
    };
    for (unsigned i = 0; i < PARAM_COUNT; ++i) {
        memcpy(reply + i * 2, &values[i], 2);
    }
    return (uint8_t)(PARAM_COUNT * 2);
}

/* 载荷 index(1) + value(2 小端)。成功回 0，失败回错误码。 */
static uint8_t set_param(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity)
{
    if (!capacity) return 0;
    if (argc != 3) {
        reply[0] = CMD_BAD_LENGTH;
        return 1;
    }
    uint16_t value = (uint16_t)(argv[1] | ((uint16_t)argv[2] << 8));
    if (!param_write(argv[0], value)) {
        reply[0] = CMD_PARAM_INVALID;
        return 1;
    }
    reply[0] = 0;
    return 1;
}

static const cmd_handler_t command_table[] = {
    [CMD_ECHO]  = copy_reply,
    [CMD_INFO]  = device_info,
    [CMD_PREVIEW] = preview,
    [CMD_GET_PARAMS] = get_params,
    [CMD_SET_PARAM] = set_param,
    [CMD_GRID] = calibration_update,
    [CMD_POINT] = copy_reply,
    [CMD_POINT_SIGNED] = copy_reply,
};

/* 版本、标志、两个小端 float 场中心(mm)、已注册命令码。 */
static uint8_t device_info(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity)
{
    (void)argv;
    if (!capacity) return 0;
    if (argc || capacity < 10) {
        reply[0] = CMD_BAD_LENGTH;
        return 1;
    }
    reply[0] = 1;
    reply[1] = (settings->grid ? 1U : 0U) | (app_dma_running() ? 2U : 0U);
    float cx, cy;
    calibration_get_center(settings, &cx, &cy);
    memcpy(reply + 2, &cx, 4);
    memcpy(reply + 6, &cy, 4);
    uint8_t len = 10;
    for (unsigned i = 0; i < sizeof(command_table) / sizeof(command_table[0]); ++i) {
        if (!command_table[i]) continue;
        if (len == capacity) {
            reply[0] = CMD_BUFFER_FULL;
            return 1;
        }
        reply[len++] = (uint8_t)i;
    }
    return len;
}

static void command_task(void *arg)
{
    (void)arg;
    enum { WAIT_COMMAND, EXECUTE_COMMAND, SEND_REPLY } state = WAIT_COMMAND;
    cmd_msg_t request, reply = {0};
    tx_msg_t tx = {0};

    for (;;) {
        switch (state) {
        case WAIT_COMMAND:
            if (message_receive(parser_to_command, &request, sizeof(request))) {
                state = EXECUTE_COMMAND;
            } else {
                message_wait(parser_to_command, WAIT_DATA);
            }
            break;
        case EXECUTE_COMMAND: {
            reply.cmd = request.cmd;
            int len = cmd_dispatch(command_table, sizeof(command_table) / sizeof(command_table[0]),
                                   request.cmd, request.len, request.payload,
                                   reply.payload, sizeof(reply.payload));
            if (len < 0) {
                reply.payload[0] = CMD_UNSUPPORTED;
                len = 1;
            }
            reply.len = (uint8_t)len;
            if (parser_pack(&reply, &tx)) state = SEND_REPLY;
            break;
        }
        case SEND_REPLY:
            if (message_send(command_to_uart, &tx, sizeof(tx))) {
                state = WAIT_COMMAND;
            } else {
                /* 只重试入环，不重复执行业务回调。 */
                message_wait(command_to_uart, WAIT_SPACE);
            }
            break;
        }
    }
}

bool command_start(const calibration_config_t *config)
{
    static TaskHandle_t task;
    if (task || !config) return false;
    settings = config;
    return xTaskCreate(command_task, "command", 1280, NULL, 2, &task) == pdPASS;
}
