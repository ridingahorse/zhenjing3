/**
 * @file    drvp_rtc.c
 * @brief   drvp_rtc 的 STM32F4 实现。
 *
 * 与教程（SWM320）的关键差异：
 *  1. SWM320 有原生"秒中断"；STM32F4 没有，改用 RTC Wakeup 定时器配成 1Hz
 *     （RTC_WAKEUPCLOCK_CK_SPRE_16BITS，每秒触发一次），在其回调里更新 m_rtc_dt，
 *     行为上等价于教程的秒中断。
 *  2. STM32 RTC 的年字段是 0~99，约定表示 2000~2099，故用 YEAR_BASE 做偏移。
 *  3. STM32 把日期(RTC_DateTypeDef)和时间(RTC_TimeTypeDef)分成两个结构体，
 *     读取时 HAL 要求"先读 Time 再读 Date"，否则影子寄存器可能不一致。
 *  4. 中断服务函数 RTC_WKUP_IRQHandler 定义在本文件，保持 drvp 自包含；
 *     若 CubeMX 重新生成了同名函数，删掉 stm32f4xx_it.c 里的即可。
 */
#include "drvp_rtc.h"
#include "stm32f4xx_hal.h"
#include "stm32f4xx_hal_rtc.h"
#include "stm32f4xx_hal_rtc_ex.h"

/* STM32F4 RTC 年字段 0~99 映射到 2000~2099 */
#define RTC_YEAR_BASE   2000

static RTC_HandleTypeDef g_hrtc;   /* RTC 句柄 */
static utc_t            m_rtc_dt;  /* 秒中断维护的时间缓存 */

/* -------------------------------------------------------------------------
 * HAL 底层初始化（弱函数覆盖）：开 PWR/备份域访问，选 LSE 作 RTC 时钟源
 * ----------------------------------------------------------------------- */
void HAL_RTC_MspInit(RTC_HandleTypeDef *hrtc)
{
    (void)hrtc;

    __HAL_RCC_PWR_CLK_ENABLE();
    HAL_PWR_EnableBkUpAccess();

    /* 使能 LSE（外部 32.768kHz 晶振）。若硬件无 LSE，可改为 LSI：
     *   OscillatorType = RCC_OSCILLATORTYPE_LSI; LSIState = RCC_LSI_ON;
     *   RTCClockSelection = RCC_RTCCLKSOURCE_LSI;
     * 注意 LSI 精度较差，长时间走时会偏。 */
    RCC_OscInitTypeDef osc = {0};
    osc.OscillatorType = RCC_OSCILLATORTYPE_LSE;
    osc.LSEState       = RCC_LSE_ON;
    osc.PLL.PLLState   = RCC_PLL_NONE;
    if (HAL_RCC_OscConfig(&osc) != HAL_OK) {
        return;
    }

    RCC_PeriphCLKInitTypeDef pclk = {0};
    pclk.PeriphClockSelection = RCC_PERIPHCLK_RTC;
    pclk.RTCClockSelection    = RCC_RTCCLKSOURCE_LSE;
    HAL_RCCEx_PeriphCLKConfig(&pclk);

    __HAL_RCC_RTC_ENABLE();
}

void HAL_RTC_MspDeInit(RTC_HandleTypeDef *hrtc)
{
    (void)hrtc;
    __HAL_RCC_RTC_DISABLE();
}

/* -------------------------------------------------------------------------
 * 硬件日期时间 -> utc_t（合并 Date + Time 两个结构体）
 * ----------------------------------------------------------------------- */
static void rtc_to_utc(RTC_DateTypeDef *d, RTC_TimeTypeDef *t, utc_t *u)
{
    u->year   = (int)d->Year + RTC_YEAR_BASE;
    u->month  = d->Month;
    u->day    = d->Date;
    u->hour   = t->Hours;
    u->minute = t->Minutes;
    u->second = t->Seconds;
}

/* 从硬件读一次时间，写入 out；返回星期几（0=周日） */
static int read_from_hw(utc_t *out)
{
    RTC_TimeTypeDef t;
    RTC_DateTypeDef d;

    /* HAL 强制：先读 Time，再读 Date */
    HAL_RTC_GetTime(&g_hrtc, &t, RTC_FORMAT_BIN);
    HAL_RTC_GetDate(&g_hrtc, &d, RTC_FORMAT_BIN);
    rtc_to_utc(&d, &t, out);

    /* STM32 WeekDay: 1=Mon ... 7=Sun；约定返回 0=周日，故对 7 取模 */
    return (int)(d.WeekDay % 7U);
}

