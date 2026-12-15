#ifndef APP_PARAM_H
#define APP_PARAM_H

#include <stdbool.h>
#include <stdint.h>

/* 参数表索引，与参数表定义一致。 */
typedef enum {
    PARAM_CENTER_X = 0x01,  /* 0.02 mm/LSB，视场中心 cx */
    PARAM_CENTER_Y = 0x02,  /* 0.02 mm/LSB，视场中心 cy */
    PARAM_T1_US = 0x03,     /* 1 us/LSB，稳定等待 */
    PARAM_T2_100US = 0x04,  /* 100 us/LSB，灼烧时间 */
    PARAM_THETA_MAX = 0x05, /* 0.01 deg/LSB，光学半角上限 */
    PARAM_COUNT = 5
} param_index_t;

/* 上电从 conf 分区加载到 RAM 的参数表。其他任务通过 param_table() 只读。 */
typedef struct param_table {
    uint16_t center_x;  /* 0.02 mm/LSB，默认 0 */
    uint16_t center_y;  /* 0.02 mm/LSB，默认 0 */
    uint16_t t1_us;     /* 1 us/LSB，默认 1000 */
    uint16_t t2_100us;  /* 100 us/LSB，默认 500（50 ms） */
    uint16_t theta_max; /* 0.01 deg/LSB，默认 2200（22.00 deg） */
} param_table_t;

/* 启动时从 conf 分区（FlashDB KVDB）加载参数表到 RAM，缺失或非法项使用默认值。
 * FlashDB 不可用或分区内容无法识别时返回 false，此时 RAM 中仍为默认参数。 */
bool param_init(void);

/* 返回 RAM 中的参数表。初始化后只读，修改请调用 param_write()。 */
const param_table_t *param_table(void);

/* 按索引读取参数。索引非法返回 false。 */
bool param_read(uint8_t index, uint16_t *value);

/* 按索引校验并写入参数：先写 FlashDB，成功后再更新 RAM 并返回 true。
 * 索引或数值非法、存储失败时返回 false，RAM 保持不变。 */
bool param_write(uint8_t index, uint16_t value);

#endif /* APP_PARAM_H */
