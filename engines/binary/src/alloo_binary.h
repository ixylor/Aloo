#ifndef ALLOO_BINARY_H
#define ALLOO_BINARY_H

#include <stddef.h>
#include <stdint.h>

#if defined(__wasm__)
#define ALLOO_EXPORT(name) __attribute__((export_name(#name)))
#else
#define ALLOO_EXPORT(name)
#endif

ALLOO_EXPORT(alloo_crc32)
uint32_t alloo_crc32(const uint8_t *data, size_t length, uint32_t previous);
ALLOO_EXPORT(alloo_detect)
int alloo_detect(const uint8_t *data, size_t length);
ALLOO_EXPORT(alloo_detect_ext)
const char *alloo_detect_ext(int id);
ALLOO_EXPORT(alloo_detect_mime)
const char *alloo_detect_mime(int id);
ALLOO_EXPORT(alloo_detect_label)
const char *alloo_detect_label(int id);
ALLOO_EXPORT(alloo_compare)
int64_t alloo_compare(const uint8_t *a, size_t na, const uint8_t *b, size_t nb,
                      uint64_t *diff_count);

#if defined(__wasm__)
ALLOO_EXPORT(alloo_alloc)
void *alloo_alloc(size_t size);
ALLOO_EXPORT(alloo_free)
void alloo_free(void *ptr);
#endif

#undef ALLOO_EXPORT

#endif
