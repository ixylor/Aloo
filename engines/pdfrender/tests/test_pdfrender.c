/* Native tests for the page drawer. Built + run by `pnpm test:native`. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <time.h>
#include "jpeglib.h"
#include "../src/alloo_pdfrender.h"
#include "../../pdf/src/alloo_pdf.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

struct bytes { uint8_t *data; size_t length, capacity; };

static void append(struct bytes *b, const void *data, size_t length) {
  if (b->length + length > b->capacity) {
    b->capacity = (b->length + length) * 2;
    b->data = realloc(b->data, b->capacity);
    if (!b->data) { fprintf(stderr, "out of memory\n"); exit(1); }
  }
  memcpy(b->data + b->length, data, length);
  b->length += length;
}

static void text(struct bytes *b, const char *s) { append(b, s, strlen(s)); }

static void add(struct bytes *b, int written) {
  CHECK(written > 0);
  if (written > 0) append(b, alloo_pdf_output(), (size_t)written);
}

/* A solid-colour baseline JPEG made with libjpeg. */
static uint8_t *solid_jpeg(unsigned width, unsigned height, const uint8_t rgb[3], unsigned long *size) {
  struct jpeg_compress_struct cinfo;
  struct jpeg_error_mgr error;
  unsigned char *out = NULL;
  cinfo.err = jpeg_std_error(&error);
  jpeg_create_compress(&cinfo);
  jpeg_mem_dest(&cinfo, &out, size);
  cinfo.image_width = width;
  cinfo.image_height = height;
  cinfo.input_components = 3;
  cinfo.in_color_space = JCS_RGB;
  jpeg_set_defaults(&cinfo);
  jpeg_set_quality(&cinfo, 95, TRUE);
  jpeg_start_compress(&cinfo, TRUE);
  uint8_t *row = malloc(width * 3);
  for (unsigned x = 0; x < width; x++) memcpy(row + x * 3, rgb, 3);
  while (cinfo.next_scanline < height) {
    JSAMPROW rows[1] = { row };
    jpeg_write_scanlines(&cinfo, rows, 1);
  }
  jpeg_finish_compress(&cinfo);
  jpeg_destroy_compress(&cinfo);
  free(row);
  return out;
}

/* An A4 PDF from Alloo's writer: page 1 has a red picture over its left half, page 2 a blue
   picture over all of it. Returned in memory from alloo_alloc. */
static const uint8_t red[3] = { 220, 20, 30 }, blue[3] = { 20, 40, 210 };

static uint8_t *make_pdf(size_t *length) {
  struct bytes pdf = { 0 };
  add(&pdf, alloo_pdf_begin());
  for (int page = 0; page < 2; page++) {
    unsigned long size = 0;
    uint8_t *jpeg = solid_jpeg(64, 64, page ? blue : red, &size);
    struct alloo_pdf_jpeg info;
    CHECK(alloo_pdf_jpeg_info(jpeg, size, &info) == ALLOO_PDF_OK);
    add(&pdf, alloo_pdf_page_start(&info, (uint32_t)size, 59528, 84189, 0, 0, page ? 59528 : 29764, 84189));
    append(&pdf, jpeg, size);
    add(&pdf, alloo_pdf_page_end());
    free(jpeg);
  }
  add(&pdf, alloo_pdf_finish());
  uint8_t *copy = alloo_alloc(pdf.length);
  memcpy(copy, pdf.data, pdf.length);
  *length = pdf.length;
  free(pdf.data);
  return copy;
}

/* ---- MD5 and RC4, for a PDF locked with the standard 40-bit security handler (revision 2). */
struct md5 { uint32_t state[4]; uint64_t length; uint8_t block[64]; size_t used; };

static uint32_t rol(uint32_t x, int c) { return (x << c) | (x >> (32 - c)); }

