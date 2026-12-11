/**
 * @file    fal_flash_stm32f4.c
 * @brief   FAL 的 STM32F4 片内 flash 适配层（对应教程的 fal_flash_swm320.c）。
 *
 * 这就是 FAL 留的"运行期空洞"：FAL 只规定了 ops 里 4 个函数的签名，
 * 具体怎么读/写/擦这颗芯片的 flash，由本文件实现。
 */
#include <fal.h>
#include "stm32f4xx_hal.h"

#define STM32F4_FLASH_ADDR        0x08000000U   /* 片内 flash 基址 */
#define STM32F4_FLASH_LEN         (512 * 1024)  /* VET6: 512KB */
#define STM32F4_FLASH_BLK_NOMINAL (16 * 1024)   /* 标称最小擦除粒度(S0~S3 为 16KB) */

/* ---------------------------------------------------------------------------
 * STM32F407 扇区几何（基址 0x08000000，单位：相对基址的偏移）
 *   S0  0x00000 ~ 0x03FFF   16KB
 *   S1  0x04000 ~ 0x07FFF   16KB
 *   S2  0x08000 ~ 0x0BFFF   16KB
 *   S3  0x0C000 ~ 0x0FFFF   16KB
 *   S4  0x10000 ~ 0x1FFFF   64KB
 *   S5  0x20000 ~ 0x3FFFF  128KB
 *   S6  0x40000 ~ 0x5FFFF  128KB
 *   S7  0x60000 ~ 0x7FFFF  128KB
 *
 * 扇区【不等大】，所以擦除不能用固定步长循环，必须把地址翻译成扇区号，
 * 再交给 HAL_FLASHEx_Erase 按"起始扇区 + 连续个数"擦。
 * ------------------------------------------------------------------------- */

/* 把一个【绝对地址】映射到它所在的扇区号(0~7)；越界返回 -1 */
static int flash_addr_to_sector(uint32_t addr)
{
    if (addr < STM32F4_FLASH_ADDR || addr >= STM32F4_FLASH_ADDR + STM32F4_FLASH_LEN) {
        return -1;
    }
    uint32_t off = addr - STM32F4_FLASH_ADDR;
    if (off < 0x10000U)       return (int)(off / 0x4000U);  /* S0~S3: 每 16KB 一个 */
    else if (off < 0x20000U)  return 4;                     /* S4: 64KB */
    else if (off < 0x40000U)  return 5;                     /* S5: 128KB */
    else if (off < 0x60000U)  return 6;                     /* S6: 128KB */
    else                      return 7;                     /* S7: 128KB */
}

/* 扇区号 → HAL 库里的 FLASH_SECTOR_x 宏值 */
static const uint32_t sector_def[8] = {
    FLASH_SECTOR_0, FLASH_SECTOR_1, FLASH_SECTOR_2, FLASH_SECTOR_3,
    FLASH_SECTOR_4, FLASH_SECTOR_5, FLASH_SECTOR_6, FLASH_SECTOR_7
};

static int stm32f4_flash_init(void)
{
    /* 片内 flash 上电即可用，无需额外初始化 */
    return 0;
}

static int stm32f4_flash_read(long offset, uint8_t *buf, size_t size)
{
    /* 片内 flash 映射在 0x08000000，可直接当内存读 */
    uint32_t addr = STM32F4_FLASH_ADDR + (uint32_t)offset;
    for (size_t i = 0; i < size; i++) {
        buf[i] = *(volatile uint8_t *)(addr + i);
    }
    return (int)size;
}

static int stm32f4_flash_write(long offset, const uint8_t *buf, size_t size)
{
    /* 边界检查：FAL 传的 offset 是相对 flash 基址的 */
    if (offset < 0 || (size_t)offset >= STM32F4_FLASH_LEN ||
        (size_t)offset + size > STM32F4_FLASH_LEN) {
        return -1;
    }
    if (size == 0) {
        return 0;
    }

    uint32_t addr = STM32F4_FLASH_ADDR + (uint32_t)offset;

    HAL_FLASH_Unlock();
    __HAL_FLASH_CLEAR_FLAG(FLASH_FLAG_EOP | FLASH_FLAG_OPERR | FLASH_FLAG_WRPERR |
                           FLASH_FLAG_PGAERR | FLASH_FLAG_PGPERR | FLASH_FLAG_PGSERR);

    int ret = (int)size;
    for (size_t i = 0; i < size; i++) {
        /* write_gran = 8，按字节编程；每次编程会让 CPU 短暂 stall（同 bank） */
        if (HAL_FLASH_Program(FLASH_TYPEPROGRAM_BYTE, addr + i, buf[i]) != HAL_OK) {
            ret = -1;
            break;
        }
    }

    HAL_FLASH_Lock();
    return ret;
}

static int stm32f4_flash_erase(long offset, size_t size)
{
    if (offset < 0 || (size_t)offset >= STM32F4_FLASH_LEN ||
        (size_t)offset + size > STM32F4_FLASH_LEN) {
        return -1;
    }
    if (size == 0) {
        return 0;
    }

    /* 关键：把 [offset, offset+size) 翻译成 [起始扇区, 结束扇区] */
    int sec_start = flash_addr_to_sector(STM32F4_FLASH_ADDR + (uint32_t)offset);
    int sec_end   = flash_addr_to_sector(STM32F4_FLASH_ADDR + (uint32_t)offset + (uint32_t)size - 1U);
    if (sec_start < 0 || sec_end < 0 || sec_end < sec_start) {
        return -1;
    }

    FLASH_EraseInitTypeDef erase;
    erase.TypeErase    = FLASH_TYPEERASE_SECTORS;
    erase.Sector       = sector_def[sec_start];
    erase.NbSectors    = (uint32_t)(sec_end - sec_start + 1);
    erase.VoltageRange = FLASH_VOLTAGE_RANGE_3;   /* 3.3V 系统，x32 并行 */

    uint32_t err_sector = 0;
    HAL_FLASH_Unlock();
    __HAL_FLASH_CLEAR_FLAG(FLASH_FLAG_EOP | FLASH_FLAG_OPERR | FLASH_FLAG_WRPERR |
                           FLASH_FLAG_PGAERR | FLASH_FLAG_PGPERR | FLASH_FLAG_PGSERR);
    HAL_StatusTypeDef st = HAL_FLASHEx_Erase(&erase, &err_sector);
    HAL_FLASH_Lock();

    return (st == HAL_OK) ? (int)size : -1;
}

/* FAL 设备实例：填上几何参数 + 函数指针，FAL 就认得这颗 flash 了 */
const struct fal_flash_dev onchip_flash =
{
    .name       = "onchip",                       /* 必须与 fal_cfg.h 分区的 flash_name 一致 */
    .addr       = STM32F4_FLASH_ADDR,
    .len        = STM32F4_FLASH_LEN,
    .blk_size   = STM32F4_FLASH_BLK_NOMINAL,       /* 擦除标称粒度（实际扇区不等大，见 erase） */
    .ops        = { stm32f4_flash_init, stm32f4_flash_read,
                    stm32f4_flash_write, stm32f4_flash_erase },
    .write_gran = 8                                /* STM32F4 可按字节编程: 8 bit = 1 字节 */
};