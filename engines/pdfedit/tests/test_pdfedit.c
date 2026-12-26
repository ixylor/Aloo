/* Native tests for the page editor. Built + run by `pnpm test:native`. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "../src/alloo_pdfedit.h"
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

static void add(struct bytes *b, int written) {
  CHECK(written > 0);
  if (written > 0) append(b, alloo_pdf_output(), (size_t)written);
}

/* A small baseline JPEG: the PDF writer reads its header and copies the rest unchanged. */
static size_t make_jpeg(uint8_t *out, unsigned width, unsigned height) {
  size_t at = 0;
  const uint8_t start[] = { 0xFF, 0xD8, 0xFF, 0xDB, 0, 67, 0 };
  memcpy(out, start, sizeof start); at += sizeof start;
  memset(out + at, 1, 64); at += 64;
  const uint8_t frame[] = { 0xFF, 0xC0, 0, 11, 8, (uint8_t)(height >> 8), (uint8_t)height,
    (uint8_t)(width >> 8), (uint8_t)width, 1, 1, 0x11, 0 };
  memcpy(out + at, frame, sizeof frame); at += sizeof frame;
  const uint8_t huffman[] = { 0xFF, 0xC4, 0, 19, 0 };
  memcpy(out + at, huffman, sizeof huffman); at += sizeof huffman;
  memset(out + at, 0, 16); at += 16;
  const uint8_t scan[] = { 0xFF, 0xDA, 0, 8, 1, 1, 0, 0, 63, 0 };
  memcpy(out + at, scan, sizeof scan); at += sizeof scan;
  for (int i = 0; i < 32; i++) out[at++] = (uint8_t)(i * 7 + 1);
  out[at++] = 0xFF; out[at++] = 0xD9;
  return at;
}

/* A PDF with `pages` pages from Alloo's own writer, in memory from alloo_alloc. */
static uint8_t *make_pdf(int pages, size_t *length) {
  uint8_t jpeg[256];
  struct bytes pdf = { 0 };
  add(&pdf, alloo_pdf_begin());
  for (int i = 0; i < pages; i++) {
    const size_t size = make_jpeg(jpeg, 40 + (unsigned)i, 30);
    struct alloo_pdf_jpeg info;
    CHECK(alloo_pdf_jpeg_info(jpeg, size, &info) == ALLOO_PDF_OK);
    add(&pdf, alloo_pdf_page_start(&info, (uint32_t)size, 59528, 84189, 1000, 2000, 50000, 37500));
    append(&pdf, jpeg, size);
    add(&pdf, alloo_pdf_page_end());
  }
  add(&pdf, alloo_pdf_finish());
  uint8_t *copy = alloo_alloc(pdf.length);
  memcpy(copy, pdf.data, pdf.length);
  *length = pdf.length;
  free(pdf.data);
  return copy;
}

static uint8_t *copy_of(const uint8_t *data, size_t length) {
  uint8_t *copy = alloo_alloc(length);
  memcpy(copy, data, length);
  return copy;
}

static uint8_t *copy_text(const char *text, size_t *length) {
  *length = strlen(text);
  return copy_of((const uint8_t *)text, *length);
}

static int contains(const uint8_t *data, size_t length, const char *text) {
  const size_t n = strlen(text);
  for (size_t i = 0; i + n <= length; i++) {
    if (memcmp(data + i, text, n) == 0) return 1;
  }
  return 0;
}

/* Opens the last written file and returns its page count (or a negative status). */
static int written_pages(void) {
  const size_t length = alloo_pdfedit_output_size();
  CHECK(length > 0);
  if (!length) return -100;
  CHECK(memcmp(alloo_pdfedit_output(), "%PDF-", 5) == 0);
  CHECK(contains(alloo_pdfedit_output(), length, "%%EOF"));
  const int document = alloo_pdfedit_open(copy_of(alloo_pdfedit_output(), length), length);
  if (document <= 0) return document;
  const int pages = alloo_pdfedit_pages(document);
  alloo_pdfedit_close(document);
  return pages;
}