static void md5_block(struct md5 *m, const uint8_t *p) {
  static const uint32_t k[64] = {
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391 };
  static const int r[64] = { 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23,
    4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21 };
  uint32_t w[16];
  for (int i = 0; i < 16; i++) w[i] = (uint32_t)p[i * 4] | (uint32_t)p[i * 4 + 1] << 8 | (uint32_t)p[i * 4 + 2] << 16 | (uint32_t)p[i * 4 + 3] << 24;
  uint32_t a = m->state[0], b = m->state[1], c = m->state[2], d = m->state[3];
  for (int i = 0; i < 64; i++) {
    uint32_t f; int g;
    if (i < 16) { f = (b & c) | (~b & d); g = i; }
    else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
    else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
    else { f = c ^ (b | ~d); g = (7 * i) % 16; }
    uint32_t t = d; d = c; c = b;
    b = b + rol(a + f + k[i] + w[g], r[i]);
    a = t;
  }
  m->state[0] += a; m->state[1] += b; m->state[2] += c; m->state[3] += d;
}

static void md5_start(struct md5 *m) {
  m->state[0] = 0x67452301; m->state[1] = 0xefcdab89; m->state[2] = 0x98badcfe; m->state[3] = 0x10325476;
  m->length = 0; m->used = 0;
}

static void md5_add(struct md5 *m, const void *data, size_t length) {
  const uint8_t *p = data;
  m->length += length;
  while (length--) {
    m->block[m->used++] = *p++;
    if (m->used == 64) { md5_block(m, m->block); m->used = 0; }
  }
}

static void md5_end(struct md5 *m, uint8_t out[16]) {
  const uint64_t bits = m->length * 8;
  const uint8_t one = 0x80, zero = 0;
  md5_add(m, &one, 1);
  while (m->used != 56) md5_add(m, &zero, 1);
  for (int i = 0; i < 8; i++) { uint8_t byte = (uint8_t)(bits >> (8 * i)); md5_add(m, &byte, 1); }
  for (int i = 0; i < 16; i++) out[i] = (uint8_t)(m->state[i / 4] >> (8 * (i % 4)));
}

static void rc4(const uint8_t *key, size_t key_length, uint8_t *data, size_t length) {
  uint8_t s[256];
  for (int i = 0; i < 256; i++) s[i] = (uint8_t)i;
  for (int i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key_length]) & 255;
    uint8_t t = s[i]; s[i] = s[j]; s[j] = t;
  }
  for (size_t n = 0, i = 0, j = 0; n < length; n++) {
    i = (i + 1) & 255; j = (j + s[i]) & 255;
    uint8_t t = s[i]; s[i] = s[j]; s[j] = t;
    data[n] ^= s[(s[i] + s[j]) & 255];
  }
}

static const uint8_t padding[32] = {
  0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
  0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A };

static void pad(const char *password, uint8_t out[32]) {
  size_t n = strlen(password);
  if (n > 32) n = 32;
  memcpy(out, password, n);
  memcpy(out + n, padding, 32 - n);
}

static void hex(struct bytes *b, const uint8_t *data, size_t length) {
  char two[3];
  text(b, "<");
  for (size_t i = 0; i < length; i++) { snprintf(two, sizeof two, "%02X", data[i]); text(b, two); }
  text(b, ">");
}

/* A one-page PDF locked with `user` (and an owner password), whose encrypted content stream
   fills the page with green. */
