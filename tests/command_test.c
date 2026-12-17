/* Run real parser and command task state machines against in-memory channels. */
#include "framework.h"
#include "parser.h"
#include "command.h"
#include <assert.h>
#include <setjmp.h>
#include <stdio.h>
#include <string.h>

#ifndef TEST_FLASHDB
static bool idle_motion=true, stable_dma=true;
bool message_motion_idle(void) { return idle_motion; }
bool app_dma_stable(void) { return stable_dma; }
uint8_t calibration_update_cmd(uint8_t len, const uint8_t *data, uint8_t *reply, uint8_t capacity)
{
    assert(len == 1 && data[0] == 7 && capacity == 64);
    reply[0] = 9;
    return 1;
}

uint8_t pram_read_ids_cmd(uint8_t len, const uint8_t *data, uint8_t *reply, uint8_t capacity)
{
    (void)data;
    assert(!len && capacity == 64);
    reply[0] = 19;
    return 1;
}
uint8_t pram_write_ids_cmd(uint8_t len, const uint8_t *data, uint8_t *reply, uint8_t capacity)
{
    assert(len == 1 && data[0] == 7 && capacity == 64);
    reply[0] = 20;
    return 1;
}

#endif

static TaskHandle_t parser, command;
static const pram_t *parser_params;
static jmp_buf idle;
static tx_msg_t input, output;
static unsigned cursor, points;
static point_t last;
static cmd_msg_t request;
static bool queued;
static bool running;
bool app_dma_running(void) { return running; }

int xTaskCreate(TaskHandle_t entry, const char *name, unsigned depth,
                void *arg, unsigned priority, TaskHandle_t *handle)
{
    (void)depth;
    if (!strcmp(name, "parser")) parser_params = arg;
    (void)priority;
    if (!strcmp(name, "parser")) parser = entry;
    else command = entry;
    *handle = entry;
    return pdPASS;
}

bool message_rx_lost(void) { return false; }

bool message_receive(message_handle_t ch, void *data, uint32_t size)
{
    if (ch == uart_to_parser) {
        assert(size == 1);
        if (cursor == input.len) return false;
        *(uint8_t *)data = input.data[cursor++];
        return true;
    }
    assert(ch == parser_to_command && size == sizeof(request));
    if (!queued) return false;
    memcpy(data, &request, size);
    queued = false;
    return true;
}

bool message_send(message_handle_t ch, const void *data, uint32_t size)
{
    if (ch == parser_to_calibration) {
        assert(size == sizeof(last));
        memcpy(&last, data, size);
        ++points;
    } else if (ch == parser_to_command) {
        assert(!queued && size == sizeof(request));
        memcpy(&request, data, size);
        queued = true;
    } else {
        assert(ch == command_to_uart && size == sizeof(output));
        memcpy(&output, data, size);
    }
    return true;
}

void message_wait(message_handle_t ch, message_event_t event)
{
    assert(event == WAIT_DATA && (ch == parser_to_command || ch == uart_to_parser));
    longjmp(idle, 1);
}

static void exchange(cmd_msg_t msg, cmd_msg_t expected)
{
    tx_msg_t reply;
    expected.cmd = msg.cmd;
    assert(parser_pack(&msg, &input) && parser_pack(&expected, &reply));
    output.len = cursor = 0;
    if (!setjmp(idle)) parser((void *)parser_params);
    if (!setjmp(idle)) command(NULL);
    assert(output.len == reply.len && !memcmp(output.data, reply.data, reply.len));
}

