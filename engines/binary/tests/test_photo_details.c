/* Native tests for alloo_photo_details: finding and removing photo details. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "../src/alloo_binary.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

struct buffer { uint8_t bytes[4096]; size_t length; };

static void put(struct buffer *b, const void *data, size_t count) {
  if (b->length + count > sizeof b->bytes) abort();
  memcpy(b->bytes + b->length, data, count);
  b->length += count;
}
static void put8(struct buffer *b, uint8_t v) { put(b, &v, 1); }
static void be16(struct buffer *b, uint16_t v) { put8(b, (uint8_t)(v >> 8)); put8(b, (uint8_t)v); }
static void be32(struct buffer *b, uint32_t v) { be16(b, (uint16_t)(v >> 16)); be16(b, (uint16_t)v); }
static void le32(struct buffer *b, uint32_t v) { for (int i = 0; i < 4; ++i) put8(b, (uint8_t)(v >> (8 * i))); }

static size_t find(const uint8_t *data, size_t length, const void *needle, size_t count) {
  for (size_t i = 0; i + count <= length; ++i) if (memcmp(data + i, needle, count) == 0) return i;
  return (size_t)-1;
}
static int contains(const uint8_t *data, size_t length, const char *text) {
  return find(data, length, text, strlen(text)) != (size_t)-1;
}

/* Big-endian TIFF with IFD0 (model, orientation, Exif and GPS pointers), Exif IFD (date) and GPS IFD. */
static void tiff(struct buffer *b, uint16_t orientation) {
  size_t base = b->length;
  put(b, "MM\0\x2a", 4); be32(b, 8);
  /* IFD0 at 8: 4 entries -> ends at 8 + 2 + 48 + 4 = 62 */
  be16(b, 4);
  be16(b, 0x0110); be16(b, 2); be32(b, 8); be32(b, 98);           /* model "TestCam" at 98 */
  be16(b, 0x0112); be16(b, 3); be32(b, 1); be16(b, orientation); be16(b, 0);
  be16(b, 0x8769); be16(b, 4); be32(b, 1); be32(b, 62);           /* Exif IFD */
  be16(b, 0x8825); be16(b, 4); be32(b, 1); be32(b, 80);           /* GPS IFD */
  be32(b, 0);
  /* Exif IFD at 62: 1 entry -> ends at 80 */
  be16(b, 1);
  be16(b, 0x9003); be16(b, 2); be32(b, 20); be32(b, 106);
  be32(b, 0);
  CHECK(b->length - base == 80);
  /* GPS IFD at 80: 1 entry -> ends at 98 */
  be16(b, 1);
  be16(b, 0x0001); be16(b, 2); be32(b, 2); put(b, "N\0\0\0", 4);
  be32(b, 0);
  CHECK(b->length - base == 98);
  put(b, "TestCam", 8);
  put(b, "2024:01:02 03:04:05", 20);
}

static const uint8_t scan[] = { 0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xff, 0x00, 0x78 };

static void jpeg(struct buffer *b, uint16_t orientation) {
  b->length = 0;
  put(b, "\xff\xd8", 2);
  put(b, "\xff\xe0\x00\x10JFIF\0\x01\x01\0\0\x01\0\x01\0\0", 18);           /* APP0 */
  struct buffer exif = { .length = 0 };
  put(&exif, "Exif\0\0", 6); tiff(&exif, orientation);
  put(b, "\xff\xe1", 2); be16(b, (uint16_t)(exif.length + 2)); put(b, exif.bytes, exif.length);
  put(b, "\xff\xe1\x00\x0chttp://xmp", 14);                                  /* XMP */
  put(b, "\xff\xe2\x00\x0eICC_PROFILE\0", 16);                              /* APP2 kept */
  put(b, "\xff\xed\x00\x0aIPTC-xxx", 12);                                     /* APP13 */
  put(b, "\xff\xee\x00\x08" "Adobe\0", 10);                                      /* APP14 kept */
  put(b, "\xff\xfe\x00\x08secret", 10);                                       /* COM */
  put(b, "\xff\xdb\x00\x04\x00\x01", 6);                                      /* DQT */
  put(b, "\xff\xda\x00\x04\x00\x00", 6);                                      /* SOS */
  put(b, scan, sizeof scan);
  put(b, "\xff\xd9", 2);
  put(b, "trailing", 8);
}

