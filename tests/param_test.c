/* Real FAL + FlashDB on a simulated STM32F4 conf sector (S4, 64 KB). */
#include "framework.h"
#include "param.h"
#include <assert.h>
#include <string.h>

#define FLASH_SIZE (512U * 1024U)
#define CONF_OFF   (64U * 1024U)
#define CONF_LEN   (64U * 1024U)
#define FW_BYTE    (CONF_OFF - 1U) /* last byte of firmware region, must stay intact */

static uint8_t flash[FLASH_SIZE];
static int erases;
static uint8_t fw_guard;

static int read_mem(long off, uint8_t *buf, size_t size)
{
    assert(off >= (long)CONF_OFF && (size_t)off + size <= CONF_OFF + CONF_LEN);
    memcpy(buf, flash + off, size);
    return (int)size;
}

static int write_mem(long off, const uint8_t *buf, size_t size)
{
    assert(off >= (long)CONF_OFF && (size_t)off + size <= CONF_OFF + CONF_LEN);
    for (size_t i = 0; i < size; ++i) {
        assert((flash[off + i] & buf[i]) == buf[i]);
        flash[off + i] &= buf[i];
    }
    return (int)size;
}

static int erase_mem(long off, size_t size)
{
    /* conf must be erased as the whole physical S4 sector. */
    assert(off == (long)CONF_OFF && size == CONF_LEN);
    memset(flash + off, 0xFF, size);
    ++erases;
    return (int)size;
}

const struct fal_flash_dev onchip_flash = {
    "onchip", 0x08000000, FLASH_SIZE, 16384,
    {NULL, read_mem, write_mem, erase_mem}, 8
};

int main(void)
{
    memset(flash, 0xFF, sizeof(flash));
    flash[FW_BYTE] = fw_guard = 0x5A;
    uint16_t value;

    /* Unrecognized non-blank content must be refused without erasing. */
    flash[CONF_OFF] = 0x00;
    assert(!param_init() && erases == 0 && param_table()->t1_us == 1000);
    flash[CONF_OFF] = 0xFF;

    assert(param_init());
    const param_table_t *table = param_table();
    assert(table->center_x == 0 && table->center_y == 0);
    assert(table->t1_us == 1000 && table->t2_100us == 500 && table->theta_max == 2200);

    assert(param_read(PARAM_T1_US, &value) && value == 1000);
    assert(!param_read(0, &value) && !param_read(6, &value));
    assert(!param_write(0, 1) && !param_write(6, 1));
    assert(!param_write(PARAM_THETA_MAX, 0) && table->theta_max == 2200);

    assert(param_write(PARAM_CENTER_X, 1234));
    assert(param_write(PARAM_CENTER_Y, 65535));
    assert(param_write(PARAM_T1_US, 250));
    assert(param_write(PARAM_T2_100US, 750));
    assert(param_write(PARAM_THETA_MAX, 1800));
    assert(table->center_x == 1234 && table->center_y == 65535 &&
           table->t1_us == 250 && table->t2_100us == 750 && table->theta_max == 1800);
    assert(param_read(PARAM_THETA_MAX, &value) && value == 1800);

    /* Power cycle: values reload from conf. */
    assert(param_init());
    table = param_table();
    assert(table->center_x == 1234 && table->center_y == 65535 &&
           table->t1_us == 250 && table->t2_100us == 750 && table->theta_max == 1800);

    /* Repeated updates fill the single sector, trigger compaction and keep values. */
    int before = erases;
    uint16_t last = 0;
    for (uint32_t i = 1; i <= 10000 && erases == before; ++i) {
        last = (uint16_t)(i % 60000U + 1U);
        assert(param_write(PARAM_T1_US, last));
    }
    assert(erases > before);
    assert(table->t1_us == last);
    assert(param_init());
    table = param_table();
    assert(table->center_x == 1234 && table->center_y == 65535);
    assert(table->t1_us == last && table->t2_100us == 750 && table->theta_max == 1800);

    assert(flash[FW_BYTE] == fw_guard);
    puts("PASS param defaults, index validation, persistence and single-sector compaction");
}
