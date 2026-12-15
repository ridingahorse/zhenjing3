#ifndef APP_COMMAND_H
#define APP_COMMAND_H
#include "calibration.h"

enum {
    CMD_ECHO = 0x00,
    CMD_INFO = 0x01,
    CMD_PREVIEW = 0x02,
    CMD_GET_PARAMS = 0x08,
    CMD_SET_PARAM = 0x09,
    CMD_GRID = 0x10,
    CMD_POINT = 0xF0,
    CMD_POINT_SIGNED = 0xF1
};

enum {
    CMD_UNSUPPORTED = 1,
    CMD_BAD_LENGTH = 2,
    CMD_BUFFER_FULL = 3,
    CMD_INVALID_POINT = 4,
    CMD_OUTPUT_OFF = 5,
    CMD_PARAM_INVALID = 6
};

bool command_start(const calibration_config_t *config);
#endif
