/**
 * @file    drvp_wdt.c
 * @brief   drvp_wdt 的 STM32F4 实现，使用独立看门狗(IWDG)。
 *
 * 与教程（SWM320）的关键差异：
 *  1. tick 语义：教程传的是 SWM320 硬件计数值；本实现统一为【毫秒(ms)】，
 *     内部自动换算成 IWDG 的预分频(Prescaler) + 重载值(Reload)。
 *  2. IWDG 的时钟源是内部 LSI（≈32kHz，精度不高），无需外部晶振，
 *     即使主时钟挂了也能复位——这正是独立看门狗的意义。
 *  3. STM32 IWDG 一旦使能，【硬件上无法停止】（只能靠系统复位关闭），
 *     故 stop() 返回 WDT_ERR_NOSUPPORT。SWM320 的 WDT_Stop 能停，
 *     这是芯片差异，抽象层必须如实暴露，不能假装能停。
 *  4. HAL_IWDG_Init 内部已调用 __HAL_IWDG_START，所以 init 后看门狗
 *     已经在跑；start() 退化为"刷新计数、重新开始计时"。
 *
 * 超时范围：prescaler ∈ {4,8,...,256}, reload ∈ [0,4095]
 *   最大超时 = 256 * 4096 / 32000 ≈ 32.77 秒（LSI=32kHz）
 */
#include "drvp_wdt.h"
#include "stm32f4xx_hal.h"
#include "stm32f4xx_hal_iwdg.h"

#define IWDG_LSI_HZ      32000U          /* LSI 标称频率，实际 30~60kHz 有偏差 */
#define IWDG_TICK_PER_MS (IWDG_LSI_HZ / 1000U)   /* 1ms = 32 个 LSI tick */
#define IWDG_RELOAD_MAX  4095U           /* RLR 是 12 位 */
#define IWDG_MAX_MS      32768U          /* 可表达的最大超时(ms)，约 32.7s */

static IWDG_HandleTypeDef g_hiwdg;

/* 覆盖 HAL 弱函数：使能 LSI 时钟（IWDG 的唯一时钟源） */
void HAL_IWDG_MspInit(IWDG_HandleTypeDef *hiwdg)
{
    (void)hiwdg;
    __HAL_RCC_LSI_ENABLE();
    /* 等待 LSI 稳定 */
    while (__HAL_RCC_GET_FLAG(RCC_FLAG_LSIRDY) == RESET) {
        ;
    }
}

/* 把分频数值(4,8,16...)映射到 HAL 宏(IWDG_PRESCALER_4...) */
static uint32_t map_prescaler(uint32_t presc)
{
    switch (presc) {
        case 4:   return IWDG_PRESCALER_4;
        case 8:   return IWDG_PRESCALER_8;
        case 16:  return IWDG_PRESCALER_16;
        case 32:  return IWDG_PRESCALER_32;
        case 64:  return IWDG_PRESCALER_64;
        case 128: return IWDG_PRESCALER_128;
        case 256: return IWDG_PRESCALER_256;
        default:  return IWDG_PRESCALER_256;
    }
}

/* ------------------------------------------------------------------------- */
static int stm32_init(uint32_t ms)
{
    if (ms == 0U) {
        return WDT_ERR_INVALID;
    }
    if (ms > IWDG_MAX_MS) {
        ms = IWDG_MAX_MS;   /* 超出范围钳位到最大可表达值 */
    }

    /* 把 ms 换算成 LSI 总 tick 数 */
    uint32_t total = ms * IWDG_TICK_PER_MS;

    /* 选最小的分频系数，使 reload = total/presc - 1 落在 [0,4095]，
     * 分频越小、单位 tick 越短，超时精度越高。 */
    static const uint32_t presc_list[] = { 4, 8, 16, 32, 64, 128, 256 };
    uint32_t prescaler = 256U;   /* 默认最大，兜底 */
    for (int i = 0; i < (int)(sizeof(presc_list) / sizeof(presc_list[0])); i++) {
        if ((total / presc_list[i]) <= (IWDG_RELOAD_MAX + 1U)) {
            prescaler = presc_list[i];
            break;
        }
    }

    uint32_t reload = (total / prescaler) - 1U;
    if (reload > IWDG_RELOAD_MAX) {
        reload = IWDG_RELOAD_MAX;
    }

    g_hiwdg.Instance          = IWDG;
    g_hiwdg.Init.Prescaler    = map_prescaler(prescaler);
    g_hiwdg.Init.Reload       = reload;
    if (HAL_IWDG_Init(&g_hiwdg) != HAL_OK) {
        return WDT_ERR_INVALID;
    }
    /* HAL_IWDG_Init 内部已启动计数并刷新，此处无需额外操作 */
    return WDT_OK;
}

static int stm32_feed(void)
{
    HAL_IWDG_Refresh(&g_hiwdg);
    return WDT_OK;
}

/* init 已启动看门狗，start 语义为"刷新计数、重新开始一个超时周期" */
static int stm32_start(void)
{
    HAL_IWDG_Refresh(&g_hiwdg);
    return WDT_OK;
}

/* STM32 IWDG 使能后无法停止，如实返回不支持 */
static int stm32_stop(void)
{
    return WDT_ERR_NOSUPPORT;
}

/* ------------------------------------------------------------------------- */
const drvp_wdt_t drvp_wdt = {
    stm32_init,
    stm32_feed,
    stm32_start,
    stm32_stop
};