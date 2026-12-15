#include "param.h"
#include "framework.h"
#include <stddef.h>
#include <string.h>

/* conf 分区独占 S4（64 KB），FlashDB 按 64 KB 单扇区挂载。
 * 单扇区 KVDB 写满后由本模块擦除分区并回写整张参数表。 */
#define PARAM_PART_NAME "conf"
#define PARAM_SECTOR_BYTES (64U * 1024U)
#define PARAM_SECTOR_MAGIC 0x30424446U /* FlashDB sector magic "FDB0" */

struct param_entry {
    const char *key;
    size_t offset;
    uint16_t def;
};

static const struct param_entry entries[PARAM_COUNT] = {
    [PARAM_CENTER_X - 1]  = {"cx", offsetof(param_table_t, center_x), 0},
    [PARAM_CENTER_Y - 1]  = {"cy", offsetof(param_table_t, center_y), 0},
    [PARAM_T1_US - 1]     = {"t1", offsetof(param_table_t, t1_us), 1000},
    [PARAM_T2_100US - 1]  = {"t2", offsetof(param_table_t, t2_100us), 500},
    [PARAM_THETA_MAX - 1] = {"theta", offsetof(param_table_t, theta_max), 2200},
};

static struct fdb_kvdb db;
static param_table_t current;
static bool ready;

static const struct param_entry *entry(uint8_t index)
{
    if (index < PARAM_CENTER_X || index > PARAM_THETA_MAX) return NULL;
    return &entries[index - PARAM_CENTER_X];
}

static uint16_t *field(param_table_t *table, const struct param_entry *e)
{
    return (uint16_t *)((uint8_t *)table + e->offset);
}

static uint16_t field_value(const param_table_t *table, const struct param_entry *e)
{
    uint16_t value;
    memcpy(&value, (const uint8_t *)table + e->offset, sizeof(value));
    return value;
}

static void set_defaults(void)
{
    for (unsigned i = 0; i < PARAM_COUNT; ++i) {
        *field(&current, &entries[i]) = entries[i].def;
    }
}

static bool value_valid(uint8_t index, uint16_t value)
{
    switch (index) {
    case PARAM_CENTER_X:
    case PARAM_CENTER_Y:
    case PARAM_T1_US:
    case PARAM_T2_100US:
        return true;
    case PARAM_THETA_MAX:
        return value != 0; /* 角度上限不能为 0，否则量化除零 */
    default:
        return false;
    }
}

/* 分区只允许空白，或已有本模块的 FlashDB 扇区头；避免误擦写未知内容。 */
static bool known_partition(const struct fal_partition *part)
{
    if (!part || part->len != PARAM_SECTOR_BYTES) return false;
    uint8_t head[12];
    if (fal_partition_read(part, 0, head, sizeof(head)) != sizeof(head)) return false;
    uint32_t magic;
    memcpy(&magic, head + 8, sizeof(magic));
    if (magic == PARAM_SECTOR_MAGIC) return true;

    uint32_t words[16];
    for (uint32_t off = 0; off < part->len; off += sizeof(words)) {
        if (fal_partition_read(part, off, (uint8_t *)words, sizeof(words)) !=
            (int)sizeof(words)) return false;
        for (unsigned i = 0; i < sizeof(words) / sizeof(words[0]); ++i) {
            if (words[i] != UINT32_MAX) return false;
        }
    }
    return true;
}

static bool kv_read(const char *key, uint16_t *value)
{
    uint8_t raw[2] = {0, 0};
    struct fdb_blob blob;
    if (fdb_kv_get_blob(&db, key, fdb_blob_make(&blob, raw, sizeof(raw))) != sizeof(raw))
        return false;
    *value = (uint16_t)(raw[0] | ((uint16_t)raw[1] << 8));
    return true;
}

static bool kv_write(const char *key, uint16_t value)
{
    uint8_t raw[2] = {(uint8_t)value, (uint8_t)(value >> 8)};
    struct fdb_blob blob;
    return fdb_kv_set_blob(&db, key, fdb_blob_make(&blob, raw, sizeof(raw))) == FDB_NO_ERR;
}

/* 单扇区写满后原地压缩：格式化 conf 扇区并回写整张参数表。 */
static bool rewrite_all(const param_table_t *table)
{
    if (fdb_kv_set_default(&db) != FDB_NO_ERR) return false;
    for (unsigned i = 0; i < PARAM_COUNT; ++i) {
        const struct param_entry *e = &entries[i];
        if (!kv_write(e->key, field_value(table, e))) return false;
    }
    return true;
}

bool param_init(void)
{
    set_defaults();
    ready = false;
    if (fal_init() <= 0) return false;
    if (!known_partition(fal_partition_find(PARAM_PART_NAME))) return false;

    memset(&db, 0, sizeof(db));
    uint32_t sec_size = PARAM_SECTOR_BYTES;
    fdb_kvdb_control(&db, FDB_KVDB_CTRL_SET_SEC_SIZE, &sec_size);
    if (fdb_kvdb_init(&db, "param", PARAM_PART_NAME, NULL, NULL) != FDB_NO_ERR)
        return false;
    ready = true;

    for (unsigned i = 0; i < PARAM_COUNT; ++i) {
        const struct param_entry *e = &entries[i];
        uint8_t index = (uint8_t)(i + PARAM_CENTER_X);
        uint16_t value;
        if (kv_read(e->key, &value) && value_valid(index, value))
            *field(&current, e) = value;
        else
            *field(&current, e) = e->def;
    }
    return true;
}

const param_table_t *param_table(void)
{
    return &current;
}

bool param_read(uint8_t index, uint16_t *value)
{
    const struct param_entry *e = entry(index);
    if (!e || !value) return false;
    *value = field_value(&current, e);
    return true;
}

bool param_write(uint8_t index, uint16_t value)
{
    const struct param_entry *e = entry(index);
    if (!e || !value_valid(index, value) || !ready) return false;

    param_table_t next = current;
    *field(&next, e) = value;
    if (!kv_write(e->key, value) && !rewrite_all(&next)) return false;

    /* 只更新发生变化的 16 位字段，读写并发时为原子访问。 */
    *field(&current, e) = value;
    return true;
}