static uint8_t *make_locked_pdf(const char *user, size_t *length) {
  const uint8_t id[16] = { 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16 };
  const int32_t permissions = -4;
  uint8_t padded[32], digest[16], owner[32], key[5], check[32];
  struct md5 m;

  pad("owner-secret", padded);
  md5_start(&m); md5_add(&m, padded, 32); md5_end(&m, digest);
  pad(user, owner);
  rc4(digest, 5, owner, 32);

  pad(user, padded);
  md5_start(&m); md5_add(&m, padded, 32); md5_add(&m, owner, 32);
  uint8_t p[4] = { (uint8_t)permissions, (uint8_t)(permissions >> 8), (uint8_t)(permissions >> 16), (uint8_t)(permissions >> 24) };
  md5_add(&m, p, 4); md5_add(&m, id, 16); md5_end(&m, digest);
  memcpy(key, digest, 5);
  memcpy(check, padding, 32);
  rc4(key, 5, check, 32);

  /* The content stream is object 4: its key is MD5(key, 4, 0, 0, 0, 0)[0..10]. */
  char content[] = "0 0.6 0.2 rg 0 0 200 200 re f";
  const size_t content_length = strlen(content);
  uint8_t object_key_input[10] = { 0 };
  memcpy(object_key_input, key, 5);
  object_key_input[5] = 4;
  uint8_t object_key[16];
  md5_start(&m); md5_add(&m, object_key_input, 10); md5_end(&m, object_key);
  rc4(object_key, 10, (uint8_t *)content, content_length);

  struct bytes pdf = { 0 };
  size_t offsets[6];
  char line[128];
  text(&pdf, "%PDF-1.4\n");
  offsets[1] = pdf.length; text(&pdf, "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  offsets[2] = pdf.length; text(&pdf, "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
  offsets[3] = pdf.length; text(&pdf, "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>\nendobj\n");
  offsets[4] = pdf.length;
  snprintf(line, sizeof line, "4 0 obj\n<< /Length %u >>\nstream\n", (unsigned)content_length);
  text(&pdf, line); append(&pdf, content, content_length); text(&pdf, "\nendstream\nendobj\n");
  offsets[5] = pdf.length;
  text(&pdf, "5 0 obj\n<< /Filter /Standard /V 1 /R 2 /O ");
  hex(&pdf, owner, 32); text(&pdf, " /U "); hex(&pdf, check, 32);
  snprintf(line, sizeof line, " /P %d >>\nendobj\n", (int)permissions); text(&pdf, line);
  const size_t xref = pdf.length;
  text(&pdf, "xref\n0 6\n0000000000 65535 f \n");
  for (int i = 1; i <= 5; i++) { snprintf(line, sizeof line, "%010u 00000 n \n", (unsigned)offsets[i]); text(&pdf, line); }
  text(&pdf, "trailer\n<< /Size 6 /Root 1 0 R /Encrypt 5 0 R /ID [");
  hex(&pdf, id, 16); hex(&pdf, id, 16);
  snprintf(line, sizeof line, "] >>\nstartxref\n%u\n%%%%EOF\n", (unsigned)xref); text(&pdf, line);

  uint8_t *copy = alloo_alloc(pdf.length);
  memcpy(copy, pdf.data, pdf.length);
  *length = pdf.length;
  free(pdf.data);
  return copy;
}

static const uint8_t *pixel(int x, int y) {
  return alloo_pdfrender_pixels() + ((size_t)y * (size_t)alloo_pdfrender_width() + (size_t)x) * 4;
}

static int near(const uint8_t *p, const uint8_t rgb[3], int tolerance) {
  for (int i = 0; i < 3; i++) if (abs((int)p[i] - (int)rgb[i]) > tolerance) return 0;
  return p[3] == 255;
}

static const uint8_t white[3] = { 255, 255, 255 }, green[3] = { 0, 153, 51 };

static void test_render(void) {
  size_t length;
  uint8_t *pdf = make_pdf(&length);
  CHECK(alloo_pdfrender_open(pdf, (uint32_t)length, NULL) == 2);
  CHECK(alloo_pdfrender_page_count() == 2);

  float size[2] = { 0, 0 };
  CHECK(alloo_pdfrender_page_size(0, size) == ALLOO_PDFRENDER_OK);
  CHECK(size[0] > 595.2f && size[0] < 595.4f && size[1] > 841.8f && size[1] < 842.0f);

  /* A4 at 150 DPI. */
  const int width = (int)(size[0] / 72 * 150 + 0.5f), height = (int)(size[1] / 72 * 150 + 0.5f);
  CHECK(width == 1240 && height == 1754);
  const clock_t start = clock();
  CHECK(alloo_pdfrender_render(0, width, height, 0) == ALLOO_PDFRENDER_OK);
  const double ms = (double)(clock() - start) * 1000.0 / CLOCKS_PER_SEC;
  printf("pdfrender: A4 page at 150 DPI (%dx%d) in %.1f ms\n", width, height, ms);
  CHECK(alloo_pdfrender_width() == width && alloo_pdfrender_height() == height);
  CHECK(near(pixel(300, 877), red, 8));
  CHECK(near(pixel(5, 5), red, 8));
  CHECK(near(pixel(930, 877), white, 0));
  CHECK(near(pixel(1235, 1750), white, 0));

  /* A quarter turn clockwise: the left half becomes the top half. */
  CHECK(alloo_pdfrender_render(0, height / 4, width / 4, 1) == ALLOO_PDFRENDER_OK);
  CHECK(near(pixel(height / 8, width / 16), red, 8));
  CHECK(near(pixel(height / 8, width * 3 / 16), white, 0));

  CHECK(alloo_pdfrender_render(1, 100, 141, 0) == ALLOO_PDFRENDER_OK);
  CHECK(near(pixel(50, 70), blue, 8));

  /* Limits and bad arguments never draw. */
  CHECK(alloo_pdfrender_render(0, 40000, 10, 0) == ALLOO_PDFRENDER_TOO_LARGE);
  CHECK(alloo_pdfrender_render(0, 9000, 9000, 0) == ALLOO_PDFRENDER_TOO_LARGE);
  CHECK(alloo_pdfrender_pixels() == NULL);
  CHECK(alloo_pdfrender_render(2, 10, 10, 0) == ALLOO_PDFRENDER_BAD_ARGUMENT);
  CHECK(alloo_pdfrender_render(-1, 10, 10, 0) == ALLOO_PDFRENDER_BAD_ARGUMENT);
  CHECK(alloo_pdfrender_render(0, 0, 10, 0) == ALLOO_PDFRENDER_BAD_ARGUMENT);
  CHECK(alloo_pdfrender_render(0, 10, 10, 4) == ALLOO_PDFRENDER_BAD_ARGUMENT);
  CHECK(alloo_pdfrender_page_size(5, size) == ALLOO_PDFRENDER_BAD_ARGUMENT);
  alloo_pdfrender_close();
  CHECK(alloo_pdfrender_page_count() == ALLOO_PDFRENDER_BAD_ARGUMENT);
  CHECK(alloo_pdfrender_render(0, 10, 10, 0) == ALLOO_PDFRENDER_BAD_ARGUMENT);

  /* Every cut-short copy either opens (PDFium rebuilds the index) or is reported damaged. */
  for (size_t cut = 1; cut < length; cut += length / 97 + 1) {
    const int32_t pages = alloo_pdfrender_open(pdf, (uint32_t)cut, NULL);
    CHECK(pages >= 0 || pages == ALLOO_PDFRENDER_DAMAGED);
    for (int32_t page = 0; page < pages; page++) (void)alloo_pdfrender_render(page, 50, 70, 0);
  }
  alloo_pdfrender_close();
  alloo_free(pdf);
}

static void test_damaged(void) {
  uint8_t *junk = alloo_alloc(4096);
  srand(7);
  for (int i = 0; i < 4096; i++) junk[i] = (uint8_t)rand();
  CHECK(alloo_pdfrender_open(junk, 4096, NULL) == ALLOO_PDFRENDER_DAMAGED);
  CHECK(alloo_pdfrender_open(junk, 0, NULL) == ALLOO_PDFRENDER_DAMAGED);
  CHECK(alloo_pdfrender_open(NULL, 10, NULL) == ALLOO_PDFRENDER_DAMAGED);
  memcpy(junk, "%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 9 0 R >> endobj\ntrailer << /Root 1 0 R >>\n", 84);
  const int32_t pages = alloo_pdfrender_open(junk, 4096, NULL);
  CHECK(pages == 0 || pages == ALLOO_PDFRENDER_DAMAGED);
  alloo_pdfrender_close();
  alloo_free(junk);
}

static void test_password(void) {
  size_t length;
  uint8_t *pdf = make_locked_pdf("1234 abcd", &length);
  CHECK(alloo_pdfrender_open(pdf, (uint32_t)length, NULL) == ALLOO_PDFRENDER_PASSWORD_NEEDED);
  CHECK(alloo_pdfrender_open(pdf, (uint32_t)length, "") == ALLOO_PDFRENDER_PASSWORD_NEEDED);
  CHECK(alloo_pdfrender_open(pdf, (uint32_t)length, "wrong") == ALLOO_PDFRENDER_WRONG_PASSWORD);
  CHECK(alloo_pdfrender_page_count() == ALLOO_PDFRENDER_BAD_ARGUMENT);
  CHECK(alloo_pdfrender_open(pdf, (uint32_t)length, "1234 abcd") == 1);
  CHECK(alloo_pdfrender_render(0, 100, 100, 0) == ALLOO_PDFRENDER_OK);
  CHECK(near(pixel(50, 50), green, 2));
  alloo_pdfrender_close();
  /* The owner password opens it too. */
  CHECK(alloo_pdfrender_open(pdf, (uint32_t)length, "owner-secret") == 1);
  alloo_pdfrender_close();
  alloo_free(pdf);

  /* Locked with an empty user password (limits only): opens without asking. */
  pdf = make_locked_pdf("", &length);
  CHECK(alloo_pdfrender_open(pdf, (uint32_t)length, NULL) == 1);
  CHECK(alloo_pdfrender_render(0, 20, 20, 0) == ALLOO_PDFRENDER_OK);
  CHECK(near(pixel(10, 10), green, 2));
  alloo_pdfrender_close();
  alloo_free(pdf);
}


/* A PDF from numbered objects (1 is the catalog), with its cross-reference table. */
static uint8_t *objects_pdf(const char *const *objects, int count, size_t *length) {
  struct bytes pdf = { 0 };
  size_t offsets[16];
  char line[64];
  text(&pdf, "%PDF-1.4\n");
  for (int i = 0; i < count && i < 16; i++) {
    offsets[i] = pdf.length;
    snprintf(line, sizeof line, "%d 0 obj\n", i + 1);
    text(&pdf, line); text(&pdf, objects[i]); text(&pdf, "\nendobj\n");
  }
  const size_t xref = pdf.length;
  snprintf(line, sizeof line, "xref\n0 %d\n0000000000 65535 f \n", count + 1); text(&pdf, line);
  for (int i = 0; i < count; i++) { snprintf(line, sizeof line, "%010u 00000 n \n", (unsigned)offsets[i]); text(&pdf, line); }
  snprintf(line, sizeof line, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%u\n%%%%EOF\n", count + 1, (unsigned)xref);
  text(&pdf, line);
  uint8_t *copy = alloo_alloc(pdf.length);
  memcpy(copy, pdf.data, pdf.length);
  *length = pdf.length;
  free(pdf.data);
  return copy;
}

static char *stream_object(const char *dictionary, const char *content) {
  static char buffers[4][1024];
  static int next = 0;
  char *out = buffers[next++ % 4];
  snprintf(out, 1024, "<< %s /Length %u >>\nstream\n%s\nendstream", dictionary, (unsigned)strlen(content), content);
  return out;
}

/* Page 1: three English lines (the third after a paragraph gap), a word split with a hyphen
   over two lines, then Hindi drawn with a font whose ToUnicode map gives Devanagari letters,
   including one code that stands for three letters (KA, VIRAMA, SSA). Page 2 is only a blue square,
   like a scan. */
static uint8_t *text_pdf(size_t *length) {
  const char *cmap =
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /AllooTest def /CMapType 2 def\n"
    "1 begincodespacerange <00> <FF> endcodespacerange\n"
    "5 beginbfchar <41> <092D> <42> <093E> <43> <0930> <44> <0924> <45> <0915094D0937> endbfchar\n"
    "endcmap CMapName currentdict /CMap defineresource pop end end";
  const char *content =
    "BT /F1 12 Tf 72 700 Td (Hello world) Tj 0 -14 Td (second line) Tj 0 -40 Td (New para) Tj\n"
    "0 -14 Td (infor-) Tj 0 -14 Td (mation) Tj ET\n"
    "BT /F2 12 Tf 72 560 Td <4142434445> Tj ET";
  char page_content[1024], scan_content[1024], unicode_map[1024];
  snprintf(page_content, sizeof page_content, "%s", stream_object("", content));
  snprintf(scan_content, sizeof scan_content, "%s", stream_object("", "0 0 1 rg 10 10 100 100 re f"));
  snprintf(unicode_map, sizeof unicode_map, "%s", stream_object("", cmap));
  const char *objects[] = {
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 7 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 8 0 R >>",
    page_content,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 9 0 R >>",
    unicode_map,
    scan_content,
  };
  return objects_pdf(objects, 9, length);
}

static int text_is(const char *ascii_then, const uint16_t *more, size_t more_length) {
  const uint16_t *units = alloo_pdfrender_text_units();
  const size_t ascii = strlen(ascii_then);
  for (size_t i = 0; i < ascii; i++) if (units[i] != (uint8_t)ascii_then[i]) return 0;
  for (size_t i = 0; i < more_length; i++) if (units[ascii + i] != more[i]) return 0;
  return 1;
}

static void test_text(void) {
  size_t length;
  uint8_t *pdf = text_pdf(&length);
  CHECK(alloo_pdfrender_text(0) == ALLOO_PDFRENDER_BAD_ARGUMENT);
  CHECK(alloo_pdfrender_open(pdf, (uint32_t)length, NULL) == 2);
  const char *english = "Hello world\nsecond line\nNew para\ninfor-\nmation\n";
  static const uint16_t hindi[] = { 0x092D, 0x093E, 0x0930, 0x0924, 0x0915, 0x094D, 0x0937 };
  const int32_t units = alloo_pdfrender_text(0);
  CHECK(units == (int32_t)(strlen(english) + 7));
  if (units == (int32_t)(strlen(english) + 7)) CHECK(text_is(english, hindi, 7));
  else {
    const uint16_t *got = alloo_pdfrender_text_units();
    fprintf(stderr, "text was:");
    for (int32_t i = 0; got && i < units; i++) fprintf(stderr, " %04X", got[i]);
    fprintf(stderr, "\n");
  }
  CHECK(alloo_pdfrender_text_lines() == 6);
  const float *boxes = alloo_pdfrender_text_boxes();
  CHECK(boxes != NULL);
  if (boxes && alloo_pdfrender_text_lines() == 6) {
    /* Each line's box sits below the one before; the paragraph gap is wider than a line step. */
    for (int line = 0; line < 6; line++) {
      CHECK(boxes[line * 4] >= 71 && boxes[line * 4] < 80);
      CHECK(boxes[line * 4 + 1] > boxes[line * 4 + 3]);
      if (line) CHECK(boxes[line * 4 + 1] < boxes[(line - 1) * 4 + 3] + 2);
    }
    const float step = boxes[1] - boxes[4 + 1], gap = boxes[4 + 1] - boxes[8 + 1];
    CHECK(step > 12 && step < 16);
    CHECK(gap > 37 && gap < 43);
  }
  /* A page with only a picture has no text. */
  CHECK(alloo_pdfrender_text(1) == 0);
  CHECK(alloo_pdfrender_text_lines() == 1);
  CHECK(alloo_pdfrender_text(2) == ALLOO_PDFRENDER_BAD_ARGUMENT);
  CHECK(alloo_pdfrender_text_units() == NULL);
  CHECK(alloo_pdfrender_text(-1) == ALLOO_PDFRENDER_BAD_ARGUMENT);
  CHECK(alloo_pdfrender_text(0) > 0);
  alloo_pdfrender_text_release();
  CHECK(alloo_pdfrender_text_units() == NULL && alloo_pdfrender_text_lines() == 0);
  CHECK(alloo_pdfrender_text(0) > 0);
  alloo_pdfrender_close();
  CHECK(alloo_pdfrender_text_units() == NULL);
  CHECK(alloo_pdfrender_text(0) == ALLOO_PDFRENDER_BAD_ARGUMENT);

  /* Every cut-short copy reads without trouble or is reported damaged. */
  for (size_t cut = 1; cut < length; cut += length / 61 + 1) {
    const int32_t pages = alloo_pdfrender_open(pdf, (uint32_t)cut, NULL);
    CHECK(pages >= 0 || pages == ALLOO_PDFRENDER_DAMAGED);
    for (int32_t page = 0; page < pages; page++) {
      const int32_t read = alloo_pdfrender_text(page);
      CHECK(read >= 0 || read == ALLOO_PDFRENDER_DAMAGED);
    }
  }
  alloo_pdfrender_close();
  alloo_free(pdf);

  /* Text from a locked PDF needs its password; the locked test page has no words. */
  pdf = make_locked_pdf("1234 abcd", &length);
  CHECK(alloo_pdfrender_open(pdf, (uint32_t)length, "1234 abcd") == 1);
  CHECK(alloo_pdfrender_text(0) == 0);
  alloo_pdfrender_close();
  alloo_free(pdf);
}

/* Words of the text page: each with a box from the top left corner, a size, a line and no bold. */
static void test_words(void) {
  size_t length;
  uint8_t *pdf = text_pdf(&length);
  CHECK(alloo_pdfrender_words(0) == ALLOO_PDFRENDER_BAD_ARGUMENT);
  CHECK(alloo_pdfrender_open(pdf, (uint32_t)length, NULL) == 2);
  const char *english = "Hello\nworld\nsecond\nline\nNew\npara\ninfor-\nmation\n";
  static const uint16_t hindi[] = { 0x092D, 0x093E, 0x0930, 0x0924, 0x0915, 0x094D, 0x0937, 0x000A };
  const int32_t units = alloo_pdfrender_words(0);
  CHECK(units == (int32_t)(strlen(english) + 8));
  if (units == (int32_t)(strlen(english) + 8)) CHECK(text_is(english, hindi, 8));
  CHECK(alloo_pdfrender_text_lines() == 9);
  const float *boxes = alloo_pdfrender_text_boxes();
  static const float lines[] = { 0, 0, 1, 1, 2, 2, 3, 4, 5 };
  if (boxes && alloo_pdfrender_text_lines() == 9) {
    for (int word = 0; word < 9; word++) {
      const float *box = boxes + word * ALLOO_PDFRENDER_WORD_FLOATS;
      CHECK(box[0] >= 71 && box[2] > box[0] && box[2] < 300);
      CHECK(box[3] > box[1]);
      CHECK(box[4] > 9 && box[4] < 16);
      CHECK(box[5] == lines[word]);
      CHECK(box[6] == 0);
    }
    /* "Hello" sits about 92 points from the top (792 - 700) and "world" to its right. */
    CHECK(boxes[3] > 88 && boxes[3] < 96 && boxes[1] > 78 && boxes[1] < 92);
    CHECK(boxes[ALLOO_PDFRENDER_WORD_FLOATS] > boxes[2]);
  }
  CHECK(alloo_pdfrender_words(1) == 0);
  CHECK(alloo_pdfrender_text_lines() == 0);
  CHECK(alloo_pdfrender_words(2) == ALLOO_PDFRENDER_BAD_ARGUMENT);
  CHECK(alloo_pdfrender_text_units() == NULL);
  CHECK(alloo_pdfrender_pictures(0) == 0);
  alloo_pdfrender_close();
  alloo_free(pdf);

  /* Table cells drawn apart with no space are separate words; a bold font is marked; a picture
     drawn on the page and one inside a form group are listed with their boxes. */
  const char *content =
    "BT /F1 12 Tf 72 700 Td (Name) Tj 150 0 Td (12,345.50) Tj ET\n"
    "BT /F2 20 Tf 72 740 Td (Title) Tj ET\n"
    "q 100 0 0 50 72 600 cm /Im1 Do Q\n"
    "q 1 0 0 1 300 300 cm /Fm1 Do Q";
  char page_content[512], image[512], form[512];
  snprintf(page_content, sizeof page_content, "%s", stream_object("", content));
  snprintf(image, sizeof image, "%s", stream_object(
    "/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode",
    "FF000000FF000000FFFFFFFF>"));
  snprintf(form, sizeof form, "%s", stream_object(
    "/Type /XObject /Subtype /Form /BBox [0 0 100 100] /Matrix [1 0 0 1 10 10] /Resources << /XObject << /Im1 6 0 R >> >>",
    "q 20 0 0 20 0 0 cm /Im1 Do Q"));
  const char *objects[] = {
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> /XObject << /Im1 6 0 R /Fm1 7 0 R >> >> /Contents 8 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    image,
    form,
    page_content,
  };
  pdf = objects_pdf(objects, 8, &length);
  CHECK(alloo_pdfrender_open(pdf, (uint32_t)length, NULL) == 1);
  CHECK(alloo_pdfrender_words(0) > 0);
  const int32_t count = alloo_pdfrender_text_lines();
  const uint16_t *got = alloo_pdfrender_text_units();
  int title = -1, name = -1, amount = -1;
  int start = 0;
  for (int word = 0, at = 0; word < count && got; at++) {
    if (got[at] != '\n') continue;
    const int size = at - start;
    if (size == 5 && got[start] == 'T') title = word;
    if (size == 4 && got[start] == 'N') name = word;
    if (size == 9 && got[start] == '1') amount = word;
    word++;
    start = at + 1;
  }
  CHECK(title >= 0 && name >= 0 && amount >= 0);
  boxes = alloo_pdfrender_text_boxes();
  if (title >= 0 && name >= 0 && amount >= 0) {
    const float *t = boxes + title * ALLOO_PDFRENDER_WORD_FLOATS;
    const float *n = boxes + name * ALLOO_PDFRENDER_WORD_FLOATS;
    const float *a = boxes + amount * ALLOO_PDFRENDER_WORD_FLOATS;
    CHECK(t[6] == 1 && n[6] == 0 && a[6] == 0);
    CHECK(t[4] > n[4] * 1.4f);
    CHECK(a[0] > 215 && a[0] < 230);
    CHECK(n[5] == a[5]);
  }
  CHECK(alloo_pdfrender_pictures(0) == 2);
  const float *pictures = alloo_pdfrender_picture_boxes();
  if (pictures && alloo_pdfrender_pictures(0) == 2) {
    pictures = alloo_pdfrender_picture_boxes();
    CHECK(pictures[0] > 71 && pictures[0] < 73 && pictures[2] > 171 && pictures[2] < 173);
    CHECK(pictures[1] > 141 && pictures[1] < 143 && pictures[3] > 191 && pictures[3] < 193);
    CHECK(pictures[4] > 309 && pictures[4] < 311 && pictures[6] > 329 && pictures[6] < 331);
    CHECK(pictures[5] > 461 && pictures[5] < 463 && pictures[7] > 481 && pictures[7] < 483);
  }
  alloo_pdfrender_pictures_release();
  CHECK(alloo_pdfrender_picture_boxes() == NULL);
  CHECK(alloo_pdfrender_pictures(1) == ALLOO_PDFRENDER_BAD_ARGUMENT);
  CHECK(alloo_pdfrender_pictures(0) == 2);
  alloo_pdfrender_close();
  CHECK(alloo_pdfrender_picture_boxes() == NULL);
  CHECK(alloo_pdfrender_pictures(0) == ALLOO_PDFRENDER_BAD_ARGUMENT);

  /* Every cut-short copy reads without trouble or is reported damaged. */
  for (size_t cut = 1; cut < length; cut += length / 61 + 1) {
    const int32_t pages = alloo_pdfrender_open(pdf, (uint32_t)cut, NULL);
    CHECK(pages >= 0 || pages == ALLOO_PDFRENDER_DAMAGED);
    for (int32_t page = 0; page < pages; page++) {
      const int32_t read = alloo_pdfrender_words(page);
      CHECK(read >= 0 || read == ALLOO_PDFRENDER_DAMAGED);
      const int32_t found = alloo_pdfrender_pictures(page);
      CHECK(found >= 0 || found == ALLOO_PDFRENDER_DAMAGED);
    }
  }
  alloo_pdfrender_close();
  alloo_free(pdf);
}

int main(void) {
  test_render();
  test_damaged();
  test_password();
  test_text();
  test_words();
  if (failures) {
    fprintf(stderr, "%d pdfrender check(s) failed\n", failures);
    return 1;
  }
  printf("pdfrender: all checks passed\n");
  return 0;
}
