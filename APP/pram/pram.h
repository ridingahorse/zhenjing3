#ifndef APP_PRAM_H
#define APP_PRAM_H
#include <stdbool.h>
#include <stdint.h>

/* 表尺寸和间距是角度表的索引约定，工作半幅上限随之确定。 */
#define PRAM_GRID_SIZE 81U
#define PRAM_GRID_STEP_MM 10.0f
#define PRAM_GRID_HALF_MM ((PRAM_GRID_SIZE - 1U) * 0.5f * PRAM_GRID_STEP_MM)

/* 0x0304 仅保留旧参数协议的毫米单位，实际角度表使用 0x0305。 */
/* 唯一注册表。ID 不随字段顺序改变。RW 含两端，RW_LT 不含上限，RO 固定。 */
/*    ID      字段             默认值              权限    下限       上限 */
#define PRAM_FIELDS(X) \
    X(0x0001, center_x_mm,     0.0f,              RW,    -655.36f, 1310.70f) \
    X(0x0002, center_y_mm,     0.0f,              RW,    -655.36f, 1310.70f) \
    X(0x0003, work_half_mm,    0.0f,              RW_LT,  0.0f,    PRAM_GRID_HALF_MM) \
    X(0x0301, z_ref_mm,        1000.0f,           RO,     0,       0) \
    X(0x0302, angle_max_deg,   22.0f,             RO,     0,       0) \
    X(0x0303, grid_step_mm,    PRAM_GRID_STEP_MM, RO,     0,       0) \
    X(0x0304, delta_lsb_mm,    0.001f,            RO,     0,       0) \
    X(0x0305, angle_lsb_rad,   1.0e-6f,           RO,     0,       0)

#define PRAM_MEMBER(id, name, init, mode, min, max) float name;
typedef struct { PRAM_FIELDS(PRAM_MEMBER) } pram_t;
#undef PRAM_MEMBER
#define PRAM_INITIAL(id, name, init, mode, min, max) .name = (init),
#define PRAM_DEFAULTS { PRAM_FIELDS(PRAM_INITIAL) }

/* 实时路径直接读字段，地址在启动和在线更新时均保持不变。 */
extern const pram_t *const g_pram;
bool pram_init(void);

/* 0x11 / 0x12 保留原有 V1 格式。0x13 / 0x14 按 ID 批量读写。 */
uint8_t pram_read_cmd(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity);
uint8_t pram_write_cmd(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity);
uint8_t pram_read_ids_cmd(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity);
uint8_t pram_write_ids_cmd(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity);
#endif
