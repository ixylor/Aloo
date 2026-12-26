/* Minimal headers for the freestanding WebAssembly build of the archive engine. */
#ifndef ALLOO_ARCHIVE_STRING_H
#define ALLOO_ARCHIVE_STRING_H
#include <stddef.h>
void *memset(void *destination, int value, size_t length);
void *memcpy(void *restrict destination, const void *restrict source, size_t length);
void *memmove(void *destination, const void *source, size_t length);
#endif