static size_t run(const uint8_t *data, size_t length, uint32_t *details, int clean, uint8_t **out) {
  /* An exact-size heap copy so a read past `length` is caught by tools that check memory. */
  uint8_t *copy = malloc(length ? length : 1);
  if (!copy) abort();
  if (length) memcpy(copy, data, length);
  size_t result = alloo_photo_details(copy, length, details, clean);
  if (out) *out = copy;
  else free(copy);
  return result;
}

static void every_prefix(const uint8_t *data, size_t length) {
  for (size_t n = 0; n < length; ++n) {
    uint32_t a = 0, b = 0;
    size_t inspect = run(data, n, &a, 0, NULL);
    size_t clean = run(data, n, &b, 1, NULL);
    CHECK(inspect == clean && a == b && inspect <= n);
  }
}

static void test_jpeg(void) {
  struct buffer b;
  jpeg(&b, 6);
  uint32_t details = 0;
  uint8_t before[sizeof b.bytes];
  memcpy(before, b.bytes, b.length);
  size_t inspected = alloo_photo_details(b.bytes, b.length, &details, 0);
  CHECK(memcmp(before, b.bytes, b.length) == 0);                 /* inspecting changes nothing */
  uint32_t expected = ALLOO_PHOTO_EXIF | ALLOO_PHOTO_GPS | ALLOO_PHOTO_MODEL | ALLOO_PHOTO_DATE |
                      ALLOO_PHOTO_XMP | ALLOO_PHOTO_IPTC | ALLOO_PHOTO_TEXT | ALLOO_PHOTO_TRAILING;
  CHECK(details == expected);

  uint32_t cleaned_details = 0;
  size_t n = alloo_photo_details(b.bytes, b.length, &cleaned_details, 1);
  CHECK(n == inspected && n > 0 && cleaned_details == expected);
  CHECK(!contains(b.bytes, n, "TestCam") && !contains(b.bytes, n, "2024:01"));
  CHECK(!contains(b.bytes, n, "http://xmp") && !contains(b.bytes, n, "IPTC") && !contains(b.bytes, n, "secret"));
  CHECK(contains(b.bytes, n, "JFIF") && contains(b.bytes, n, "ICC_PROFILE") && contains(b.bytes, n, "Adobe"));
  CHECK(b.bytes[n - 2] == 0xff && b.bytes[n - 1] == 0xd9);       /* ends at the end marker */
  /* Only the orientation is kept, right after APP0. */
  static const uint8_t rotation[] = { 0xff, 0xe1, 0x00, 0x22, 'E', 'x', 'i', 'f', 0, 0, 'M', 'M', 0, 0x2a,
    0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0 };
  CHECK(memcmp(b.bytes + 20, rotation, sizeof rotation) == 0);
  /* The compressed image is untouched. */
  size_t sos = find(b.bytes, n, "\xff\xda", 2);
  size_t old_sos = find(before, b.length, "\xff\xda", 2);
  CHECK(sos != (size_t)-1 && n - sos == 6 + sizeof scan + 2);
  CHECK(memcmp(b.bytes + sos, before + old_sos, n - sos) == 0);
  /* Cleaning again finds only the orientation block. */
  CHECK(alloo_photo_details(b.bytes, n, &details, 1) == n && details == ALLOO_PHOTO_EXIF);

  /* Upright photos lose the whole Exif block. */
  jpeg(&b, 1);
  n = alloo_photo_details(b.bytes, b.length, &details, 1);
  CHECK(n > 0 && find(b.bytes, n, "Exif", 4) == (size_t)-1);

  /* A scan cut short is kept as it is; a cut inside the headers is refused. */
  jpeg(&b, 1);
  size_t cut = find(b.bytes, b.length, "\xff\xd9", 2);
  CHECK(run(b.bytes, cut, &details, 1, NULL) > 0);
  CHECK(run(b.bytes, 30, &details, 1, NULL) == 0);
  every_prefix(b.bytes, b.length);
  jpeg(&b, 6);
  every_prefix(b.bytes, b.length);

  /* Lying segment lengths. */
  jpeg(&b, 1);
  b.bytes[4] = 0xff; b.bytes[5] = 0xff;                           /* APP0 claims 65535 bytes */
  CHECK(alloo_photo_details(b.bytes, b.length, &details, 1) == 0);
  jpeg(&b, 1);
  b.bytes[4] = 0; b.bytes[5] = 1;                                 /* shorter than its own length field */
  CHECK(alloo_photo_details(b.bytes, b.length, &details, 1) == 0);
  CHECK(alloo_photo_details(b.bytes, b.length, NULL, 1) == 0);

  /* Exif with lying offsets and counts is still removed, without reading past it. */
  struct buffer bad = { .length = 0 };
  put(&bad, "\xff\xd8\xff\xe1\x00\x16" "Exif\0\0" "MM\0\x2a\xff\xff\xff\xf0" "\xff\xff\x01\x10\x00\x02", 26);
  put(&bad, "\xff\xe1\x00\x1e" "Exif\0\0" "II\x2a\0\x08\0\0\0" "\x01\0\x10\x01\x02\0\xff\xff\xff\xff\xf0\xff\xff\xff", 32);
  put(&bad, "\xff\xda\x00\x02\x01\x02\xff\xd9", 8);
  n = run(bad.bytes, bad.length, &details, 1, NULL);
  CHECK(n == 2 + 8 && details == ALLOO_PHOTO_EXIF);
  every_prefix(bad.bytes, bad.length);
}

