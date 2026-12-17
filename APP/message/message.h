#ifndef APP_MESSAGE_H
#define APP_MESSAGE_H

#include <stdbool.h>
#include <stdint.h>

typedef struct {
    uint8_t cmd;
    uint8_t len;
    uint8_t payload[64];
} cmd_msg_t;

typedef struct {
    uint8_t len;
    uint8_t data[69]; /* HEAD + CMD + LEN + 64 字节载荷 + 可选 CRC + TAIL */
} tx_msg_t;

/* 线协议固定量化单位，不随参考距离或工作幅面改变。 */
#define POINT_XY_UM 20.0f
#define POINT_Z_UM 100.0f
enum { POINT_PLANE, POINT_ANGLE };
typedef struct {
    int32_t x, y;   /* PLANE: 20 µm，ANGLE: 1 µrad 绝对指令角 */
    uint16_t h;     /* PLANE: 0.1 mm，ANGLE: 0 */
    uint8_t type;
} point_t;

typedef struct {
    uint16_t wx, wy;  /* 偏移二进制，0x8000 为中心 */
} position_msg_t;

#define ENCODE_FRAME_WORDS 20U
typedef struct {
    uint32_t words[ENCODE_FRAME_WORDS];
} frame_msg_t;

/* 一个句柄对应一个 SPSC 环。每次收发一个完整元素。 */
typedef enum {
    uart_to_parser,        /* uint8_t，写端由 UART 驱动绑定 */
    parser_to_command,     /* cmd_msg_t */
    parser_to_calibration, /* point_t */
    calibration_to_encoder,/* position_msg_t */
    encoder_to_dma,        /* frame_msg_t */
    command_to_uart,       /* tx_msg_t，UART TXE 中断消费 */
    MESSAGE_COUNT
} message_handle_t;

bool message_init(void);
bool message_motion_idle(void);
bool message_send(message_handle_t handle, const void *item, uint32_t size);
bool message_receive(message_handle_t handle, void *item, uint32_t size);
/* 批量取完整消息，返回实际条数。每批最多唤醒一次写者。 */
uint32_t message_receive_batch(message_handle_t handle, void *items, uint32_t size, uint32_t limit);

/* 仅 RX 消费者调用。发生断流时清掉残留数据并返回 true。 */
bool message_rx_lost(void);

/* 仅任务调用，使用任务通知。 */
typedef enum { WAIT_DATA, WAIT_SPACE } message_event_t;
void message_wait(message_handle_t handle, message_event_t event);

#endif
