#ifndef CRC_H
#define CRC_H

#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/* =========================================================================
 * CRC 校验（纯软件，跨芯片通用）
 *
 * 目前提供：CRC-16（参数同 "CRC-16/Modbus"）
 *   poly   = 0x8005
 *   init   = 0xFFFF
 *   refin  = true   （输入字节 bit 序反转）
 *   refout = true   （输出结果 bit 序反转）
 *   xorout = 0x0000
 *
 * 说明：名字里带 Modbus 只是历史俗称（该协议选定了这组参数），本函数
 *      不依赖任何协议，可在任意场景使用。用 init=0xFFFF 而非 0x0000 的
 *      好处：一段全 0 数据算出来不是 0，能检出"数据丢失/全零"故障。
 *
 * 用法：
 *   uint16_t c = crc16(frame, frame_len);   // 对一整段数据计算
 *
 * 已知测试向量（可用于自检）：
 *   crc16("123456789", 9) == 0x4B37
 * ========================================================================= */

/* 对 buf 中 len 字节计算 CRC-16，返回校验值 */
uint16_t crc16(const void *buf, uint32_t len);

#ifdef __cplusplus
}
#endif

#endif /* CRC_H */