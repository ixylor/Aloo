/* Included before every Leptonica source in the WebAssembly build. WASI has no process clocks
   or temporary files; the engine never times itself or writes files, so it is given
   versions that report failure (wasi/stubs.c). */
#ifndef ALLOO_OCR_WASI_COMPAT_H
#define ALLOO_OCR_WASI_COMPAT_H

#define _WASI_EMULATED_PROCESS_CLOCKS 1
#include <stdlib.h>

int mkstemp(char *pattern);

#endif
