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

/* A copy of the last written file, from alloo_alloc. */
static uint8_t *copy_output(size_t *length) {
  *length = alloo_pdfedit_output_size();
  return copy_of(alloo_pdfedit_output(), *length);
}

static void test_passwords(void) {
  size_t length;
  uint8_t *pdf = make_pdf(2, &length);
  CHECK(alloo_pdfedit_lock_state(pdf, length) == ALLOO_PDFEDIT_LOCK_NONE);

  /* No password, or one that is too long, is refused. */
  CHECK(alloo_pdfedit_protect(pdf, length, "", 0, 0) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_protect(pdf, length, NULL, 3, 0) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_output_size() == 0);

  const char *password = "Asha1990";
  CHECK(alloo_pdfedit_protect(pdf, length, password, strlen(password), ALLOO_PDFEDIT_ALLOW_PRINT) == 2);
  size_t locked_length;
  uint8_t *locked = copy_output(&locked_length);
  CHECK(contains(locked, locked_length, "/Encrypt"));
  CHECK(contains(locked, locked_length, "/R 6"));
  CHECK(!contains(locked, locked_length, password));
  CHECK(alloo_pdfedit_lock_state(locked, locked_length) == ALLOO_PDFEDIT_LOCK_PASSWORD);
  CHECK(alloo_pdfedit_open(copy_of(locked, locked_length), locked_length) == ALLOO_PDFEDIT_ENCRYPTED);
  /* Salts and keys are random: protecting again gives a different file. */
  CHECK(alloo_pdfedit_protect(pdf, length, password, strlen(password), ALLOO_PDFEDIT_ALLOW_PRINT) == 2);
  CHECK(alloo_pdfedit_output_size() != locked_length ||
    memcmp(alloo_pdfedit_output(), locked, locked_length) != 0);
  /* Protecting a protected PDF is refused. */
  CHECK(alloo_pdfedit_protect(locked, locked_length, "other", 5, 0) == ALLOO_PDFEDIT_ENCRYPTED);

  /* A wrong password: a plain status, no output, and a message without the password. */
  const char *wrong = "asha1990";
  CHECK(alloo_pdfedit_unlock(locked, locked_length, wrong, strlen(wrong)) == ALLOO_PDFEDIT_WRONG_PASSWORD);
  CHECK(alloo_pdfedit_output_size() == 0);
  CHECK(strstr(alloo_pdfedit_message(), wrong) == NULL);
  CHECK(alloo_pdfedit_unlock(locked, locked_length, "", 0) == ALLOO_PDFEDIT_WRONG_PASSWORD);

  /* The right password gives an unprotected copy with the same pages. */
  CHECK(alloo_pdfedit_unlock(locked, locked_length, password, strlen(password)) == 2);
  CHECK(strcmp(alloo_pdfedit_message(), "") == 0);
  CHECK(written_pages() == 2);
  size_t open_length;
  uint8_t *open = copy_output(&open_length);
  CHECK(!contains(open, open_length, "/Encrypt"));
  CHECK(alloo_pdfedit_lock_state(open, open_length) == ALLOO_PDFEDIT_LOCK_NONE);

  /* A message that would repeat the password ("input.pdf" is in qpdf's own messages) is replaced. */
  size_t text_length;
  uint8_t *text = copy_text("not a PDF at all", &text_length);
  CHECK(alloo_pdfedit_unlock(text, text_length, "input.pdf", 9) < 0);
  CHECK(strstr(alloo_pdfedit_message(), "input.pdf") == NULL);
  CHECK(alloo_pdfedit_lock_state(text, text_length) == ALLOO_PDFEDIT_DAMAGED);

  alloo_free(text);
  alloo_free(open);
  alloo_free(locked);
  alloo_free(pdf);
  alloo_pdfedit_output_free();
}

