#ifndef _FAL_CFG_H_
#define _FAL_CFG_H_

/* FAL 配置文件——由用户提供，FAL 库的 fal.h 会 #include 它。
 * 这里定义两件事：①有哪些 flash 设备；②把设备切成哪些分区。 */

#define FAL_DEBUG 0
#define FAL_PART_HAS_TABLE_CFG

/* ===================== Flash device Configuration ========================= */
/* onchip_flash 实例定义在 fal_flash_stm32f4.c（芯片适配层） */
extern const struct fal_flash_dev onchip_flash;

#define FAL_FLASH_DEV_TABLE \
{ \
    &onchip_flash, \
}

/* ====================== Partition Configuration ========================== */
/* STM32F407VET6 片内 flash：512KB，基址 0x08000000
 * 注意 STM32F4 扇区【不等大】：S0~S3=16KB，S4=64KB，S5~S7=128KB。
 * 分区必须按扇区边界对齐、且每个分区独占整数个扇区，否则擦除一个
 * 分区会误伤相邻分区（擦除粒度是整个扇区）。
 *
 *   分区   偏移(相对基址)   大小    占用扇区    用途
 *   boot   0               64KB    S0~S3       bootloader
 *   conf   64KB            64KB    S4          配置参数（独占 S4）
 *   app    128KB           128KB   S5          应用程序
 *   fdb    256KB           256KB   S6~S7       FlashDB 数据库
 */
#ifdef FAL_PART_HAS_TABLE_CFG
#define FAL_PART_TABLE \
{ \
    {FAL_PART_MAGIC_WORD, "boot", "onchip",   0,        64 * 1024,  0}, \
    {FAL_PART_MAGIC_WORD, "conf", "onchip",   64*1024,  64 * 1024,  0}, \
    {FAL_PART_MAGIC_WORD, "app",  "onchip",   128*1024, 128 * 1024, 0}, \
    {FAL_PART_MAGIC_WORD, "fdb",  "onchip",   256*1024, 256 * 1024, 0}, \
}
#endif /* FAL_PART_HAS_TABLE_CFG */

#endif /* _FAL_CFG_H_ */