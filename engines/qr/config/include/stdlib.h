/* Minimal headers for the freestanding WebAssembly build of the QR engine. */
#ifndef ALLOO_QR_STDLIB_H
#define ALLOO_QR_STDLIB_H
#include <stddef.h>
static inline int abs(int value) { return value < 0 ? -value : value; }
static inline long labs(long value) { return value < 0 ? -value : value; }
#endif