static void test_repair(void) {
  size_t length;
  uint8_t *pdf = make_pdf(3, &length);
  uint32_t fixed = 99;
  /* A sound file is rewritten with nothing to fix. */
  CHECK(alloo_pdfedit_repair(pdf, length, &fixed) == 3);
  CHECK(fixed == 0);

  /* Break the cross-reference table: the index is rebuilt by scanning the file. */
  size_t at = 0;
  for (size_t i = 1; i + 5 <= length; i++) {
    if (pdf[i - 1] == '\n' && memcmp(pdf + i, "xref", 4) == 0) at = i;
  }
  CHECK(at > 0);
  if (at) memcpy(pdf + at, "XXXX", 4);
  CHECK(alloo_pdfedit_repair(pdf, length, &fixed) == 3);
  CHECK((fixed & ALLOO_PDFEDIT_FIXED_INDEX) != 0);
  CHECK(written_pages() == 3);
  CHECK(alloo_pdfedit_repair(pdf, length, NULL) == 3);

  /* Nothing to recover. */
  size_t text_length;
  uint8_t *text = copy_text("this is not a PDF", &text_length);
  CHECK(alloo_pdfedit_repair(text, text_length, &fixed) == ALLOO_PDFEDIT_UNREPAIRABLE);
  CHECK(alloo_pdfedit_output_size() == 0);
  size_t empty_length;
  uint8_t *empty = copy_text(
    "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"
    "2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n"
    "trailer\n<< /Size 3 /Root 1 0 R >>\n%%EOF\n", &empty_length);
  CHECK(alloo_pdfedit_repair(empty, empty_length, &fixed) == ALLOO_PDFEDIT_UNREPAIRABLE);
  CHECK(alloo_pdfedit_output_size() == 0);

  alloo_free(empty);
  alloo_free(text);
  alloo_free(pdf);
}

static void test_details(void) {
  size_t length;
  uint8_t *pdf = copy_text(
    "%PDF-1.4\n"
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Metadata 5 0 R /PieceInfo << /App << /Private (x) >> >> >>\nendobj\n"
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R /Thumb 6 0 R >>\nendobj\n"
    "4 0 obj\n<< /Length 13 >>\nstream\nBT (Hi) Tj ET\nendstream\nendobj\n"
    "5 0 obj\n<< /Type /Metadata /Subtype /XML /Length 20 >>\nstream\n<x:xmpmeta>a</x:xmp>\nendstream\nendobj\n"
    "6 0 obj\n<< /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Length 1 >>\nstream\nA\nendstream\nendobj\n"
    "7 0 obj\n<< /Title (Report) /Author (Asha\tRao) /Producer (Scanner 2.0) /CreationDate (D:20240101) >>\nendobj\n"
    "trailer\n<< /Size 8 /Root 1 0 R /Info 7 0 R >>\n%%EOF\n", &length);
  CHECK(alloo_pdfedit_details(pdf, length) == 7);
  const uint8_t *list = alloo_pdfedit_output();
  const size_t size = alloo_pdfedit_output_size();
  CHECK(contains(list, size, "info\tTitle\tReport\n"));
  CHECK(contains(list, size, "info\tAuthor\tAsha Rao\n"));
  CHECK(contains(list, size, "info\tProducer\tScanner 2.0\n"));
  CHECK(contains(list, size, "xmp\t20\n"));
  CHECK(contains(list, size, "pieceinfo\n"));
  CHECK(contains(list, size, "thumbnails\t1\n"));

  CHECK(alloo_pdfedit_remove_details(pdf, length, 0) == 1);
  size_t clean_length;
  uint8_t *clean = copy_output(&clean_length);
  CHECK(!contains(clean, clean_length, "/Info"));
  CHECK(!contains(clean, clean_length, "Report"));
  CHECK(!contains(clean, clean_length, "/Metadata"));
  CHECK(!contains(clean, clean_length, "/PieceInfo"));
  CHECK(contains(clean, clean_length, "/Thumb"));
  CHECK(written_pages() == 1);
  CHECK(alloo_pdfedit_details(clean, clean_length) == 1);
  CHECK(alloo_pdfedit_remove_details(pdf, length, 1) == 1);
  alloo_free(clean);
  clean = copy_output(&clean_length);
  CHECK(!contains(clean, clean_length, "/Thumb"));
  CHECK(alloo_pdfedit_details(clean, clean_length) == 0);
  alloo_free(clean);
  alloo_free(pdf);
  alloo_pdfedit_output_free();
}

int main(void) {
  test_merge_select_rotate();
  test_bad_input();
  test_passwords();
  test_repair();
  test_details();
  if (failures) {
    fprintf(stderr, "%d check(s) failed\n", failures);
    return 1;
  }
  printf("pdfedit: all tests passed\n");
  return 0;
}
