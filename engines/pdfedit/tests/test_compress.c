/* Native tests for making PDFs smaller. Built + run by `pnpm test:native`. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "../src/alloo_pdfedit.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

struct bytes { char *data; size_t length, capacity; };

static void append(struct bytes *b, const void *data, size_t length) {
  if (b->length + length > b->capacity) {
    b->capacity = (b->length + length) * 2 + 64;
    b->data = realloc(b->data, b->capacity);
    if (!b->data) { fprintf(stderr, "out of memory\n"); exit(1); }
  }
  memcpy(b->data + b->length, data, length);
  b->length += length;
}

static void text(struct bytes *b, const char *value) { append(b, value, strlen(value)); }

/* Adds object `number` (objects must come in order) and records its offset. */
static void object(struct bytes *b, size_t *offsets, int number, const char *dict, const void *data, size_t length) {
  char head[64];
  offsets[number] = b->length;
  snprintf(head, sizeof head, "%d 0 obj\n", number);
  text(b, head);
  text(b, dict);
  if (data) {
    text(b, "\nstream\n");
    append(b, data, length);
    text(b, "\nendstream");
  }
  text(b, "\nendobj\n");
}

/*
 * One A4 page with text and four pictures: 5 an uncompressed 8 x 4 RGB picture with soft mask
 * 6, 7 a picture in an unknown format, 8 a CMYK picture. In memory from alloo_alloc.
 */
