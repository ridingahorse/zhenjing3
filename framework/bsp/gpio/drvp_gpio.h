#ifndef DRVP_GPIO_H
#define DRVP_GPIO_H

#ifdef __cplusplus
extern "C" {
#endif

/* 电平 */
typedef enum {
    PIN_LEVEL_LOW  = 0,
    PIN_LEVEL_HIGH = 1
} pin_level_t;

/* 模式 */
typedef enum {
    PIN_MODE_INPUT = 0,
    PIN_MODE_INPUT_PULLUP,
    PIN_MODE_INPUT_PULLDOWN,
    PIN_MODE_OUTPUT,
    PIN_MODE_OUTPUT_OD
} pin_mode_t;

/* 中断触发模式 */
typedef enum {
    PIN_IRQ_TRIG_RISING = 0,
    PIN_IRQ_TRIG_FALLING,
    PIN_IRQ_TRIG_RISING_FALLING,
    PIN_IRQ_TRIG_HIGH_LEVEL,
    PIN_IRQ_TRIG_LOW_LEVEL
} pin_irq_trig_t;

/* 错误码 */
enum {
    PIN_OK            = 0,
    PIN_ERR_INVALID   = -1,   /* pin 非法 */
    PIN_ERR_NOSUPPORT = -2,   /* 模式/触发不支持 */
    PIN_ERR_BUSY      = -3,   /* 已被占用 */
    PIN_ERR_NOMEM     = -4
};

/* 中断使能开关 */
typedef enum {
    PIN_IRQ_DISABLE = 0,
    PIN_IRQ_ENABLE  = 1
} pin_irq_enable_t;

/* 注意：此回调在中断上下文执行，禁止阻塞 / 长耗时操作 */
typedef void (*pin_callback_t)(void *args);

typedef struct {
    int (*init)(void);
    int (*deinit)(void);
    int (*set_mode)(int pin, pin_mode_t mode);
    int (*write)(int pin, pin_level_t value);
    int (*read)(int pin);              /* 返回 pin_level_t，负值为错误 */
    int (*toggle)(int pin);
    int (*attach_irq)(int pin, pin_irq_trig_t trig, pin_callback_t cb, void *args);
    int (*detach_irq)(int pin);
    int (*irq_enable)(int pin, pin_irq_enable_t enabled); /* 临时开关，保留已注册回调 */
} drvp_gpio_t;

/* STM32F4 平台实例：上层通过此对象调用 GPIO 接口。
 * 换芯片时，只需提供同名的 drvp_gpio 实例，上层代码无需改动。 */
extern const drvp_gpio_t drvp_gpio;

#ifdef __cplusplus
}
#endif

#endif /* DRVP_GPIO_H */