/**
 * @file    drvp_gpio.c
 * @brief   drvp_gpio.h 在 STM32F4 平台的具体实现。
 *          换芯片时，只需替换本文件（提供同名的 drvp_gpio 实例），上层无需改动。
 */

#include "drvp_gpio.h"
#include "main.h"

/* =========================================================================
 * 1. 引脚映射表
 *    逻辑 pin 号 = 数组下标（与 index 字段一致），上层只用逻辑号。
 *    换板子 / 换芯片时，只改这张表，上层代码不动。
 *    非 GPIO 引脚（电源、地、晶振等）用 GPIO0 假寄存器占位，get_pin 后会被判定为无效。
 * ========================================================================= */

/* 非 GPIO 引脚的假寄存器基址（参照教程做法） */
#define GPIO0   ((GPIO_TypeDef *)0)

/* 填充一条映射：a=逻辑号(数组下标) b=名字 c=端口(A..E) d=端口内引脚号(0..15) */
#define STM32_PIN(a, b, c, d)   { a, #b, GPIO##c, d, GPIO_PIN_##d }

typedef struct {
    uint32_t        index;      /* 逻辑 pin 号，等于数组下标 */
    const char     *name;       /* 引脚名字，仅用于调试 */
    GPIO_TypeDef   *group;      /* GPIO 端口，GPIO0 表示非 GPIO 引脚 */
    uint32_t        vpin;       /* 端口内引脚号 0~15 */
    uint16_t        pin_mask;   /* GPIO_PIN_x 位掩码 */
} pin_t;

static const pin_t pin_map[] = {
    /* index 0 : 占位，逻辑号从 1 开始 */
    STM32_PIN( 0, NoPin, 0,  0),

    /* GPIOA */
    STM32_PIN( 1, PA0,  A,  0), STM32_PIN( 2, PA1,  A,  1),
    STM32_PIN( 3, PA2,  A,  2), STM32_PIN( 4, PA3,  A,  3),
    STM32_PIN( 5, PA4,  A,  4), STM32_PIN( 6, PA5,  A,  5),
    STM32_PIN( 7, PA6,  A,  6), STM32_PIN( 8, PA7,  A,  7),
    STM32_PIN( 9, PA8,  A,  8), STM32_PIN(10, PA9,  A,  9),
    STM32_PIN(11, PA10, A, 10), STM32_PIN(12, PA11, A, 11),
    STM32_PIN(13, PA12, A, 12), STM32_PIN(14, PA13, A, 13),
    STM32_PIN(15, PA14, A, 14), STM32_PIN(16, PA15, A, 15),

    /* GPIOB */
    STM32_PIN(17, PB0,  B,  0), STM32_PIN(18, PB1,  B,  1),
    STM32_PIN(19, PB2,  B,  2), STM32_PIN(20, PB3,  B,  3),
    STM32_PIN(21, PB4,  B,  4), STM32_PIN(22, PB5,  B,  5),
    STM32_PIN(23, PB6,  B,  6), STM32_PIN(24, PB7,  B,  7),
    STM32_PIN(25, PB8,  B,  8), STM32_PIN(26, PB9,  B,  9),
    STM32_PIN(27, PB10, B, 10), STM32_PIN(28, PB11, B, 11),
    STM32_PIN(29, PB12, B, 12), STM32_PIN(30, PB13, B, 13),
    STM32_PIN(31, PB14, B, 14), STM32_PIN(32, PB15, B, 15),

    /* GPIOC */
    STM32_PIN(33, PC0,  C,  0), STM32_PIN(34, PC1,  C,  1),
    STM32_PIN(35, PC2,  C,  2), STM32_PIN(36, PC3,  C,  3),
    STM32_PIN(37, PC4,  C,  4), STM32_PIN(38, PC5,  C,  5),
    STM32_PIN(39, PC6,  C,  6), STM32_PIN(40, PC7,  C,  7),
    STM32_PIN(41, PC8,  C,  8), STM32_PIN(42, PC9,  C,  9),
    STM32_PIN(43, PC10, C, 10), STM32_PIN(44, PC11, C, 11),
    STM32_PIN(45, PC12, C, 12), STM32_PIN(46, PC13, C, 13),
    STM32_PIN(47, PC14, C, 14), STM32_PIN(48, PC15, C, 15),

    /* GPIOD */
    STM32_PIN(49, PD0,  D,  0), STM32_PIN(50, PD1,  D,  1),
    STM32_PIN(51, PD2,  D,  2), STM32_PIN(52, PD3,  D,  3),
    STM32_PIN(53, PD4,  D,  4), STM32_PIN(54, PD5,  D,  5),
    STM32_PIN(55, PD6,  D,  6), STM32_PIN(56, PD7,  D,  7),
    STM32_PIN(57, PD8,  D,  8), STM32_PIN(58, PD9,  D,  9),
    STM32_PIN(59, PD10, D, 10), STM32_PIN(60, PD11, D, 11),
    STM32_PIN(61, PD12, D, 12), STM32_PIN(62, PD13, D, 13),
    STM32_PIN(63, PD14, D, 14), STM32_PIN(64, PD15, D, 15),

    /* GPIOE */
    STM32_PIN(65, PE0,  E,  0), STM32_PIN(66, PE1,  E,  1),
    STM32_PIN(67, PE2,  E,  2), STM32_PIN(68, PE3,  E,  3),
    STM32_PIN(69, PE4,  E,  4), STM32_PIN(70, PE5,  E,  5),
    STM32_PIN(71, PE6,  E,  6), STM32_PIN(72, PE7,  E,  7),
    STM32_PIN(73, PE8,  E,  8), STM32_PIN(74, PE9,  E,  9),
    STM32_PIN(75, PE10, E, 10), STM32_PIN(76, PE11, E, 11),
    STM32_PIN(77, PE12, E, 12), STM32_PIN(78, PE13, E, 13),
    STM32_PIN(79, PE14, E, 14), STM32_PIN(80, PE15, E, 15),
};

