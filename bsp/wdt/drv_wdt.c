/**
 * @file    drv_wdt.c
 * @brief   WDT 公共 API 层（drv）。
 *          与 drvp 层接口对齐，当前为透传转发，预留芯片无关逻辑的扩展点。
 *          上层只依赖本层暴露的 wdt 对象，不直接调用 drvp_wdt。
 */
#include "drv_wdt.h"

static int drv_init(uint32_t ms)
{
    return drvp_wdt.init(ms);
}

static int drv_feed(void)
{
    return drvp_wdt.feed();
}

static int drv_start(void)
{
    return drvp_wdt.start();
}

static int drv_stop(void)
{
    return drvp_wdt.stop();
}

/* drv 层实例：字段顺序必须与 drvp_wdt_t 保持一致 */
static drv_wdt_t do_drv_wdt = {
    drv_init,
    drv_feed,
    drv_start,
    drv_stop
};

drv_wdt_t *wdt = &do_drv_wdt;