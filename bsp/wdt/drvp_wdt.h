#ifndef DRVP_WDT_H
#define DRVP_WDT_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* =========================================================================
 * drvp_wdt —— 看门狗硬件抽象层契约
 *
 * 超时触发后直接系统复位（不进中断），与教程约定一致。
 *
 * 抽象决策：
 *   教程里 init 的参数 tick 直接是 SWM320 的硬件计数值；为了让上层
 *   芯片无关，这里把参数语义统一为【毫秒(ms)】——上层写 init(2000)
 *   就表示饥饿时间 2 秒，换芯片无需改。底层(drvp)负责把 ms 换算成
 *   对应芯片的预分频 + 重载值。
 * ========================================================================= */

/* 错误码 */
enum {
    WDT_OK            = 0,
    WDT_ERR_INVALID   = -1,   /* 参数非法 */
    WDT_ERR_NOSUPPORT = -2    /* 操作不支持（如 STM32 IWDG 不支持 stop） */
};

typedef struct {
    int (*init)(uint32_t ms);   /* 配置超时时间(ms)，并启动看门狗 */
    int (*feed)(void);          /* 喂狗：重置计数器，避免超时复位 */
    int (*start)(void);         /* 启动/重启计时（重新装载计数） */
    int (*stop)(void);          /* 停止看门狗（STM32 IWDG 不支持，见实现） */
} drvp_wdt_t;

extern const drvp_wdt_t drvp_wdt;

#ifdef __cplusplus
}
#endif

#endif /* DRVP_WDT_H */