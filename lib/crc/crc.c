/**
 * @file    crc.c
 * @brief   CRC 校验实现（纯软件，与芯片无关）。
 *
 *          当前实现 CRC-16（参数同 CRC-16/Modbus）。
 *          采用逐字节"低位优先"算法，等价于输入输出均按位反转的标准算法，
 *          其中 0xA001 是多项式 0x8005 的位反转形式。
 */
#include "crc.h"

uint16_t crc16(const void *buf, uint32_t len)
{
    const uint8_t *p = (const uint8_t *)buf;
    uint16_t crc = 0xFFFF;   /* init */

    if (!buf || len == 0) {
        return crc;
    }

    while (len--) {
        crc ^= *p++;
        for (int i = 0; i < 8; i++) {
            if (crc & 0x0001) {
                crc = (crc >> 1) ^ 0xA001;   /* poly 反转 */
            } else {
                crc >>= 1;
            }
        }
    }
    return crc;   /* xorout = 0x0000，无需再异或 */
}