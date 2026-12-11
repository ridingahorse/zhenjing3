#ifndef DRV_RTC_H
#define DRV_RTC_H

#include "drvp_rtc.h"

#ifdef __cplusplus
extern "C" {
#endif

/* drv 公共 API 层：
 *   - 当前为空转发，接口与 drvp 对齐，给上层提供稳定、芯片无关的入口。
 *   - 不重复定义结构体，直接复用 drvp_rtc_t（同 drv_gpio 的做法）。
 *   - 未来可在此插入软件逻辑：时区换算、NTP 校时、走时补偿等，上层无感知。
 */
typedef drvp_rtc_t drv_rtc_t;

extern drv_rtc_t *rtc;

#ifdef __cplusplus
}
#endif

#endif /* DRV_RTC_H */