/* ------------------------------------------------------------------------- */
static int stm32_init(utc_t *dt)
{
    if (dt == NULL) {
        return RTC_ERR_INVALID;
    }
    if (dt->year < RTC_YEAR_BASE || dt->year > RTC_YEAR_BASE + 99) {
        return RTC_ERR_NOSUPPORT;   /* STM32 RTC 只能表达 2000~2099 */
    }

    g_hrtc.Instance            = RTC;
    g_hrtc.Init.HourFormat     = RTC_HOURFORMAT_24;
    g_hrtc.Init.AsynchPrediv   = 127;   /* LSE 32768Hz: 32768/(127+1)/(255+1) = 1Hz */
    g_hrtc.Init.SynchPrediv    = 255;
    g_hrtc.Init.OutPut         = RTC_OUTPUT_DISABLE;
    g_hrtc.Init.OutPutPolarity = RTC_OUTPUT_POLARITY_HIGH;
    g_hrtc.Init.OutPutType     = RTC_OUTPUT_TYPE_OPENDRAIN;
    if (HAL_RTC_Init(&g_hrtc) != HAL_OK) {
        return RTC_ERR_HW;
    }

    /* 设置初始时间 */
    RTC_TimeTypeDef t = {0};
    t.Hours   = dt->hour;
    t.Minutes = dt->minute;
    t.Seconds = dt->second;
    if (HAL_RTC_SetTime(&g_hrtc, &t, RTC_FORMAT_BIN) != HAL_OK) {
        return RTC_ERR_HW;
    }

    RTC_DateTypeDef d = {0};
    d.Year  = (uint8_t)(dt->year - RTC_YEAR_BASE);
    d.Month = dt->month;
    d.Date  = dt->day;
    /* WeekDay 由调用方保证正确；不填则硬件不校验，这里置 1(周一) 占位 */
    d.WeekDay = RTC_WEEKDAY_MONDAY;
    if (HAL_RTC_SetDate(&g_hrtc, &d, RTC_FORMAT_BIN) != HAL_OK) {
        return RTC_ERR_HW;
    }

    read_from_hw(&m_rtc_dt);   /* 初始化缓存，避免 start 前读到垃圾 */
    return RTC_OK;
}

/* 启动：配 1Hz Wakeup 中断，每秒刷新 m_rtc_dt */
static int stm32_start(void)
{
    /* counter=0, CK_SPRE_16BITS => 每秒触发一次 */
    if (HAL_RTCEx_SetWakeUpTimer_IT(&g_hrtc, 0, RTC_WAKEUPCLOCK_CK_SPRE_16BITS) != HAL_OK) {
        return RTC_ERR_HW;
    }
    HAL_NVIC_SetPriority(RTC_WKUP_IRQn, 5, 0);
    HAL_NVIC_EnableIRQ(RTC_WKUP_IRQn);
    return RTC_OK;
}

static int stm32_stop(void)
{
    HAL_RTCEx_DeactivateWakeUpTimer(&g_hrtc);
    HAL_NVIC_DisableIRQ(RTC_WKUP_IRQn);
    return RTC_OK;
}

static utc_t *stm32_get_dt(void)
{
    return &m_rtc_dt;
}

static int stm32_read(utc_t *dt)
{
    if (dt == NULL) {
        return RTC_ERR_INVALID;
    }
    return read_from_hw(dt);
}

/* -------------------------------------------------------------------------
 * Wakeup 中断：每秒触发 -> 刷新 m_rtc_dt（等价于教程的秒中断）
 * ----------------------------------------------------------------------- */
void HAL_RTCEx_WakeUpTimerEventCallback(RTC_HandleTypeDef *hrtc)
{
    (void)hrtc;
    read_from_hw(&m_rtc_dt);
}

void RTC_WKUP_IRQHandler(void)
{
    HAL_RTCEx_WakeUpTimerIRQHandler(&g_hrtc);
}

/* ------------------------------------------------------------------------- */
const drvp_rtc_t drvp_rtc = {
    stm32_init,
    stm32_start,
    stm32_stop,
    stm32_get_dt,
    stm32_read
};