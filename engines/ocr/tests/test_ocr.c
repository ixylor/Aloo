/* Native tests for the text reader. Built + run by `pnpm test:native`.
   Test pictures are drawn by the page drawer (engines/pdfrender) from a PDF with Helvetica text
   made here. ALLOO_ENG_MODEL and ALLOO_HIN_MODEL are the language files' paths (set by
   scripts/build-native.mjs). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <time.h>
#include "../src/alloo_ocr.h"
#include "../../pdfrender/src/alloo_pdfrender.h"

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

static uint8_t *read_file(const char *path, uint32_t *length) {
  FILE *file = fopen(path, "rb");
  if (!file) { fprintf(stderr, "cannot open %s\n", path); exit(1); }
  struct bytes b = { 0 };
  uint8_t chunk[65536];
  size_t got;
  while ((got = fread(chunk, 1, sizeof chunk, file)) > 0) append(&b, chunk, got);
  fclose(file);
  *length = (uint32_t)b.length;
  return b.data;
}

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
  *length = pdf.length;
  return pdf.data;
}

/* An A4 page of English text in Helvetica: a heading, two paragraphs and numbers. */
static const char *page_text =
  "BT /F1 20 Tf 72 760 Td (Invoice for March) Tj ET\n"
  "BT /F1 12 Tf 72 720 Td 16 TL (The quick brown fox jumps over the lazy dog.) Tj\n"
  "(Please pay the amount below within thirty days.) ' ET\n"
  "BT /F1 12 Tf 72 660 Td 16 TL (Order number 482915 was sent on Monday.) Tj\n"
  "(Total due: 1250 rupees) ' ET\n";

static uint8_t *text_pdf(size_t *length) {
  char content[2048];
  snprintf(content, sizeof content, "<< /Length %u >>\nstream\n%s\nendstream", (unsigned)strlen(page_text), page_text);
  const char *objects[] = {
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    content,
  };
  return objects_pdf(objects, 5, length);
}

struct picture { uint8_t *gray, *rgba; int32_t width, height; };

/* Draws the page at `dpi` and keeps both RGBA and gray copies. */
static struct picture draw_page(int dpi) {
  struct picture p = { 0 };
  size_t length = 0;
  uint8_t *pdf = text_pdf(&length);
  uint8_t *copy = alloo_alloc(length);
  memcpy(copy, pdf, length);
  free(pdf);
  CHECK(alloo_pdfrender_open(copy, (uint32_t)length, NULL) == 1);
  const int32_t width = 595 * dpi / 72, height = 842 * dpi / 72;
  CHECK(alloo_pdfrender_render(0, width, height, 0) == ALLOO_PDFRENDER_OK);
  const uint8_t *pixels = alloo_pdfrender_pixels();
  if (!pixels) { fprintf(stderr, "page not drawn\n"); exit(1); }
  p.width = alloo_pdfrender_width();
  p.height = alloo_pdfrender_height();
  const size_t count = (size_t)p.width * (size_t)p.height;
  p.rgba = malloc(count * 4);
  p.gray = malloc(count);
  if (!p.rgba || !p.gray) { fprintf(stderr, "out of memory\n"); exit(1); }
  memcpy(p.rgba, pixels, count * 4);
  for (size_t i = 0; i < count; i++) {
    const uint8_t *px = pixels + i * 4;
    p.gray[i] = (uint8_t)((px[0] * 299 + px[1] * 587 + px[2] * 114 + 500) / 1000);
  }
  alloo_pdfrender_close();
  alloo_free(copy);
  return p;
}

static uint8_t *eng, *hin;
static uint32_t eng_length, hin_length;

static int32_t init(const char *languages) {
  const char *names[] = { "eng", "hin" };
  const uint8_t *data[] = { eng, hin };
  const uint32_t lengths[] = { eng_length, hin_length };
  return alloo_ocr_init(languages, names, data, lengths, 2);
}