#ifdef TEST_FLASHDB
/* A single live config serves device info, preview and queued points. */
void check_param_link(calibration_config_t *config)
{
    running = true;
    assert(config->params == g_pram && !config->grid);
    assert(parser_start(config->params) && command_start(config));
    const float x = 12.5f, y = -6.0f;
    cmd_msg_t write = {20,18,{2,2,2,0,0,0,0,0,1,0}};
    memcpy(write.payload+4, &y, 4);
    memcpy(write.payload+10, &x, 4);
    uint32_t crc = fdb_calc_crc32(0, write.payload, 14);
    memcpy(write.payload+14, &crc, 4);
    cmd_msg_t ack = write;
    ack.payload[1] = 1;
    crc = fdb_calc_crc32(0, ack.payload, 14);
    memcpy(ack.payload+14, &crc, 4);
    exchange(write, ack);
    cmd_msg_t read = {19,10,{2,2,2,0,1,0}};
    crc = fdb_calc_crc32(0, read.payload, 6);
    memcpy(read.payload+6, &crc, 4);
    exchange(read, ack);
    cmd_msg_t info = {0,18,{1,6,0,0,0,0,0,0,0,0,0,1,2,16,19,20,241,242}};
    memcpy(info.payload+2, &x, 4);
    memcpy(info.payload+6, &y, 4);
    exchange((cmd_msg_t){.cmd=1},info);
    cmd_msg_t point = {2,6,{0x71,0x02,0xd4,0xfe,0x10,0x27}};
    exchange(point,(cmd_msg_t){0,4,{0,128,0,128}});
    assert(!points);
    point.cmd=241;
    exchange(point,(cmd_msg_t){0});
    position_msg_t pos;
    assert(points==1 && calibration_compute(config,&last,&pos));
    assert(pos.wx==32768 && pos.wy==32768 && g_pram->work_half_mm==250);
    puts("PASS live ID write/read -> device info, preview, parser, queued point and calibration");
}
#else
int main(void)
{
    static const pram_t params = PRAM_DEFAULTS;
    static const calibration_config_t config = {&params, NULL};
    assert(parser_start(&params) && command_start(&config));
    exchange((cmd_msg_t){.cmd=1}, (cmd_msg_t){0,18,{1,4,0,0,0,0,0,0,0,0,0,1,2,16,19,20,241,242}});
    exchange((cmd_msg_t){.cmd=17}, (cmd_msg_t){0,1,{1}});
    exchange((cmd_msg_t){18,1,{7}}, (cmd_msg_t){0,1,{1}});
    exchange((cmd_msg_t){.cmd=19}, (cmd_msg_t){0,1,{19}});
    exchange((cmd_msg_t){20,1,{7}}, (cmd_msg_t){0,1,{20}});
    exchange((cmd_msg_t){16,1,{7}}, (cmd_msg_t){0,1,{9}});
    exchange((cmd_msg_t){0,2,{85,170}}, (cmd_msg_t){0,2,{85,170}});
    exchange((cmd_msg_t){.cmd=2}, (cmd_msg_t){0,1,{2}});
    exchange((cmd_msg_t){2,6,{0}}, (cmd_msg_t){0,1,{4}});
    exchange((cmd_msg_t){2,6,{0,0,0,0,16,39}}, (cmd_msg_t){0,4,{0,128,0,128}});
    assert(points == 0);
    cmd_msg_t p = {241,6,{0x20,0xd1,0,0,0x40,0x1f}};
    exchange(p, (cmd_msg_t){0,1,{5}});
    assert(points == 0);
    running = true;
    exchange((cmd_msg_t){.cmd=1}, (cmd_msg_t){0,18,{1,6,0,0,0,0,0,0,0,0,0,1,2,16,19,20,241,242}});
    exchange(p, (cmd_msg_t){0});
    assert(points == 1 && last.x == -12000 && last.y == 0 && last.h == 8000);
    assert(last.type == POINT_PLANE);
    p.cmd = 240;
    exchange(p, (cmd_msg_t){0,1,{1}});
    p.cmd = 242;
    exchange(p, (cmd_msg_t){0,1,{2}});
    p = (cmd_msg_t){242,8,{0x18,0xfc,0xff,0xff,0xd0,0x07,0,0}};
    running=false;
    exchange(p, (cmd_msg_t){0,1,{5}});
    running=true;
    idle_motion=false;
    exchange(p, (cmd_msg_t){0,1,{8}});
    idle_motion=true;
    stable_dma=false;
    exchange(p, (cmd_msg_t){0,1,{8}});
    stable_dma=true;
    exchange((cmd_msg_t){242,8,{0,0,0,0x80}}, (cmd_msg_t){0,1,{4}});
    assert(points==1);
    exchange(p, (cmd_msg_t){0});
    assert(points==2 && last.type==POINT_ANGLE && last.x==-1000 && last.y==2000 && !last.h);
    position_msg_t out;
    assert(calibration_compute(&config,&last,&out) && out.wx==32683 && out.wy==32939);
    puts("PASS F0 rejected, F1 signed, F2 angles, busy, output off, bounds and preview");
}
#endif
