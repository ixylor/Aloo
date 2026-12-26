#ifndef ALLOO_JPEG_H
#define ALLOO_JPEG_H

#include <stddef.h>
#include <stdint.h>

/* Input buffers must start at an address returned by alloo_alloc.
 * A successful operation transfers ownership of its output to the caller. */
void *alloo_alloc(size_t size);
void alloo_free(void *data);
int alloo_jpeg_encode(const uint8_t *rgba, uint32_t width, uint32_t height,
                      int quality, int progressive, uint8_t **out, size_t *length);
int alloo_jpeg_decode(const uint8_t *jpeg, size_t length, uint8_t **out,
                      uint32_t *width, uint32_t *height);
/* Peak bytes held by the most recent decode: library memory plus pixels. */
size_t alloo_jpeg_peak_bytes(void);

#endif
