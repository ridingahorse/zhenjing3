#ifndef LOOPBUF_H
#define LOOPBUF_H

#include <stdint.h>
#include <stddef.h>   /* NULL / size_t */

#ifdef __cplusplus
extern "C" {
#endif

/* =========================================================================
 * 环形缓冲区（loop buffer）— 软件层通用组件
 *
 * 职责：在中断（生产者）与主循环（消费者）之间安全地搬运字节。
 *   - 生产者（如串口接收中断）调用 loopbuf_write 写入
 *   - 消费者（主循环）调用 loopbuf_read 取出
 *
 * 本头文件只声明接口契约，具体实现在 loopbuf.c（由你完成）。
 * 注意：单生产者 + 单消费者场景下，head/tail 的读写天然无锁；
 *       若出现多生产者或多消费者，需自行加临界区保护。
 * ========================================================================= */

typedef struct loopbuf loopbuf_t;   /* 结构体定义放在 .c，对外不透明 */

/* 创建一个容量为 size 字节的环形缓冲区，失败返回 NULL */
loopbuf_t *loopbuf_init(uint32_t size);

/* 销毁缓冲区，释放资源 */
void loopbuf_free(loopbuf_t *lb);

/* 写入 len 字节，返回实际写入的字节数（缓冲区满时会少于 len） */
uint32_t loopbuf_write(loopbuf_t *lb, const void *buf, uint32_t len);

/* 读出 len 字节，返回实际读出的字节数（缓冲区空时返回 0） */
uint32_t loopbuf_read(loopbuf_t *lb, void *buf, uint32_t len);

/* 清空缓冲区（head/tail/size 归零），不释放内存 */
void loopbuf_reset(loopbuf_t *lb);

/* 当前缓冲区中已存的字节数 */
uint32_t loopbuf_count(const loopbuf_t *lb);

#ifdef __cplusplus
}
#endif

#endif /* LOOPBUF_H */