static void chunk(struct buffer *b, const char *type, const void *data, uint32_t size) {
  be32(b, size); put(b, type, 4); put(b, data, size); be32(b, alloo_crc32((const uint8_t *)type, 4, 0));
}

static void png(struct buffer *b) {
  b->length = 0;
  put(b, "\x89PNG\r\n\x1a\n", 8);
  chunk(b, "IHDR", "\0\0\0\1\0\0\0\1\x08\x02\0\0\0", 13);
  chunk(b, "tEXt", "Comment\0secret", 14);
  chunk(b, "tIME", "\x07\xe8\1\2\3\4\5", 7);
  struct buffer exif = { .length = 0 };
  tiff(&exif, 1);
  chunk(b, "eXIf", exif.bytes, (uint32_t)exif.length);
  chunk(b, "iTXt", "Title\0\0\0\0\0hidden", 16);
  chunk(b, "zTXt", "Note\0\0xx", 8);
  chunk(b, "IDAT", "pixels", 6);
  chunk(b, "IEND", "", 0);
}

static void test_png(void) {
  struct buffer b;
  png(&b);
  uint32_t details = 0;
  size_t inspected = alloo_photo_details(b.bytes, b.length, &details, 0);
  uint32_t expected = ALLOO_PHOTO_EXIF | ALLOO_PHOTO_GPS | ALLOO_PHOTO_MODEL | ALLOO_PHOTO_DATE |
                      ALLOO_PHOTO_TEXT | ALLOO_PHOTO_TIME;
  CHECK(details == expected);
  size_t n = alloo_photo_details(b.bytes, b.length, &details, 1);
  CHECK(n == inspected && n == 8 + 25 + 18 + 12);
  CHECK(memcmp(b.bytes + 8 + 4, "IHDR", 4) == 0 && memcmp(b.bytes + 33 + 4, "IDAT", 4) == 0);
  CHECK(memcmp(b.bytes + 51 + 4, "IEND", 4) == 0);

  png(&b);
  put(&b, "extra", 5);
  CHECK(alloo_photo_details(b.bytes, b.length, &details, 1) == n && (details & ALLOO_PHOTO_TRAILING));

  png(&b);
  every_prefix(b.bytes, b.length);
  CHECK(run(b.bytes, b.length - 12, &details, 1, NULL) == 0);    /* no end chunk */

  png(&b);
  b.bytes[33] = 0xff; b.bytes[34] = 0xff; b.bytes[35] = 0xff; b.bytes[36] = 0xff;  /* tEXt length */
  CHECK(alloo_photo_details(b.bytes, b.length, &details, 1) == 0);
  png(&b);
  b.bytes[11] = 14;                                                /* IHDR must be 13 bytes */
  CHECK(alloo_photo_details(b.bytes, b.length, &details, 1) == 0);
}

