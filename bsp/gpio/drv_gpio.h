#ifndef DRV_GPIO_H
#define DRV_GPIO_H

#ifdef __cplusplus
extern "C" {
#endif

#include "drvp_gpio.h"

/* drv 公共 API 层：
 *   - 接口与 drvp 对齐，给上层提供稳定、芯片无关的调用入口。
 *   - 不重复定义结构体，直接复用 drvp_gpio_t，避免两边漏改。
 *   - 本层当前为空转发，未来在此插入芯片无关的软件逻辑
 *     （如软件消抖、虚拟引脚扩展、引脚复用仲裁等），上层无需感知。
 */
typedef drvp_gpio_t drv_gpio_t;

/* 上层只通过此对象访问 GPIO，不直接依赖 drvp 层。
 * 换芯片时替换 drvp 实现，本层与上层均无需改动。 */
extern drv_gpio_t *gpio;

#ifdef __cplusplus
}
#endif

#endif /* DRV_GPIO_H */