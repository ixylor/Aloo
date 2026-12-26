#ifndef ALLOO_QR_H
#define ALLOO_QR_H

#include <stddef.h>
#include <stdint.h>

#if defined(__wasm__)
#define ALLOO_EXPORT(name) __attribute__((export_name(#name)))
#else
#define ALLOO_EXPORT(name)
#endif

/* Most bytes one QR code can hold (version 40, low error correction). */
#define ALLOO_QR_INPUT_MAX 2953
/* Widest QR code in modules (version 40). */
#define ALLOO_QR_SIZE_MAX 177

/* Error correction levels, matching enum qrcodegen_Ecc. */
enum alloo_qr_ecc { ALLOO_QR_LOW = 0, ALLOO_QR_MEDIUM = 1, ALLOO_QR_QUARTILE = 2, ALLOO_QR_HIGH = 3 };

/* Buffer of ALLOO_QR_INPUT_MAX bytes the caller fills with the text to encode. */
ALLOO_EXPORT(alloo_qr_input)
uint8_t *alloo_qr_input(void);
/* Buffer of ALLOO_QR_SIZE_MAX * ALLOO_QR_SIZE_MAX bytes: one byte per module, 1 = dark, row by row. */
ALLOO_EXPORT(alloo_qr_matrix)
const uint8_t *alloo_qr_matrix(void);
/*
 * Encodes the first `length` bytes of the input buffer. Returns the width of the code in
 * modules (21 to 177) and fills the matrix, or 0 if the text does not fit or `ecc` is invalid.
 */
ALLOO_EXPORT(alloo_qr_encode)
int alloo_qr_encode(size_t length, int ecc);

#endif
