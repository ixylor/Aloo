#include <stdbool.h>
#include <string.h>

#include "alloo_qr.h"
#include "../third_party/qrcodegen/qrcodegen.h"

_Static_assert(ALLOO_QR_SIZE_MAX == qrcodegen_VERSION_MAX * 4 + 17, "QR size limit must match the library.");

static uint8_t input[ALLOO_QR_INPUT_MAX + 1];
static uint8_t scratch[qrcodegen_BUFFER_LEN_MAX];
static uint8_t code[qrcodegen_BUFFER_LEN_MAX];
static uint8_t matrix[ALLOO_QR_SIZE_MAX * ALLOO_QR_SIZE_MAX];

uint8_t *alloo_qr_input(void) {
    return input;
}

const uint8_t *alloo_qr_matrix(void) {
    return matrix;
}

int alloo_qr_encode(size_t length, int ecc) {
    if (length > ALLOO_QR_INPUT_MAX || ecc < ALLOO_QR_LOW || ecc > ALLOO_QR_HIGH) {
        return 0;
    }
    input[length] = 0;
    bool has_zero = false;
    for (size_t i = 0; i < length; i++) {
        has_zero = has_zero || input[i] == 0;
    }

    bool ok;
    if (has_zero) {
        memcpy(scratch, input, length);
        ok = qrcodegen_encodeBinary(scratch, length, code, (enum qrcodegen_Ecc)ecc,
            qrcodegen_VERSION_MIN, qrcodegen_VERSION_MAX, qrcodegen_Mask_AUTO, true);
    } else {
        /* Picks numeric, alphanumeric or byte mode, whichever makes the smallest code. */
        ok = qrcodegen_encodeText((const char *)input, scratch, code, (enum qrcodegen_Ecc)ecc,
            qrcodegen_VERSION_MIN, qrcodegen_VERSION_MAX, qrcodegen_Mask_AUTO, true);
    }
    if (!ok) {
        return 0;
    }

    const int size = qrcodegen_getSize(code);
    for (int y = 0; y < size; y++) {
        for (int x = 0; x < size; x++) {
            matrix[(size_t)y * (size_t)size + (size_t)x] = qrcodegen_getModule(code, x, y) ? 1 : 0;
        }
    }
    return size;
}

#if defined(__wasm__)
/* The freestanding build has no C library; these cover what the QR library uses. */
__attribute__((no_builtin)) void *memset(void *destination, int value, size_t length) {
    uint8_t *out = destination;
    for (size_t i = 0; i < length; i++) {
        out[i] = (uint8_t)value;
    }
    return destination;
}

__attribute__((no_builtin)) void *memcpy(void *restrict destination, const void *restrict source, size_t length) {
    uint8_t *out = destination;
    const uint8_t *in = source;
    for (size_t i = 0; i < length; i++) {
        out[i] = in[i];
    }
    return destination;
}

__attribute__((no_builtin)) void *memmove(void *destination, const void *source, size_t length) {
    uint8_t *out = destination;
    const uint8_t *in = source;
    if (out < in) {
        for (size_t i = 0; i < length; i++) {
            out[i] = in[i];
        }
    } else {
        for (size_t i = length; i > 0; i--) {
            out[i - 1] = in[i - 1];
        }
    }
    return destination;
}

__attribute__((no_builtin)) size_t strlen(const char *text) {
    size_t length = 0;
    while (text[length] != 0) {
        length++;
    }
    return length;
}

__attribute__((no_builtin)) char *strchr(const char *text, int character) {
    for (;; text++) {
        if (*text == (char)character) {
            return (char *)text;
        }
        if (*text == 0) {
            return NULL;
        }
    }
}
#endif
