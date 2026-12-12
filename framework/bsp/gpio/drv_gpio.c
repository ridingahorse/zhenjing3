/**
 * @file    drv_gpio.c
 * @brief   GPIO 公共 API 层（drv）。
 *          与 drvp 层接口对齐，当前为透传转发，预留芯片无关逻辑的扩展点。
 *          上层只依赖本层暴露的 gpio 对象，不直接调用 drvp_gpio。
 */

#include "drv_gpio.h"

/* =========================================================================
 * 转发函数：当前全部透传到 drvp_gpio。
 * 未来若需加入芯片无关逻辑（软件消抖、虚拟引脚、复用仲裁等），
 * 直接在对应函数体内插入即可，上层调用方式不变。
 * ========================================================================= */

static int drv_init(void)
{
    return drvp_gpio.init();
}

static int drv_deinit(void)
{
    return drvp_gpio.deinit();
}

static int drv_set_mode(int pin, pin_mode_t mode)
{
    return drvp_gpio.set_mode(pin, mode);
}

static int drv_write(int pin, pin_level_t value)
{
    return drvp_gpio.write(pin, value);
}

static int drv_read(int pin)
{
    return drvp_gpio.read(pin);
}

static int drv_toggle(int pin)
{
    return drvp_gpio.toggle(pin);
}

static int drv_attach_irq(int pin, pin_irq_trig_t trig,
                          pin_callback_t cb, void *args)
{
    return drvp_gpio.attach_irq(pin, trig, cb, args);
}

static int drv_detach_irq(int pin)
{
    return drvp_gpio.detach_irq(pin);
}

static int drv_irq_enable(int pin, pin_irq_enable_t enabled)
{
    return drvp_gpio.irq_enable(pin, enabled);
}

/* drv 层实例：字段顺序必须与 drvp_gpio_t 保持一致 */
static drv_gpio_t do_drv_gpio = {
    drv_init,
    drv_deinit,
    drv_set_mode,
    drv_write,
    drv_read,
    drv_toggle,
    drv_attach_irq,
    drv_detach_irq,
    drv_irq_enable,
};

/* 对上层暴露的唯一入口 */
drv_gpio_t *gpio = &do_drv_gpio;