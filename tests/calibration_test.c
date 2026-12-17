#include "calibration.h"
#include "framework.h"
#include <assert.h>
#include <math.h>
#include <setjmp.h>
#include <stdio.h>

static calibration_angle_t grid[CAL_GRID_SIZE][CAL_GRID_SIZE];
static TaskHandle_t run;
static void *context;
static jmp_buf done;
static unsigned received, attempts, waits;

int xTaskCreate(TaskHandle_t entry, const char *name, unsigned depth,
                void *arg, unsigned priority, TaskHandle_t *handle)
{
    (void)name;
    (void)depth;
    (void)priority;
    context = arg;
    run = *handle = entry;
    return pdPASS;
}

bool message_receive(message_handle_t channel, void *item, uint32_t size)
{
    assert(channel == parser_to_calibration && size == sizeof(point_t));
    if (received == 3) return false;
    *(point_t *)item = received==2 ? (point_t){0,0,0,POINT_ANGLE} :
                      (point_t){12000, 0, received ? 8000 : 0, POINT_PLANE};
    ++received;
    return true;
}

bool message_send(message_handle_t channel, const void *item, uint32_t size)
{
    const position_msg_t *p = item;
    assert(channel == calibration_to_encoder && size == sizeof(*p));
    assert(p->wx == (received==3 ? 32768 : 57742) && p->wy == 32768);
    return ++attempts > 1;
}

void message_wait(message_handle_t channel, message_event_t event)
{
    if (channel == parser_to_calibration && event == WAIT_DATA) longjmp(done, 1);
    assert(channel == calibration_to_encoder && event == WAIT_SPACE);
    ++waits;
}

static unsigned corrected(double u, double urad)
{
    return 32768 + lround((atan(u) + urad * 1e-6) * 32767 / (22 * acos(-1) / 180));
}

static unsigned word(double u)
{
    return corrected(u, 0);
}

int main(void)
{
    pram_t params = PRAM_DEFAULTS;
    params.center_x_mm = params.center_y_mm = 400;
    calibration_config_t cfg = {&params, grid};
    position_msg_t out;
    point_t p = {20000, 20000, 10000};
    assert(calibration_compute(&cfg, &p, &out));
    assert(out.wx == 32768 && out.wy == 32768);
    params.work_half_mm = 200;
    p = (point_t){25000,20000,5000};
    assert(calibration_compute(&cfg, &p, &out));
    ++p.x;
    assert(!calibration_compute(&cfg, &p, &out));
    p.h = 10000;
    assert(calibration_compute(&cfg, &p, &out));
    params.work_half_mm = 0;
    for (int i = 0; i <= 40000; i += 500) {
        p = (point_t){i, 40000 - i, 10000};
        assert(calibration_compute(&cfg, &p, &out));
        assert(out.wx == word((i - 20000) / 50000.0));
        assert(out.wy == word((20000 - i) / 50000.0));
    }

    grid[40][40].dtheta_x = 1000;
    grid[40][41].dtheta_y = -2000;
    grid[41][40].dtheta_x = -3000;
    grid[41][41].dtheta_y = 4000;
    for (int k = 1; k <= 2; ++k) {
        p = (point_t){20000 + 125*k, 20000 + 375*k, 10000*k};
        assert(calibration_compute(&cfg, &p, &out));
        assert(out.wx == corrected(.0025, -1500));
        assert(out.wy == corrected(.0075, 625));
    }

    out = (position_msg_t){1, 2};
    p = (point_t){40001, 20000, 10000};
    assert(!calibration_compute(&cfg, &p, &out)); /* outside grid */
    grid[80][80].dtheta_y = 5000;
    p = (point_t){40000, 40000, 10000};
    assert(!calibration_compute(&cfg, &p, &out)); /* exceeds 22 degrees */
    assert(out.wx == 1 && out.wy == 2);
    cfg.grid = NULL;
    assert(calibration_compute(&cfg, &p, &out) && out.wx == word(.4));
    p.x = 40500;
    assert(!calibration_compute(&cfg, &p, &out));

    params.center_x_mm = params.center_y_mm = 0;
    cfg.grid = grid;
    grid[40][70].dtheta_x = 1200;
    p = (point_t){12000, 0, 8000};
    assert(calibration_compute(&cfg, &p, &out) && out.wx == corrected(.3, 1200));
    assert(out.wx != word(.3 + .0012)); /* atan first, even away from center */
    grid[0][0] = (calibration_angle_t){-5000, 0};
    p = (point_t){-20000, -20000, 10000};
    assert(!calibration_compute(&cfg, &p, &out));
    grid[0][0] = (calibration_angle_t){1000, 2000};
    assert(calibration_compute(&cfg, &p, &out));
    assert(out.wx == corrected(-.4, 1000) && out.wy == corrected(-.4, 2000));
    /* 直控跳过非零场中心及非零补偿，仍受工作半幅和光学半角限制。 */
    params.center_x_mm=12;
    p=(point_t){0,0,0,POINT_ANGLE};
    assert(calibration_compute(&cfg,&p,&out) && out.wx==32768 && out.wy==32768);
    p.x=383972; p.y=-383972;
    assert(calibration_compute(&cfg,&p,&out) && out.wx==65535 && out.wy==1);
    --p.y;
    assert(!calibration_compute(&cfg,&p,&out) && out.wx==65535 && out.wy==1);
    params.work_half_mm=200;
    p.x=197395; p.y=-197395;
    assert(calibration_compute(&cfg,&p,&out));
    ++p.x;
    assert(!calibration_compute(&cfg,&p,&out));
    params.work_half_mm=params.center_x_mm=0;
    p.type=99;
    assert(!calibration_compute(&cfg,&p,&out));
    assert(calibration_start(&cfg) && !calibration_start(&cfg));
    if (!setjmp(done)) run(context);
    assert(received == 3 && attempts == 3 && waits == 1);
    puts("PASS calibration mapping, interpolation, limits, discard and retry");
}
