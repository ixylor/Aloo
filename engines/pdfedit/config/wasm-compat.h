/* Included before every qpdf source in the WebAssembly build. */
#ifndef ALLOO_WASM_COMPAT_H
#define ALLOO_WASM_COMPAT_H

#include <time.h>

/* WASI has no time zones (everything is UTC), so its libc leaves out tzset. */
static inline void tzset(void) {}

#endif
