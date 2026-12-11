/**
 * @file    loopbuf.c
 * @brief   环形缓冲区实现。
 *
 * 模型：单生产者(中断写) / 单消费者(主循环读)，无锁。
 *   - head 只由生产者写、消费者只读；
 *   - tail 只由消费者写、生产者只读；
 *   - 不再维护双方都写的 size 字段，count 由 (head - tail) 推导。
 *
 * 计数器单调递增不自回绕，数据下标用 head % capacity 取：
 *   - 空：head == tail
 *   - 满：head - tail == capacity
 *   无符号减法的回绕天然正确，只要在途数据量 < 2^32（嵌入式恒成立）。
 *
 * 注意：loopbuf_reset 会同时写 head 和 tail，违反"单写者"，
 *       必须在生产者不活跃时调用（如初始化阶段、或先关对应中断）。
 */

#include "loopbuf.h"
#include <stdlib.h>
#include <string.h>

struct loopbuf {
    uint8_t           *buf;       /* 数据区 */
    uint32_t           capacity;  /* 总容量（可存 capacity 字节） */
    volatile uint32_t  head;      /* 写入计数：生产者只写，消费者只读 */
    volatile uint32_t  tail;      /* 读出计数：消费者只写，生产者只读 */
};

loopbuf_t *loopbuf_init(uint32_t size)
{
    if (size == 0) {
        return NULL;
    }

    loopbuf_t *lb = (loopbuf_t *)malloc(sizeof(loopbuf_t));
    if (lb == NULL) {
        return NULL;
    }

    lb->buf = (uint8_t *)malloc(size);
    if (lb->buf == NULL) {
        free(lb);
        return NULL;
    }

    lb->capacity = size;
    lb->head = 0;
    lb->tail = 0;
    return lb;
}

void loopbuf_free(loopbuf_t *lb)
{
    if (lb == NULL) {
        return;
    }
    free(lb->buf);
    free(lb);
}

uint32_t loopbuf_write(loopbuf_t *lb, const void *buf, uint32_t len)
{
    if (lb == NULL || buf == NULL || len == 0) {
        return 0;
    }

    /* 生产者上下文：只写 head，读 tail（对方维护，本侧只读一次快照） */
    uint32_t head = lb->head;
    uint32_t tail = lb->tail;
    uint32_t free_space = lb->capacity - (head - tail);
    uint32_t n = (len < free_space) ? len : free_space;

    const uint8_t *src = (const uint8_t *)buf;
    for (uint32_t i = 0; i < n; i++) {
        lb->buf[head % lb->capacity] = src[i];
        head++;
    }

    lb->head = head;   /* 全部写入完成后一次性发布，避免消费者读到半成品 */
    return n;
}

uint32_t loopbuf_read(loopbuf_t *lb, void *buf, uint32_t len)
{
    if (lb == NULL || buf == NULL || len == 0) {
        return 0;
    }

    /* 消费者上下文：只写 tail，读 head（对方维护，本侧只读一次快照） */
    uint32_t head = lb->head;
    uint32_t tail = lb->tail;
    uint32_t count = head - tail;
    uint32_t n = (len < count) ? len : count;

    uint8_t *dst = (uint8_t *)buf;
    for (uint32_t i = 0; i < n; i++) {
        dst[i] = lb->buf[tail % lb->capacity];
        tail++;
    }

    lb->tail = tail;   /* 全部读出完成后一次性发布，释放空间给生产者 */
    return n;
}

void loopbuf_reset(loopbuf_t *lb)
{
    if (lb == NULL) {
        return;
    }
    /* 同时写 head/tail，违反单写者——须在生产者不活跃时调用 */
    lb->head = 0;
    lb->tail = 0;
}

uint32_t loopbuf_count(const loopbuf_t *lb)
{
    if (lb == NULL) {
        return 0;
    }
    uint32_t head = lb->head;
    uint32_t tail = lb->tail;
    return head - tail;
}