static int has_word(const char *word) {
  const int32_t count = alloo_ocr_result_size();
  const int32_t *words = alloo_ocr_result();
  const char *letters = alloo_ocr_words_text();
  const size_t length = strlen(word);
  for (int32_t i = 0; i < count; i++) {
    const int32_t *w = words + i * ALLOO_OCR_WORD_FIELDS;
    if ((size_t)w[7] >= length && memcmp(letters + w[6], word, length) == 0) return 1;
  }
  return 0;
}

static void test_arguments(void) {
  const char *names[] = { "eng" };
  const uint8_t *data[] = { eng };
  const uint32_t lengths[] = { eng_length };
  const uint8_t junk[64] = { 1, 2, 3 };
  const uint8_t *junk_data[] = { junk };
  const uint32_t junk_lengths[] = { sizeof junk };
  uint8_t pixel[16] = { 0 };

  CHECK(alloo_ocr_recognize(pixel, 4, 4, 1, 4, 300, 3) == ALLOO_OCR_NOT_READY);
  CHECK(alloo_ocr_result() == NULL && alloo_ocr_result_size() == 0);
  CHECK(alloo_ocr_text(0) == ALLOO_OCR_NOT_READY);
  CHECK(alloo_ocr_init(NULL, names, data, lengths, 1) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_init("eng", NULL, data, lengths, 1) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_init("eng", names, data, lengths, 0) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_init("eng", names, data, lengths, 9) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_init("", names, data, lengths, 1) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_init("eng+", names, data, lengths, 1) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_init("../eng", names, data, lengths, 1) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_init("eng+hin", names, data, lengths, 1) == ALLOO_OCR_BAD_MODEL);
  CHECK(alloo_ocr_init("eng", names, junk_data, junk_lengths, 1) == ALLOO_OCR_BAD_MODEL);
  CHECK(strlen(alloo_ocr_message()) > 0);
  /* A cut-off language file. */
  const uint32_t cut_lengths[] = { eng_length / 3 };
  const int32_t cut = alloo_ocr_init("eng", names, data, cut_lengths, 1);
  CHECK(cut == ALLOO_OCR_BAD_MODEL || cut == ALLOO_OCR_FAILED);
  CHECK(alloo_ocr_recognize(pixel, 4, 4, 1, 4, 300, 3) == ALLOO_OCR_NOT_READY);

  CHECK(alloo_ocr_init("eng", names, data, lengths, 1) == ALLOO_OCR_OK);
  CHECK(alloo_ocr_recognize(NULL, 4, 4, 1, 4, 300, 3) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_recognize(pixel, 0, 4, 1, 4, 300, 3) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_recognize(pixel, 4, -1, 1, 4, 300, 3) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_recognize(pixel, 4, 4, 3, 12, 300, 3) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_recognize(pixel, 4, 4, 1, 3, 300, 3) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_recognize(pixel, 4, 4, 1, 4, 50, 3) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_recognize(pixel, 4, 4, 1, 4, 300, 5) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_recognize(pixel, 40000, 1, 1, 40000, 300, 3) == ALLOO_OCR_TOO_LARGE);
  CHECK(alloo_ocr_recognize(pixel, 9000, 9000, 1, 9000, 300, 3) == ALLOO_OCR_TOO_LARGE);
  CHECK(alloo_ocr_text(2) == ALLOO_OCR_NOT_READY);
  /* A tiny blank picture has no words. */
  memset(pixel, 255, sizeof pixel);
  CHECK(alloo_ocr_recognize(pixel, 4, 4, 1, 4, 0, 3) == 0);
  CHECK(alloo_ocr_text(2) == ALLOO_OCR_BAD_ARGUMENT);
  CHECK(alloo_ocr_text(0) >= 0);
  alloo_ocr_close();
}

