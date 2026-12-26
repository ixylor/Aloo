/* Minimal headers for the freestanding WebAssembly build of the QR engine. */
#ifndef ALLOO_QR_ASSERT_H
#define ALLOO_QR_ASSERT_H
#define assert(condition) ((condition) ? (void)0 : __builtin_trap())
#endif
