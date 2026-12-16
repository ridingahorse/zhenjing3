#include "pram.h"
#include "pram_store.h"
#include "framework.h"
#include "message.h"
#include "app_dma.h"
#include <stddef.h>
#include <string.h>

enum { DEFAULTS, STORED, UNAVAILABLE };
enum { BAD_LENGTH=2, BAD_CRC=6, BAD_VALUE, BUSY, STORAGE, UNKNOWN_ID, READ_ONLY, DUPLICATE };
enum { RO, RW, RW_LT };
typedef struct {
    uint16_t id, offset;
    uint8_t access;
    float low, high;
} pram_item_t;

#define PRAM_ITEM(id, name, init, mode, lo, hi) {id, offsetof(pram_t, name), mode, lo, hi},
static const pram_item_t items[] = { PRAM_FIELDS(PRAM_ITEM) };
#undef PRAM_ITEM
enum { COUNT = sizeof(items)/sizeof(items[0]), PAIR = 6, MAX_BATCH = 9,
       RECORD_SIZE = 8 + COUNT * PAIR };
_Static_assert(sizeof(float) == 4 && sizeof(pram_t) == 4 * COUNT, "float32 fields only");
_Static_assert(6 + MAX_BATCH * PAIR <= sizeof(((cmd_msg_t *)0)->payload), "reply too large");

static pram_t params = PRAM_DEFAULTS;
const pram_t *const g_pram = &params;
static uint8_t source = UNAVAILABLE;
static uint32_t generation;
static unsigned active;
static const char *const keys[] = {"pram2.A", "pram2.B"};
static const char *const old_keys[] = {"pram1.A", "pram1.B"};
/* 已发布的 V1 字段顺序永久固定。旧写命令只覆盖前三项。 */
static const uint16_t v1_ids[] = {1, 2, 3, 0x301, 0x302, 0x303, 0x304};

static const pram_item_t *find(uint16_t id)
{
    for (unsigned i = 0; i < COUNT; i++)
        if (items[i].id == id) return &items[i];
    return NULL;
}

static float *field(pram_t *p, const pram_item_t *item)
{
    return (float *)((uint8_t *)p + item->offset);
}

/* 串口和 Flash 均使用小端字节流，避免非对齐的 float 访问。 */
static uint16_t get_id(const uint8_t *p)
{
    return p[0] | ((uint16_t)p[1] << 8);
}

static void put_pair(uint8_t *out, const pram_item_t *item, pram_t *p)
{
    memcpy(out, &item->id, 2);
    memcpy(out + 2, field(p, item), 4);
}

static size_t append_crc(uint8_t *data, size_t len)
{
    uint32_t crc = fdb_calc_crc32(0, data, len);
    memcpy(data + len, &crc, 4);
    return len + 4;
}

static bool crc_ok(const uint8_t *data, size_t len)
{
    uint32_t crc;
    memcpy(&crc, data + len - 4, 4);
    return crc == fdb_calc_crc32(0, data, len - 4);
}

/* 启动恢复、旧命令和按 ID 写入共用校验。只修改候选副本。 */
static uint8_t decode(pram_t *next, const uint8_t *in, unsigned count, bool legacy,
                      const pram_item_t **order)
{
    bool seen[COUNT] = {0};
    for (unsigned i = 0; i < count; ++i) {
        const pram_item_t *item = find(legacy ? v1_ids[i] : get_id(in));
        if (!item) return UNKNOWN_ID;
        if (seen[item - items]) return DUPLICATE;
        seen[item - items] = true;
        if (order) order[i] = item;
        if (!legacy) in += 2;
        if (!next) continue; /* 只读请求中仅有 ID */
        if (item->access == RO) return READ_ONLY;
        float value;
        memcpy(&value, in, 4);
        in += 4;
        if (!(value >= item->low && value <= item->high) ||
            (item->access == RW_LT && value == item->high)) return BAD_VALUE;
        *field(next, item) = value;
    }
    return 0;
}

/* V2 = generation + (ID, float32)... + CRC32。新增字段从默认值开始。 */
static bool load_slots(bool legacy)
{
    uint8_t record[RECORD_SIZE];
    for (unsigned i = 0; i < 2; ++i) {
        const char *key = legacy ? old_keys[i] : keys[i];
        size_t n = pram_store_read_blob(key, record, sizeof(record));
        if (legacy ? n != 20 : (n < 8 + PAIR || (n - 8) % PAIR)) continue;
        uint32_t gen;
        memcpy(&gen, record, 4);
        if (!crc_ok(record, n) || (source == STORED && (int32_t)(gen - generation) <= 0)) continue;
        pram_t candidate = PRAM_DEFAULTS;
        if (decode(&candidate, record + 4, legacy ? 3 : (n - 8) / PAIR, legacy, NULL)) continue;
        params = candidate;
        generation = gen;
        active = i;
        source = STORED;
    }
    return source == STORED;
}

