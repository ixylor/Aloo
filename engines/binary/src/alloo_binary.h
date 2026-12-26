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

enum alloo_photo_detail {
    ALLOO_PHOTO_EXIF = 1 << 0,
    ALLOO_PHOTO_GPS = 1 << 1,
    ALLOO_PHOTO_MODEL = 1 << 2,
    ALLOO_PHOTO_DATE = 1 << 3,
    ALLOO_PHOTO_XMP = 1 << 4,
    ALLOO_PHOTO_IPTC = 1 << 5,
    ALLOO_PHOTO_TEXT = 1 << 6,
    ALLOO_PHOTO_TIME = 1 << 7,
    ALLOO_PHOTO_TRAILING = 1 << 8,
    ALLOO_PHOTO_C2PA = 1 << 9,  /* Content Credentials (JUMBF) */
    ALLOO_PHOTO_OTHER = 1 << 10, /* other maker or app blocks */
};

/* Return the cleaned length, or zero for invalid input. Inspect with clean=0.
 * ALLOO_PHOTO_EXIF is set for every Exif block, even one that only holds the orientation. */
ALLOO_EXPORT(alloo_photo_details)
size_t alloo_photo_details(uint8_t *data, size_t length, uint32_t *details, int clean);
/* The same cleaning, but ALLOO_PHOTO_EXIF is only set when an Exif block holds more than
 * the orientation, or cannot be read. Cleaning the result again reports nothing. */
ALLOO_EXPORT(alloo_photo_report)
size_t alloo_photo_report(uint8_t *data, size_t length, uint32_t *details, int clean);

#if defined(__wasm__)
ALLOO_EXPORT(alloo_alloc)
void *alloo_alloc(size_t size);
ALLOO_EXPORT(alloo_free)
void alloo_free(void *ptr);
#endif

#undef ALLOO_EXPORT

#endif