static void test_english(void) {
  struct picture page = draw_page(300);
  CHECK(init("eng") == ALLOO_OCR_OK);
  const clock_t start = clock();
  const int32_t count = alloo_ocr_recognize(page.gray, page.width, page.height, 1, page.width, 300, 3);
  const double seconds = (double)(clock() - start) / CLOCKS_PER_SEC;
  printf("ocr: A4 page at 300 dpi (%dx%d) read in %.2f s natively, %d words\n", page.width, page.height, seconds, count);
  CHECK(count >= 30);
  const char *words[] = { "Invoice", "March", "quick", "brown", "lazy", "thirty", "482915", "Monday", "1250", "rupees" };
  for (size_t i = 0; i < sizeof words / sizeof *words; i++) {
    if (!has_word(words[i])) fprintf(stderr, "missing word: %s\n", words[i]);
    CHECK(has_word(words[i]));
  }
  /* Boxes are inside the picture, in reading order, with lines counted from 0. */
  const int32_t *w = alloo_ocr_result();
  int32_t last_line = 0, paragraphs = 0;
  for (int32_t i = 0; w && i < count; i++) {
    const int32_t *f = w + i * ALLOO_OCR_WORD_FIELDS;
    CHECK(f[0] >= 0 && f[1] >= 0 && f[2] <= page.width && f[3] <= page.height && f[0] < f[2] && f[1] < f[3]);
    CHECK(f[4] >= 0 && f[4] <= 100);
    CHECK(f[5] >= last_line && f[5] <= last_line + 1);
    last_line = f[5];
    CHECK(f[6] >= 0 && f[7] > 0 && f[6] + f[7] <= alloo_ocr_words_text_size());
    paragraphs += f[12];
  }
  CHECK(w && w[5] == 0 && w[12] == 1);
  CHECK(last_line == 4);
  CHECK(paragraphs >= 2);
  /* "Invoice" is the first word: 20 pt text at 300 dpi is about 60 pixels tall, from x = 300. */
  CHECK(w && w[0] > 280 && w[0] < 320 && w[3] - w[1] > 30 && w[3] - w[1] < 90);
  CHECK(w && w[4] > 80);
  const int32_t length = alloo_ocr_text(0);
  CHECK(length > 100);
  CHECK(strstr(alloo_ocr_text_data(), "The quick brown fox jumps over the lazy dog.") != NULL);
  CHECK(strstr(alloo_ocr_text_data(), "\n\n") != NULL);
  CHECK(alloo_ocr_text(1) > length);
  CHECK(strstr(alloo_ocr_text_data(), "ocrx_word") != NULL);
  alloo_ocr_release();
  CHECK(alloo_ocr_result() == NULL);

  /* RGBA pixels read the same, and the reader can be used again. */
  CHECK(alloo_ocr_recognize(page.rgba, page.width, page.height, 4, page.width * 4, 300, 6) >= 30);
  CHECK(has_word("quick") && has_word("482915"));
  alloo_ocr_close();
  CHECK(alloo_ocr_recognize(page.gray, page.width, page.height, 1, page.width, 300, 3) == ALLOO_OCR_NOT_READY);
  free(page.gray);
  free(page.rgba);
}

static void test_hindi(void) {
  /* The Hindi file loads alone and with English; English text still reads with both. */
  CHECK(init("hin") == ALLOO_OCR_OK);
  struct picture page = draw_page(150);
  CHECK(alloo_ocr_recognize(page.gray, page.width, page.height, 1, page.width, 150, 3) >= 0);
  CHECK(init("eng+hin") == ALLOO_OCR_OK);
  CHECK(alloo_ocr_recognize(page.gray, page.width, page.height, 1, page.width, 150, 3) >= 20);
  CHECK(has_word("quick") && has_word("Monday"));
  alloo_ocr_close();
  free(page.gray);
  free(page.rgba);
}

int main(void) {
  eng = read_file(ALLOO_ENG_MODEL, &eng_length);
  hin = read_file(ALLOO_HIN_MODEL, &hin_length);
  test_arguments();
  test_english();
  test_hindi();
  free(eng);
  free(hin);
  if (failures) {
    fprintf(stderr, "%d ocr check(s) failed\n", failures);
    return 1;
  }
  printf("ocr: all checks passed\n");
  return 0;
}
