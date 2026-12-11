#ifndef _FAL_RTCONFIG_H_
#define _FAL_RTCONFIG_H_

/* 本工程是裸机工程，没有 RT-Thread，此文件为空桩。
 * 仅供 fal.h 中的 #include <rtconfig.h> 通过编译。
 * FAL 用到的 malloc/printf 已在 fal_def.h 中 fallback 到标准库，无需在此定义。 */

#endif /* _FAL_RTCONFIG_H_ */