static uint8_t *make_pdf(size_t *length) {
  static const char content[] = "BT /F1 12 Tf 72 720 Td (Hello) Tj ET q 100 0 0 50 72 600 cm /Im1 Do /Im2 Do /Im3 Do Q";
  uint8_t rgb[8 * 4 * 3], alpha[8 * 4], cmyk[2 * 2 * 4];
  for (size_t i = 0; i < sizeof rgb; i++) rgb[i] = (uint8_t)(i * 37);
  for (size_t i = 0; i < sizeof alpha; i++) alpha[i] = (uint8_t)(i * 8);
  memset(cmyk, 9, sizeof cmyk);
  struct bytes b = { 0 };
  size_t offsets[10] = { 0 };
  char dict[512];
  text(&b, "%PDF-1.4\n");
  object(&b, offsets, 1, "<< /Type /Catalog /Pages 2 0 R >>", NULL, 0);
  object(&b, offsets, 2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", NULL, 0);
  object(&b, offsets, 3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << "
    "/Font << /F1 9 0 R >> /XObject << /Im1 5 0 R /Im2 7 0 R /Im3 8 0 R >> >> >>", NULL, 0);
  snprintf(dict, sizeof dict, "<< /Length %zu >>", strlen(content));
  object(&b, offsets, 4, dict, content, strlen(content));
  snprintf(dict, sizeof dict, "<< /Type /XObject /Subtype /Image /Width 8 /Height 4 /ColorSpace /DeviceRGB "
    "/BitsPerComponent 8 /SMask 6 0 R /Length %zu >>", sizeof rgb);
  object(&b, offsets, 5, dict, rgb, sizeof rgb);
  snprintf(dict, sizeof dict, "<< /Type /XObject /Subtype /Image /Width 8 /Height 4 /ColorSpace /DeviceGray "
    "/BitsPerComponent 8 /Length %zu >>", sizeof alpha);
  object(&b, offsets, 6, dict, alpha, sizeof alpha);
  object(&b, offsets, 7, "<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB "
    "/BitsPerComponent 8 /Filter /JPXDecode /Length 12 >>", "UNKNOWN-DATA", 12);
  snprintf(dict, sizeof dict, "<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceCMYK "
    "/BitsPerComponent 8 /Length %zu >>", sizeof cmyk);
  object(&b, offsets, 8, dict, cmyk, sizeof cmyk);
  object(&b, offsets, 9, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", NULL, 0);
  const size_t xref = b.length;
  text(&b, "xref\n0 10\n0000000000 65535 f \n");
  for (int i = 1; i < 10; i++) {
    char line[32];
    snprintf(line, sizeof line, "%010zu 00000 n \n", offsets[i]);
    text(&b, line);
  }
  snprintf(dict, sizeof dict, "trailer\n<< /Size 10 /Root 1 0 R >>\nstartxref\n%zu\n%%%%EOF\n", xref);
  text(&b, dict);
  uint8_t *copy = alloo_alloc(b.length);
  memcpy(copy, b.data, b.length);
  *length = b.length;
  free(b.data);
  return copy;
}

static int contains(const uint8_t *data, size_t length, const char *needle) {
  const size_t n = strlen(needle);
  for (size_t i = 0; i + n <= length; i++) {
    if (memcmp(data + i, needle, n) == 0) return 1;
  }
  return 0;
}

static void test_compress(void) {
  size_t length = 0;
  uint8_t *pdf = make_pdf(&length);
  /* Only the RGB picture can be made smaller: the mask, the unknown format and CMYK stay. */
  CHECK(alloo_pdfedit_compress_open(pdf, length) == 1);
  uint32_t info[ALLOO_PDFEDIT_IMAGE_INFO];
  CHECK(alloo_pdfedit_image_info(0, info) == ALLOO_PDFEDIT_OK);
  CHECK(info[0] == ALLOO_PDFEDIT_IMAGE_PIXELS);
  CHECK(info[1] == 8 && info[2] == 4 && info[3] == 3);
  CHECK(info[4] == 8 * 4 * 3);
  CHECK(info[5] == 595 && info[6] == 842);
  CHECK(alloo_pdfedit_image_info(1, info) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_image_info(0, NULL) == ALLOO_PDFEDIT_ARGUMENT);

  CHECK(alloo_pdfedit_image_read(0) == 8 * 4 * 3);
  CHECK(alloo_pdfedit_output_size() == 8 * 4 * 3);
  CHECK(alloo_pdfedit_output()[3] == (uint8_t)(3 * 37));
  CHECK(alloo_pdfedit_image_read(5) == ALLOO_PDFEDIT_ARGUMENT);

  static const uint8_t fake[] = { 0xFF, 0xD8, 'A', 'L', 'L', 'O', 'O', 0xFF, 0xD9 };
  CHECK(alloo_pdfedit_image_replace(0, fake, sizeof fake, 0, 2) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_image_replace(0, NULL, 4, 4, 2) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_image_replace(0, fake, sizeof fake, 4, 2) == ALLOO_PDFEDIT_OK);
  CHECK(alloo_pdfedit_compress_write() == 1);
  const uint8_t *out = alloo_pdfedit_output();
  const size_t size = alloo_pdfedit_output_size();
  CHECK(size > 0 && memcmp(out, "%PDF-", 5) == 0);
  CHECK(contains(out, size, "/DCTDecode"));
  CHECK(contains(out, size, "ALLOO"));
  CHECK(contains(out, size, "/SMask"));
  CHECK(contains(out, size, "UNKNOWN-DATA"));
  CHECK(contains(out, size, "/ObjStm"));

  /* The written file opens with the same page. */
  uint8_t *copy = alloo_alloc(size);
  memcpy(copy, out, size);
  const int document = alloo_pdfedit_open(copy, size);
  CHECK(document > 0);
  CHECK(alloo_pdfedit_pages(document) == 1);
  alloo_pdfedit_close(document);

  /* Reset forgets the new picture. */
  CHECK(alloo_pdfedit_compress_reset() == 1);
  CHECK(alloo_pdfedit_compress_write() == 1);
  CHECK(!contains(alloo_pdfedit_output(), alloo_pdfedit_output_size(), "/DCTDecode"));
  alloo_pdfedit_output_free();
  alloo_pdfedit_compress_close();
  CHECK(alloo_pdfedit_compress_write() == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_compress_reset() == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_image_read(0) == ALLOO_PDFEDIT_ARGUMENT);
}

static void test_bad_input(void) {
  CHECK(alloo_pdfedit_compress_open(NULL, 10) == ALLOO_PDFEDIT_ARGUMENT);
  static const char junk[] = "not a pdf at all";
  uint8_t *data = alloo_alloc(sizeof junk);
  memcpy(data, junk, sizeof junk);
  CHECK(alloo_pdfedit_compress_open(data, sizeof junk) == ALLOO_PDFEDIT_DAMAGED);
  CHECK(alloo_pdfedit_compress_write() == ALLOO_PDFEDIT_ARGUMENT);
}

int main(void) {
  test_compress();
  test_bad_input();
  if (failures) {
    fprintf(stderr, "%d check(s) failed\n", failures);
    return 1;
  }
  printf("pdfedit compress: all tests passed\n");
  return 0;
}
