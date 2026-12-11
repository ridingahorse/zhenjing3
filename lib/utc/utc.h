#ifndef UTC_H
#define UTC_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* =========================================================================
 * UTC 时间与 Linux 时间戳互转 —— 纯软件组件，跨芯片通用
 *
 * utc_t       : 年月日时分秒的分解时间
 * timestamp   : 从 1970-01-01 00:00:00 UTC 起算的秒数（不考虑闰秒）
 *
 * 用法：
 *   utc_t t;
 *   utc_opt->timestamp_to_utc(1700000000ULL, &t);   // 时间戳 → 分解时间
 *   uint64_t ts = utc_opt->utc_to_timestamp(&t);    // 分解时间 → 时间戳
 * ========================================================================= */

typedef struct {
    int year;
    int month;
    int day;
    int hour;
    int minute;
    int second;
} utc_t;

typedef struct {
    void     (*timestamp_to_utc)(uint64_t timestamp, utc_t *utc);
    uint64_t (*utc_to_timestamp)(utc_t *utc);
    void     (*print_utc_time)(utc_t *utc);   /* 打印格式 YYYY-MM-DD HH:MM:SS，依赖 printf 重定向 */
} utc_opt_t;

extern const utc_opt_t *utc_opt;

#ifdef __cplusplus
}
#endif

#endif /* UTC_H */