#ifndef DRV_WDT_H
#define DRV_WDT_H

#include "drvp_wdt.h"

#ifdef __cplusplus
extern "C" {
#endif

/* drv 公共 API 层：
 *   - 当前为空转发，接口与 drvp 对齐，给上层提供芯片无关的入口。
 *   - 不重复定义结构体，直接复用 drvp_wdt_t（同 drv_gpio / drv_rtc 的做法）。
 *   - 未来可在此插入软件逻辑：窗口内喂狗调度、喂狗超时监控等，上层无感知。
 */
typedef drvp_wdt_t drv_wdt_t;

extern drv_wdt_t *wdt;

#ifdef __cplusplus
}
#endif

#endif /* DRV_WDT_H */