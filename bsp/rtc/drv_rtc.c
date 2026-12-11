/**
 * @file    drv_rtc.c
 * @brief   RTC 公共 API 层（drv）。
 *          与 drvp 层接口对齐，当前为透传转发，预留芯片无关逻辑的扩展点。
 *          上层只依赖本层暴露的 rtc 对象，不直接调用 drvp_rtc。
 */
#include "drv_rtc.h"

static int drv_init(utc_t *dt)
{
    return drvp_rtc.init(dt);
}

static int drv_start(void)
{
    return drvp_rtc.start();
}

static int drv_stop(void)
{
    return drvp_rtc.stop();
}

static utc_t *drv_get_dt(void)
{
    return drvp_rtc.get_dt();
}

static int drv_read(utc_t *dt)
{
    return drvp_rtc.read(dt);
}

/* drv 层实例：字段顺序必须与 drvp_rtc_t 保持一致 */
static drv_rtc_t do_drv_rtc = {
    drv_init,
    drv_start,
    drv_stop,
    drv_get_dt,
    drv_read
};

drv_rtc_t *rtc = &do_drv_rtc;