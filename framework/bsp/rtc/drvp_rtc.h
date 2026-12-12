#ifndef DRVP_RTC_H
#define DRVP_RTC_H

#include "utc.h"

#ifdef __cplusplus
extern "C" {
#endif

/* =========================================================================
 * drvp_rtc —— RTC 硬件抽象层契约
 *   负责寄存器 / HAL 操作：初始化时钟、启动走时、在秒中断里把时间
 *   更新到内部缓存变量 m_rtc_dt，并提供访问接口。
 *
 *   与教程（SWM320）的区别：
 *     - STM32F4 没有"秒中断"，用 RTC Wakeup 定时器（1Hz）模拟每秒中断；
 *     - STM32 RTC 年字段只有 0~99，约定表示 2000~2099（YEAR_BASE 偏移）。
 * ========================================================================= */

/* 错误码 */
enum {
    RTC_OK           = 0,
    RTC_ERR_INVALID  = -1,   /* 参数非法 */
    RTC_ERR_NOSUPPORT = -2,  /* 时间越界（如年份不在 2000~2099） */
    RTC_ERR_HW       = -3    /* 硬件初始化失败 */
};

typedef struct {
    int     (*init)(utc_t *dt);     /* 初始化并设置初始时间 */
    int     (*start)(void);         /* 启动走时（开启秒中断更新缓存） */
    int     (*stop)(void);          /* 停止走时 */
    utc_t  *(*get_dt)(void);        /* 获取内部缓存的时间（秒中断维护） */
    int     (*read)(utc_t *dt);     /* 从硬件直接读一次时间，返回星期几(0=周日) */
} drvp_rtc_t;

extern const drvp_rtc_t drvp_rtc;

#ifdef __cplusplus
}
#endif

#endif /* DRVP_RTC_H */