/**
 * @file    utc.c
 * @brief   UTC 时间 <-> Linux 时间戳 转换算法（纯软件，与芯片无关）。
 *          算法来自教程，去掉了对 framework.h / sysprintf 的依赖。
 */
#include "utc.h"
#include <stdio.h>

/* 判断是否为闰年 */
static int is_leap_year(int year)
{
    if ((year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)) {
        return 1;
    }
    return 0;
}

/* 获取指定月份的天数 */
static int get_days_in_month(int year, int month)
{
    static const int days_in_month[] = { 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31 };
    if (month == 2 && is_leap_year(year)) {
        return 29;
    }
    return days_in_month[month - 1];
}

/* 将 64 位时间戳（秒）转换为 UTC 时间 */
static void timestamp_to_utc(uint64_t timestamp, utc_t *utc)
{
    uint64_t days = timestamp / 86400;            /* 1天 = 86400秒 */
    uint64_t seconds_in_day = timestamp % 86400;  /* 当天剩余秒数 */

    int year = 1970;
    while (days >= (uint64_t)(is_leap_year(year) ? 366 : 365)) {
        days -= (is_leap_year(year) ? 366 : 365);
        year++;
    }

    int month = 1;
    while (days >= (uint64_t)get_days_in_month(year, month)) {
        days -= get_days_in_month(year, month);
        month++;
    }

    utc->year   = year;
    utc->month  = month;
    utc->day    = (int)days + 1;
    utc->hour   = (int)(seconds_in_day / 3600);
    utc->minute = (int)((seconds_in_day % 3600) / 60);
    utc->second = (int)(seconds_in_day % 60);
}

/* 将 UTC 时间转换为 64 位时间戳（秒） */
static uint64_t utc_to_timestamp(utc_t *utc)
{
    uint64_t days = 0;
    int year = 1970;
    while (year < utc->year) {
        days += (is_leap_year(year) ? 366 : 365);
        year++;
    }
    for (int month = 1; month < utc->month; month++) {
        days += get_days_in_month(utc->year, month);
    }
    days += utc->day - 1;

    uint64_t seconds_in_day = (uint64_t)utc->hour * 3600
                            + (uint64_t)utc->minute * 60
                            + (uint64_t)utc->second;
    return days * 86400ULL + seconds_in_day;
}

/* 打印 UTC 时间（格式：YYYY-MM-DD HH:MM:SS）。
 * 注意：需工程把 printf 重定向到串口（syscalls.c 的 _write），否则看不到输出。 */
static void print_utc_time(utc_t *utc)
{
    printf("(UTC)%04d-%02d-%02d %02d:%02d:%02d\r\n",
           utc->year, utc->month, utc->day,
           utc->hour, utc->minute, utc->second);
}

static const utc_opt_t do_utc_opt = {
    timestamp_to_utc,
    utc_to_timestamp,
    print_utc_time
};
const utc_opt_t *utc_opt = &do_utc_opt;