static void riff_chunk(struct buffer *b, const char *type, const void *data, uint32_t size) {
  put(b, type, 4); le32(b, size); put(b, data, size);
  if (size & 1) put8(b, 0);
}

static void webp(struct buffer *b) {
  b->length = 0;
  put(b, "RIFF", 4); le32(b, 0); put(b, "WEBP", 4);
  riff_chunk(b, "VP8X", "\x3c\0\0\0\0\0\0\0\0\0", 10);          /* ICC, alpha, EXIF, XMP flags */
  riff_chunk(b, "ICCP", "icc", 3);
  riff_chunk(b, "VP8L", "\x2f\0\0\0\0", 5);
  struct buffer exif = { .length = 0 };
  put(&exif, "Exif\0\0", 6); tiff(&exif, 1);
  riff_chunk(b, "EXIF", exif.bytes, (uint32_t)exif.length);
  riff_chunk(b, "XMP ", "<x:xmpmeta/>", 12);
  uint32_t size = (uint32_t)b->length - 8;
  for (int i = 0; i < 4; ++i) b->bytes[4 + i] = (uint8_t)(size >> (8 * i));
}

static uint32_t riff_size(const uint8_t *data) {
  return (uint32_t)data[4] | (uint32_t)data[5] << 8 | (uint32_t)data[6] << 16 | (uint32_t)data[7] << 24;
}

static void test_webp(void) {
  struct buffer b;
  webp(&b);
  uint32_t details = 0;
  size_t inspected = alloo_photo_details(b.bytes, b.length, &details, 0);
  CHECK(b.bytes[20] == 0x3c && riff_size(b.bytes) == b.length - 8);
  CHECK(details == (ALLOO_PHOTO_EXIF | ALLOO_PHOTO_GPS | ALLOO_PHOTO_MODEL | ALLOO_PHOTO_DATE | ALLOO_PHOTO_XMP));
  size_t n = alloo_photo_details(b.bytes, b.length, &details, 1);
  CHECK(n == inspected && n == 12 + 18 + 12 + 14);
  CHECK(b.bytes[20] == 0x30);                                       /* EXIF and XMP flags cleared */
  CHECK(riff_size(b.bytes) == n - 8);
  CHECK(!contains(b.bytes, n, "TestCam") && !contains(b.bytes, n, "xmpmeta"));
  CHECK(memcmp(b.bytes + 42, "VP8L", 4) == 0);
  CHECK(alloo_photo_details(b.bytes, n, &details, 1) == n && details == 0);

  webp(&b);
  put(&b, "tail", 4);
  CHECK(alloo_photo_details(b.bytes, b.length, &details, 1) == n && (details & ALLOO_PHOTO_TRAILING));

  webp(&b);
  every_prefix(b.bytes, b.length);
  webp(&b);
  b.bytes[4] = 0xff; b.bytes[5] = 0xff; b.bytes[6] = 0xff; b.bytes[7] = 0xff;     /* RIFF size */
  CHECK(alloo_photo_details(b.bytes, b.length, &details, 1) == 0);
  webp(&b);
  b.bytes[34] = 0xf0; b.bytes[35] = 0xff; b.bytes[36] = 0xff; b.bytes[37] = 0xff; /* ICCP size */
  CHECK(alloo_photo_details(b.bytes, b.length, &details, 1) == 0);
  webp(&b);
  b.bytes[16] = 9;                                                  /* VP8X must be 10 bytes */
  CHECK(alloo_photo_details(b.bytes, b.length, &details, 1) == 0);
}

int main(void) {
  uint32_t details = 7;
  CHECK(alloo_photo_details(NULL, 0, &details, 1) == 0 && details == 0);
  CHECK(alloo_photo_details((uint8_t *)"GIF89a......", 12, &details, 1) == 0);
  test_jpeg();
  test_png();
  test_webp();
  if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
  puts("native photo details: all tests passed");
  return 0;
}