#define ITEM_NUM(items)  (sizeof(items) / sizeof(items[0]))
#define PIN_COUNT        ITEM_NUM(pin_map)

/* =========================================================================
 * 2. EXTI 中断注册表
 *    STM32 的 EXTI 按 line(0~15) 共享：同一 line 同一时刻只能一个引脚使用。
 *    因此中断资源按 line 管理，而不是按逻辑 pin 管理。
 * ========================================================================= */

typedef struct {
    int             pin_index;  /* 占用该 line 的逻辑 pin，-1 表示空闲 */
    pin_callback_t  cb;
    void           *args;
} exti_entry_t;

static exti_entry_t exti_registry[16];

/* 7 个 NVIC 中断源的引用计数：0~4=EXTI0..4, 5=EXTI9_5, 6=EXTI15_10 */
static uint8_t nvic_ref[7];

/* =========================================================================
 * 3. 内部辅助函数
 * ========================================================================= */

static const pin_t *get_pin(int pin)
{
    if (pin < 0 || (uint32_t)pin >= PIN_COUNT) {
        return NULL;
    }
    const pin_t *p = &pin_map[pin];
    if (p->group == GPIO0) {       /* 非 GPIO 引脚 */
        return NULL;
    }
    return p;
}

static IRQn_Type line_to_irqn(uint32_t line)
{
    if (line < 5) {
        return (IRQn_Type)((int)EXTI0_IRQn + (int)line);
    }
    if (line < 10) {
        return EXTI9_5_IRQn;
    }
    return EXTI15_10_IRQn;
}

static int line_to_irqn_idx(uint32_t line)
{
    if (line < 5) {
        return (int)line;
    }
    if (line < 10) {
        return 5;
    }
    return 6;
}

/* =========================================================================
 * 4. 接口实现
 * ========================================================================= */

static int stm32_detach_irq(int pin);   /* 前向声明，供 stm32_deinit 调用 */

static int stm32_init(void)
{
    __HAL_RCC_GPIOA_CLK_ENABLE();
    __HAL_RCC_GPIOB_CLK_ENABLE();
    __HAL_RCC_GPIOC_CLK_ENABLE();
    __HAL_RCC_GPIOD_CLK_ENABLE();
    __HAL_RCC_GPIOE_CLK_ENABLE();

    for (int i = 0; i < 16; i++) {
        exti_registry[i].pin_index = -1;
        exti_registry[i].cb = NULL;
        exti_registry[i].args = NULL;
    }
    for (int i = 0; i < 7; i++) {
        nvic_ref[i] = 0;
    }
    return PIN_OK;
}

static int stm32_deinit(void)
{
    for (int line = 0; line < 16; line++) {
        if (exti_registry[line].pin_index != -1) {
            (void)stm32_detach_irq(exti_registry[line].pin_index);  /* 前向声明，见下方 */
        }
    }
    return PIN_OK;
}