static void test_merge_select_rotate(void) {
  size_t length_a, length_b;
  uint8_t *a = make_pdf(2, &length_a);
  uint8_t *b = make_pdf(3, &length_b);
  const int first = alloo_pdfedit_open(a, length_a);
  const int second = alloo_pdfedit_open(b, length_b);
  CHECK(first > 0 && second > 0 && first != second);
  CHECK(alloo_pdfedit_pages(first) == 2);
  CHECK(alloo_pdfedit_pages(second) == 3);

  /* Merge: every page of both. */
  const int32_t merge_docs[] = { first, first, second, second, second };
  const uint32_t merge_pages[] = { 0, 1, 0, 1, 2 };
  CHECK(alloo_pdfedit_write(merge_docs, merge_pages, NULL, 5) == ALLOO_PDFEDIT_OK);
  CHECK(strcmp(alloo_pdfedit_message(), "") == 0);
  CHECK(written_pages() == 5);

  /* Second document first, so the other document's pages are the ones copied in. */
  const int32_t reverse_docs[] = { second, first };
  const uint32_t reverse_pages[] = { 2, 0 };
  CHECK(alloo_pdfedit_write(reverse_docs, reverse_pages, NULL, 2) == ALLOO_PDFEDIT_OK);
  CHECK(written_pages() == 2);

  /* Keep some pages, in a new order, with one repeated. */
  const int32_t keep_docs[] = { second, second, second };
  const uint32_t keep_pages[] = { 2, 0, 2 };
  CHECK(alloo_pdfedit_write(keep_docs, keep_pages, NULL, 3) == ALLOO_PDFEDIT_OK);
  CHECK(written_pages() == 3);

  /* One page on its own (a split) leaves the other pages' images out of the file. */
  const uint32_t one_page[] = { 1 };
  CHECK(alloo_pdfedit_write(&second, one_page, NULL, 1) == ALLOO_PDFEDIT_OK);
  CHECK(written_pages() == 1);
  CHECK(alloo_pdfedit_output_size() < length_b);

  /* Turn pages. */
  const int32_t turn_docs[] = { first, first };
  const uint32_t turn_pages[] = { 0, 1 };
  const int32_t turns[] = { 90, 0 };
  CHECK(alloo_pdfedit_write(turn_docs, turn_pages, turns, 2) == ALLOO_PDFEDIT_OK);
  CHECK(written_pages() == 2);
  CHECK(contains(alloo_pdfedit_output(), alloo_pdfedit_output_size(), "/Rotate 90"));
  /* Turning a copied page from the other document. */
  const int32_t mixed_docs[] = { first, second };
  const uint32_t mixed_pages[] = { 0, 0 };
  const int32_t mixed_turns[] = { 0, 270 };
  CHECK(alloo_pdfedit_write(mixed_docs, mixed_pages, mixed_turns, 2) == ALLOO_PDFEDIT_OK);
  CHECK(written_pages() == 2);
  CHECK(contains(alloo_pdfedit_output(), alloo_pdfedit_output_size(), "/Rotate 270"));

  /* Bad arguments leave no output. */
  const uint32_t out_of_range[] = { 2 };
  CHECK(alloo_pdfedit_write(&first, out_of_range, NULL, 1) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_output_size() == 0);
  CHECK(strlen(alloo_pdfedit_message()) > 0);
  const int32_t bad_turn[] = { 45 };
  CHECK(alloo_pdfedit_write(&first, turn_pages, bad_turn, 1) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_write(&first, turn_pages, NULL, 0) == ALLOO_PDFEDIT_ARGUMENT);
  const int32_t unknown[] = { 9999 };
  CHECK(alloo_pdfedit_write(unknown, turn_pages, NULL, 1) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_pages(9999) == ALLOO_PDFEDIT_ARGUMENT);

  alloo_pdfedit_close(first);
  alloo_pdfedit_close(second);
  alloo_pdfedit_close(first);
  CHECK(alloo_pdfedit_pages(first) == ALLOO_PDFEDIT_ARGUMENT);
  alloo_pdfedit_output_free();
  CHECK(alloo_pdfedit_output_size() == 0);
}

static void test_bad_input(void) {
  size_t length;
  uint8_t *text = copy_text("hello, this is not a PDF", &length);
  CHECK(alloo_pdfedit_open(text, length) == ALLOO_PDFEDIT_DAMAGED);
  CHECK(strlen(alloo_pdfedit_message()) > 0);
  CHECK(alloo_pdfedit_open(alloo_alloc(1), 0) < 0);

  /* Cut short: the page tree is still found by scanning, or the file is rejected cleanly. */
  size_t full;
  uint8_t *pdf = make_pdf(3, &full);
  const int partial = alloo_pdfedit_open(copy_of(pdf, full / 2), full / 2);
  CHECK(partial > 0 || partial == ALLOO_PDFEDIT_DAMAGED);
  if (partial > 0) alloo_pdfedit_close(partial);
  alloo_free(pdf);

  /* Encrypted (the password check fails, or it opens and is still marked encrypted). */
  uint8_t *locked = copy_text(
    "%PDF-1.4\n"
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>\nendobj\n"
    "4 0 obj\n<< /Filter /Standard /V 1 /R 2 /P -4"
    " /O <0102030405060708090a0b0c0d0e0f100102030405060708090a0b0c0d0e0f10>"
    " /U <0102030405060708090a0b0c0d0e0f100102030405060708090a0b0c0d0e0f10> >>\nendobj\n"
    "trailer\n<< /Size 5 /Root 1 0 R /Encrypt 4 0 R"
    " /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] >>\n"
    "%%EOF\n", &length);
  CHECK(alloo_pdfedit_open(locked, length) == ALLOO_PDFEDIT_ENCRYPTED);

  /* Too many documents open at once. */
  int opened[ALLOO_PDFEDIT_MAX_DOCUMENTS];
  size_t small;
  uint8_t *one = make_pdf(1, &small);
  for (int i = 0; i < ALLOO_PDFEDIT_MAX_DOCUMENTS; i++) {
    opened[i] = alloo_pdfedit_open(copy_of(one, small), small);
    CHECK(opened[i] > 0);
  }
  CHECK(alloo_pdfedit_open(copy_of(one, small), small) == ALLOO_PDFEDIT_LIMIT);
  for (int i = 0; i < ALLOO_PDFEDIT_MAX_DOCUMENTS; i++) alloo_pdfedit_close(opened[i]);
  CHECK(alloo_pdfedit_open(one, small) > 0);
}

int main(void) {
  test_merge_select_rotate();
  test_bad_input();
  if (failures) {
    fprintf(stderr, "%d check(s) failed\n", failures);
    return 1;
  }
  printf("pdfedit: all tests passed\n");
  return 0;
}
