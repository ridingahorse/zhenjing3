#include "calibration.h"
#include "framework.h"
#include <math.h>

#define DEG_TO_RAD 0.01745329252f

static float bilinear(float a, float b, float c, float d, float x, float y)
{
    float top = a + x * (b - a);
    float bottom = c + x * (d - c);
    return top + y * (bottom - top);
}

/* 网格始终按未补偿的归一化坐标索引，插值结果加到两轴投影角。 */
static bool compensate(const calibration_config_t *config, float u, float v,
                       float *tx, float *ty)
{
    const pram_t *p = config->params;
    const calibration_angle_t (*grid)[CAL_GRID_SIZE] = config->grid;
    const float step = p->grid_step_mm / p->z_ref_mm;
    const float lsb = p->angle_lsb_rad;
    const unsigned last = CAL_GRID_SIZE - 1U;
    const float half = last * 0.5f;
    float x = u / step;
    float y = v / step;
    if (!(fabsf(x) <= half && fabsf(y) <= half)) return false;

    /* 最后一行、列属于末格，插值权重为 1。 */
    x += half;
    y += half;
    unsigned i = x >= last ? last - 1U : (unsigned)x;
    unsigned j = y >= last ? last - 1U : (unsigned)y;
    x -= i;
    y -= j;
    const calibration_angle_t *a = &grid[j][i];
    const calibration_angle_t *b = &grid[j + 1U][i];
    *tx += bilinear(a[0].dtheta_x, a[1].dtheta_x, b[0].dtheta_x, b[1].dtheta_x, x, y) * lsb;
    *ty += bilinear(a[0].dtheta_y, a[1].dtheta_y, b[0].dtheta_y, b[1].dtheta_y, x, y) * lsb;
    return true;
}

bool calibration_angle_allowed(const pram_t *p, int32_t x_urad, int32_t y_urad)
{
    float limit = p->angle_max_deg * DEG_TO_RAD;
    if (p->work_half_mm > 0.0f) {
        float work = atanf(p->work_half_mm / p->z_ref_mm);
        if (work < limit) limit = work;
    }
    return fabsf((float)x_urad) * 1e-6f <= limit &&
           fabsf((float)y_urad) * 1e-6f <= limit;
}

static bool map_angles(float angle_max, float tx, float ty, position_msg_t *position)
{
    if (!(fabsf(tx) <= angle_max && fabsf(ty) <= angle_max)) return false;

    const float scale = 32767.0f / angle_max;
    position->wx = 32768L + lroundf(tx * scale);
    position->wy = 32768L + lroundf(ty * scale);
    return true;
}

bool calibration_compute(const calibration_config_t *config, const point_t *point,
                         position_msg_t *position)
{
    if (!config || !config->params || !point || !position) return false;

    const pram_t *p = config->params;
    const float angle_max = p->angle_max_deg * DEG_TO_RAD;
    if (point->type == POINT_ANGLE) {
        if (!calibration_angle_allowed(p, point->x, point->y)) return false;
        return map_angles(angle_max, point->x * 1e-6f, point->y * 1e-6f, position);
    }
    if (point->type != POINT_PLANE || !point->h) return false;

    /* 统一换算为微米，再按靶面距离归一化。 */
    const float um_per_mm = 1000.0f;
    float z = point->h * POINT_Z_UM;
    float u = (point->x * POINT_XY_UM - p->center_x_mm * um_per_mm) / z;
    float v = (point->y * POINT_XY_UM - p->center_y_mm * um_per_mm) / z;
    if (p->work_half_mm > 0.0f) {
        float limit = p->work_half_mm / p->z_ref_mm;
        if (fabsf(u) > limit || fabsf(v) > limit) return false;
    }

    float tx = atanf(u);
    float ty = atanf(v);
    if (config->grid && !compensate(config, u, v, &tx, &ty)) return false;
    return map_angles(angle_max, tx, ty, position);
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
    if (task || !config || !config->params) return false;
    return xTaskCreate(calibration_task, "calibration", 320, (void *)config, 4, &task) == pdPASS;
}
