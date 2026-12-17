#ifndef APP_CALIBRATION_H
#define APP_CALIBRATION_H

#include "message.h"
#include "pram.h"

/* 参考面 z=1000 mm，网格间距 10 mm，行对应 v，列对应 u。 */
#define CAL_GRID_SIZE PRAM_GRID_SIZE
typedef struct {
    int16_t dtheta_x, dtheta_y;  /* 指令角减理想角，单位为 µrad */
} calibration_angle_t;

typedef struct {
    const pram_t *params;
    const calibration_angle_t (*grid)[CAL_GRID_SIZE]; /* NULL 表示零补偿 */
} calibration_config_t;

/* 校正任务只读。更新模块仅在流水线空闲、整表校验成功后替换 grid。 */
bool calibration_start(const calibration_config_t *config);

/* F2 不查表，按光学半角和已配置的工作半幅限制绝对指令角。 */
bool calibration_angle_allowed(const pram_t *params, int32_t x_urad, int32_t y_urad);

/* 单点计算，失败时不修改输出。 */
bool calibration_compute(const calibration_config_t *config, const point_t *point,
                         position_msg_t *position);

#endif