static int stm32_set_mode(int pin, pin_mode_t mode)
{
    const pin_t *p = get_pin(pin);
    if (p == NULL) {
        return PIN_ERR_INVALID;
    }

    GPIO_InitTypeDef gi = {0};
    gi.Pin = p->pin_mask;
    gi.Speed = GPIO_SPEED_FREQ_LOW;

    switch (mode) {
        case PIN_MODE_INPUT:
            gi.Mode = GPIO_MODE_INPUT;
            gi.Pull = GPIO_NOPULL;
            break;
        case PIN_MODE_INPUT_PULLUP:
            gi.Mode = GPIO_MODE_INPUT;
            gi.Pull = GPIO_PULLUP;
            break;
        case PIN_MODE_INPUT_PULLDOWN:
            gi.Mode = GPIO_MODE_INPUT;
            gi.Pull = GPIO_PULLDOWN;
            break;
        case PIN_MODE_OUTPUT:
            gi.Mode = GPIO_MODE_OUTPUT_PP;
            gi.Pull = GPIO_NOPULL;
            break;
        case PIN_MODE_OUTPUT_OD:
            gi.Mode = GPIO_MODE_OUTPUT_OD;
            gi.Pull = GPIO_NOPULL;
            break;
        default:
            return PIN_ERR_NOSUPPORT;
    }

    HAL_GPIO_Init(p->group, &gi);
    return PIN_OK;
}

static int stm32_write(int pin, pin_level_t value)
{
    const pin_t *p = get_pin(pin);
    if (p == NULL) {
        return PIN_ERR_INVALID;
    }
    HAL_GPIO_WritePin(p->group, p->pin_mask,
                      (value == PIN_LEVEL_HIGH) ? GPIO_PIN_SET : GPIO_PIN_RESET);
    return PIN_OK;
}

static int stm32_read(int pin)
{
    const pin_t *p = get_pin(pin);
    if (p == NULL) {
        return PIN_ERR_INVALID;
    }
    return (HAL_GPIO_ReadPin(p->group, p->pin_mask) == GPIO_PIN_SET)
               ? PIN_LEVEL_HIGH : PIN_LEVEL_LOW;
}

static int stm32_toggle(int pin)
{
    const pin_t *p = get_pin(pin);
    if (p == NULL) {
        return PIN_ERR_INVALID;
    }
    HAL_GPIO_TogglePin(p->group, p->pin_mask);   /* 硬件原子翻转 */
    return PIN_OK;
}

static int stm32_attach_irq(int pin, pin_irq_trig_t trig,
                            pin_callback_t cb, void *args)
{
    const pin_t *p = get_pin(pin);
    if (p == NULL || cb == NULL) {
        return PIN_ERR_INVALID;
    }
    if (p->vpin > 15) {
        return PIN_ERR_INVALID;
    }

    uint32_t line = p->vpin;
    if (exti_registry[line].pin_index != -1) {
        return PIN_ERR_BUSY;       /* 该 EXTI line 已被其它引脚占用 */
    }

    uint32_t mode;
    switch (trig) {
        case PIN_IRQ_TRIG_RISING:         mode = GPIO_MODE_IT_RISING;         break;
        case PIN_IRQ_TRIG_FALLING:        mode = GPIO_MODE_IT_FALLING;        break;
        case PIN_IRQ_TRIG_RISING_FALLING: mode = GPIO_MODE_IT_RISING_FALLING; break;
        /* STM32F4 的 EXTI 仅支持边沿触发，不支持电平触发 */
        case PIN_IRQ_TRIG_HIGH_LEVEL:
        case PIN_IRQ_TRIG_LOW_LEVEL:
        default:
            return PIN_ERR_NOSUPPORT;
    }

    GPIO_InitTypeDef gi = {0};
    gi.Pin = p->pin_mask;
    gi.Mode = mode;
    gi.Pull = GPIO_NOPULL;
    HAL_GPIO_Init(p->group, &gi);

    EXTI->IMR |= (1UL << line);   /* 使能该 line（line 级，不影响同 NVIC 的其它 line） */

    int idx = line_to_irqn_idx(line);
    if (nvic_ref[idx] == 0) {
        HAL_NVIC_EnableIRQ(line_to_irqn(line));
    }
    nvic_ref[idx]++;

    exti_registry[line].pin_index = pin;
    exti_registry[line].cb = cb;
    exti_registry[line].args = args;
    return PIN_OK;
}

