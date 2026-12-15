#include "calibration.h"
#include "param.h"
#include "framework.h"
#include <math.h>

#define ANGLE_MAX_DEFAULT 2200U
#define ANGLE_MAX_RAD_DEFAULT 0.3839724354f  /* 22.00 deg */
#define DEG_001_TO_RAD (3.14159265358979f / 18000.0f)
#define GRID_STEP     0.01f

void calibration_get_center(const calibration_config_t *config, float *cx_mm, float *cy_mm)
{
    if (!cx_mm || !cy_mm) return;
    if (config && config->params) {
        *cx_mm = config->params->center_x * 0.02f;
        *cy_mm = config->params->center_y * 0.02f;
    } else if (config) {
        *cx_mm = config->center_x_mm;
        *cy_mm = config->center_y_mm;
    } else {
        *cx_mm = 0.0f;
        *cy_mm = 0.0f;
    }
}

static float bilinear(float a, float b, float c, float d, float x, float y)
{
    float top = a + x * (b - a);
    float bottom = c + x * (d - c);
    return (top + y * (bottom - top)) * 1e-6f;
}

static bool compensate(const calibration_delta_t grid[][CAL_GRID_SIZE], float *u, float *v)
{
    const unsigned last = CAL_GRID_SIZE - 1U;
    const float half = last * 0.5f;
    float x = *u / GRID_STEP;
    float y = *v / GRID_STEP;
    if (!(fabsf(x) <= half && fabsf(y) <= half)) return false;

    /* 最后一行、列属于末格，插值权重为 1。 */
    x += half;
    y += half;
    unsigned i = x >= last ? last - 1U : (unsigned)x;
    unsigned j = y >= last ? last - 1U : (unsigned)y;
    x -= i;
    y -= j;
    const calibration_delta_t *a = &grid[j][i];
    const calibration_delta_t *b = &grid[j + 1U][i];
    *u -= bilinear(a[0].du, a[1].du, b[0].du, b[1].du, x, y);
    *v -= bilinear(a[0].dv, a[1].dv, b[0].dv, b[1].dv, x, y);
    return true;
}

bool calibration_compute(const calibration_config_t *config, const point_t *point,
                         position_msg_t *position)
{
    if (!config || !point || !position || !point->h) return false;

    /* 统一换算为微米，再按靶面距离归一化。 */
    float z = point->h * 100.0f;
    float cx, cy;
    calibration_get_center(config, &cx, &cy);
    float u = (point->x * 20.0f - cx * 1000.0f) / z;
    float v = (point->y * 20.0f - cy * 1000.0f) / z;
    if (config->grid && !compensate(config->grid, &u, &v)) return false;

    uint16_t theta = config->params ? config->params->theta_max : 0;
    if (!theta) theta = ANGLE_MAX_DEFAULT;
    float theta_max = theta == ANGLE_MAX_DEFAULT ? ANGLE_MAX_RAD_DEFAULT : theta * DEG_001_TO_RAD;

    float tx = atanf(u);
    float ty = atanf(v);
    if (!(fabsf(tx) <= theta_max && fabsf(ty) <= theta_max)) return false;

    const float scale = 32767.0f / theta_max;
    position->wx = 32768L + lroundf(tx * scale);
    position->wy = 32768L + lroundf(ty * scale);
    return true;
}

typedef enum {
    WAIT_POINT,
    CALIBRATE_POINT,
    SEND_POSITION
} calibration_state_t;

static void calibration_task(void *arg)
{
    const calibration_config_t *config = arg;
    calibration_state_t state = WAIT_POINT;
    point_t point;
    position_msg_t position;

    for (;;) {
        switch (state) {
        case WAIT_POINT:
            if (message_receive(parser_to_calibration, &point, sizeof(point))) {
                state = CALIBRATE_POINT;
            } else {
                message_wait(parser_to_calibration, WAIT_DATA);
            }
            break;

        case CALIBRATE_POINT:
            state = calibration_compute(config, &point, &position) ? SEND_POSITION : WAIT_POINT;
            break;

        case SEND_POSITION:
            if (message_send(calibration_to_encoder, &position, sizeof(position))) {
                state = WAIT_POINT;
            } else {
                message_wait(calibration_to_encoder, WAIT_SPACE);
            }
            break;
        }
    }
}

bool calibration_start(const calibration_config_t *config)
{
    static TaskHandle_t task;
    if (task || !config) return false;
    return xTaskCreate(calibration_task, "calibration", 320, (void *)config, 2, &task) == pdPASS;
}