bool pram_init(void)
{
    params = (pram_t)PRAM_DEFAULTS;
    source = UNAVAILABLE;
    generation = 0;
    active = 1;
    for (unsigned i = 0; i < COUNT; i++)
        if (find(items[i].id) != &items[i]) return false;
    if (!pram_store_init()) return false;
    source = DEFAULTS;
    if (!load_slots(false)) load_slots(true);
    return true;
}

static uint8_t commit(pram_t *next)
{
    if (source == UNAVAILABLE) return STORAGE;
    if (source == STORED && !memcmp(&params, next, sizeof(params))) return 0;
    uint8_t record[RECORD_SIZE], check[RECORD_SIZE];
    const uint32_t gen = generation + 1U;
    memcpy(record, &gen, 4);
    size_t len = 4;
    for (unsigned i = 0; i < COUNT; i++) {
        if (items[i].access == RO) continue;
        put_pair(record + len, &items[i], next);
        len += PAIR;
    }
    len = append_crc(record, len);
    const unsigned slot = active ^ 1U;
    uint8_t status = BUSY;
    /* 串行命令任务独占写入。调度器暂停后再检查在途点，DMA 不读参数。 */
    vTaskSuspendAll();
    if (message_motion_idle() && app_dma_stable()) {
        status = STORAGE;
        if (pram_store_write(keys[slot], record, len) &&
            pram_store_read(keys[slot], check, len) && !memcmp(record, check, len)) {
            params = *next;
            generation = gen;
            active = slot;
            source = STORED;
            status = 0;
        }
    }
    xTaskResumeAll();
    return status;
}

static uint8_t error(uint8_t *reply, uint8_t code)
{
    reply[0] = code;
    return 1;
}

uint8_t pram_read_cmd(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity)
{
    (void)argv;
    if (!reply || !capacity) return 0;
    if (argc || capacity < 34) return error(reply, BAD_LENGTH);
    reply[0] = 1;
    reply[1] = source;
    for (unsigned i = 0; i < sizeof(v1_ids)/sizeof(v1_ids[0]); ++i) {
        const pram_item_t *item = find(v1_ids[i]);
        if (!item) return error(reply, UNKNOWN_ID);
        memcpy(reply + 2 + 4*i, field(&params, item), 4);
    }
    return append_crc(reply, 30);
}

uint8_t pram_write_cmd(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity)
{
    if (!reply || !capacity) return 0;
    if (!argv || argc != 17 || capacity < 34) return error(reply, BAD_LENGTH);
    if (!crc_ok(argv, argc)) return error(reply, BAD_CRC);
    if (argv[0] != 1) return error(reply, BAD_VALUE);
    pram_t next = params;
    uint8_t status = decode(&next, argv + 1, 3, true, NULL);
    if (!status) status = commit(&next);
    if (status) return error(reply, status);
    return pram_read_cmd(0, NULL, reply, capacity);
}

/* 请求 = 版本 2、数量、ID 或 (ID,值) 列表、CRC32。
 * 应答 = 版本 2、来源、按请求顺序返回的 (ID,生效值) 列表、CRC32。 */
static uint8_t batch(bool write, uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity)
{
    if (!reply || !capacity) return 0;
    if (!argv || argc < 8) return error(reply, BAD_LENGTH);
    unsigned count = argv[1], stride = write ? PAIR : 2;
    if (!count || count > MAX_BATCH || argc != 6 + count * stride ||
        capacity < 6 + count * PAIR) return error(reply, BAD_LENGTH);
    if (!crc_ok(argv, argc)) return error(reply, BAD_CRC);
    if (argv[0] != 2) return error(reply, BAD_VALUE);

    const pram_item_t *order[MAX_BATCH];
    pram_t next = params;
    uint8_t status = decode(write ? &next : NULL, argv + 2, count, false, order);
    if (!status && write) status = commit(&next);
    if (status) return error(reply, status);
    reply[0] = 2;
    reply[1] = source;
    for (unsigned i = 0; i < count; ++i)
        put_pair(reply + 2 + i * PAIR, order[i], &params);
    return append_crc(reply, 2 + count * PAIR);
}

uint8_t pram_read_ids_cmd(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity)
{
    return batch(false, argc, argv, reply, capacity);
}

uint8_t pram_write_ids_cmd(uint8_t argc, const uint8_t *argv, uint8_t *reply, uint8_t capacity)
{
    return batch(true, argc, argv, reply, capacity);
}