static int stm32_detach_irq(int pin)
{
    const pin_t *p = get_pin(pin);
    if (p == NULL || p->vpin > 15) {
        return PIN_ERR_INVALID;
    }
    uint32_t line = p->vpin;
    if (exti_registry[line].pin_index != pin) {
        return PIN_ERR_INVALID;   /* 该 pin 未注册中断 */
    }

    EXTI->IMR &= ~(1UL << line);

    /* 恢复为普通输入，释放 EXTI 配置 */
    GPIO_InitTypeDef gi = {0};
    gi.Pin = p->pin_mask;
    gi.Mode = GPIO_MODE_INPUT;
    gi.Pull = GPIO_NOPULL;
    HAL_GPIO_Init(p->group, &gi);

    exti_registry[line].pin_index = -1;
    exti_registry[line].cb = NULL;
    exti_registry[line].args = NULL;

    int idx = line_to_irqn_idx(line);
    if (nvic_ref[idx] > 0) {
        nvic_ref[idx]--;
    }
    if (nvic_ref[idx] == 0) {
        HAL_NVIC_DisableIRQ(line_to_irqn(line));
    }
    return PIN_OK;
}

static int stm32_irq_enable(int pin, pin_irq_enable_t enabled)
{
    const pin_t *p = get_pin(pin);
    if (p == NULL || p->vpin > 15) {
        return PIN_ERR_INVALID;
    }
    uint32_t line = p->vpin;
    if (exti_registry[line].pin_index != pin) {
        return PIN_ERR_INVALID;   /* 未 attach，不能单独开关 */
    }
    /* 操作 EXTI->IMR 实现 line 级开关，不影响同一 NVIC 下的其它 line */
    if (enabled == PIN_IRQ_ENABLE) {
        EXTI->IMR |= (1UL << line);
    } else {
        EXTI->IMR &= ~(1UL << line);
    }
    return PIN_OK;
}

/* =========================================================================
 * 5. EXTI 中断回调分发
 *    HAL_GPIO_EXTI_Callback 是 HAL 的弱符号，在此强定义以接管分发。
 *    前提：stm32f4xx_it.c 的各 EXTI_Handler 中调用了 HAL_GPIO_EXTI_IRQHandler。
 * ========================================================================= */

void HAL_GPIO_EXTI_Callback(uint16_t GPIO_Pin)
{
    /* 由位掩码反推 line（0~15） */
    uint32_t line = 0;
    uint16_t m = GPIO_Pin;
    while (m > 1U) {
        m >>= 1;
        line++;
    }
    if (line < 16 && exti_registry[line].cb != NULL) {
        exti_registry[line].cb(exti_registry[line].args);
    }
}

/* =========================================================================
 * 6. 平台实例
 * ========================================================================= */

const drvp_gpio_t drvp_gpio = {
    stm32_init,
    stm32_deinit,
    stm32_set_mode,
    stm32_write,
    stm32_read,
    stm32_toggle,
    stm32_attach_irq,
    stm32_detach_irq,
    stm32_irq_enable,
};

/* =========================================================================
 * 使用说明（重要）：
 *
 * 1) 引脚编号：上层使用的逻辑 pin 号即上表数组下标。
 *    建议在自己的应用头文件里起别名，例如：
 *        #define LED_PIN     2    // PA1
 *        #define KEY_PIN    33    // PC0
 *    换板子时只改别名和本表，上层逻辑不动。
 *
 * 2) 工程配置：需将 bsp/gpio 目录加入头文件包含路径，并把 drvp_gpio.c
 *    加入编译。
 *
 * 3) 外部中断：在 Core/Src/stm32f4xx_it.c 的 USER CODE 区，为用到的
 *    EXTI 线添加中断入口（或在 CubeMX 里把引脚配为 EXTI 后重新生成）：
 *        void EXTI0_IRQHandler(void)      { HAL_GPIO_EXTI_IRQHandler(GPIO_PIN_0); }
 *        void EXTI9_5_IRQHandler(void)    { HAL_GPIO_EXTI_IRQHandler(...); }
 *        void EXTI15_10_IRQHandler(void)  { HAL_GPIO_EXTI_IRQHandler(...); }
 *    之后 attach_irq 注册的回调才会被触发。
 *
 * 4) 调用顺序：先 drvp_gpio.init() 开时钟，再 set_mode / attach_irq 等。
 * ========================================================================= */