/* Native tests for the PDF writer. Built + run by `pnpm test:native`. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "../src/alloo_pdf.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

/* ---- Hand-made JPEG headers ---- */

struct jpeg_options {
  uint8_t sof;          /* 0xC0, 0xC2 … */
  uint8_t precision;
  uint16_t width, height;
  uint8_t components;
  int orientation;      /* 0 = no Exif */
  int big_endian;
  int adobe;
};

static size_t put16(uint8_t *out, size_t at, unsigned value) {
  out[at] = (uint8_t)(value >> 8);
  out[at + 1] = (uint8_t)value;
  return at + 2;
}

static size_t make_jpeg(uint8_t *out, struct jpeg_options o) {
  size_t at = 0;
  out[at++] = 0xFF; out[at++] = 0xD8;
  if (o.orientation) {
    static const uint8_t be[] = { 'M', 'M', 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 };
    static const uint8_t le[] = { 'I', 'I', 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 };
    out[at++] = 0xFF; out[at++] = 0xE1;
    at = put16(out, at, 2 + 6 + sizeof be);
    memcpy(out + at, "Exif\0\0", 6); at += 6;
    memcpy(out + at, o.big_endian ? be : le, sizeof be);
    if (o.big_endian) out[at + 18] = 0, out[at + 19] = (uint8_t)o.orientation;
    else out[at + 18] = (uint8_t)o.orientation, out[at + 19] = 0;
    at += sizeof be;
  }
  if (o.adobe) {
    out[at++] = 0xFF; out[at++] = 0xEE;
    at = put16(out, at, 14);
    memcpy(out + at, "Adobe\0\x64\0\0\0\0\x02", 12); at += 12;
  }
  /* A quantisation table segment (content does not matter here). */
  out[at++] = 0xFF; out[at++] = 0xDB;
  at = put16(out, at, 2 + 65);
  memset(out + at, 1, 65); out[at] = 0; at += 65;
  out[at++] = 0xFF; out[at++] = o.sof;
  at = put16(out, at, 8 + 3u * o.components);
  out[at++] = o.precision;
  at = put16(out, at, o.height);
  at = put16(out, at, o.width);
  out[at++] = o.components;
  for (int i = 0; i < o.components; i++) {
    out[at++] = (uint8_t)(i + 1); out[at++] = 0x11; out[at++] = 0;
  }
  out[at++] = 0xFF; out[at++] = 0xFF; /* a fill byte */
  out[at++] = 0xC4;
  at = put16(out, at, 2 + 17);
  memset(out + at, 0, 17); at += 17;
  out[at++] = 0xFF; out[at++] = 0xDA;
  at = put16(out, at, 6 + 2u * o.components);
  out[at++] = o.components;
  for (int i = 0; i < o.components; i++) {
    out[at++] = (uint8_t)(i + 1); out[at++] = 0;
  }
  out[at++] = 0; out[at++] = 63; out[at++] = 0;
  for (int i = 0; i < 40; i++) out[at++] = (uint8_t)(i * 37 + 5) == 0xFF ? 0 : (uint8_t)(i * 37 + 5);
  out[at++] = 0xFF; out[at++] = 0xD9;
  return at;
}

static const struct jpeg_options plain = { 0xC0, 8, 640, 480, 3, 0, 0, 0 };

static int info_of(const uint8_t *data, size_t length, struct alloo_pdf_jpeg *info) {
  return alloo_pdf_jpeg_info(data, length, info);
}

static void test_jpeg_info(void) {
  uint8_t jpeg[512];
  struct alloo_pdf_jpeg info;

  size_t n = make_jpeg(jpeg, plain);
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_OK);
  CHECK(info.width == 640 && info.height == 480 && info.components == 3 && info.adobe == 0 && info.orientation == 1);
  CHECK(info.header > 0 && info.header < n && jpeg[info.header - 6 - 2 * 3 - 2] == 0xFF && jpeg[info.header - 6 - 2 * 3 - 1] == 0xDA);

  /* Exif orientation in both byte orders, progressive, grey and Adobe CMYK. */
  struct jpeg_options o = plain;
  o.orientation = 6; o.big_endian = 1;
  n = make_jpeg(jpeg, o);
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_OK && info.orientation == 6);
  o.orientation = 8; o.big_endian = 0; o.sof = 0xC2;
  n = make_jpeg(jpeg, o);
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_OK && info.orientation == 8);
  o = plain; o.components = 1; o.sof = 0xC1;
  n = make_jpeg(jpeg, o);
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_OK && info.components == 1);
  o = plain; o.components = 4; o.adobe = 1;
  n = make_jpeg(jpeg, o);
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_OK && info.components == 4 && info.adobe == 1);
  o.orientation = 9;
  n = make_jpeg(jpeg, o);
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_OK && info.orientation == 1);

  /* Every prefix shorter than the header asks for more; never reads past the length. */
  o = plain; o.orientation = 3; o.adobe = 1;
  n = make_jpeg(jpeg, o);
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_OK);
  const uint32_t header = info.header;
  for (size_t cut = 0; cut < n; cut++) {
    uint8_t *copy = malloc(cut ? cut : 1);
    memcpy(copy, jpeg, cut);
    const int status = info_of(copy, cut, &info);
    CHECK(cut < header ? status == ALLOO_PDF_MORE : status == ALLOO_PDF_OK);
    free(copy);
  }

  /* Every byte changed to a few values: a clean answer, and sane fields when OK. */
  static const uint8_t values[] = { 0x00, 0x01, 0x02, 0x7F, 0x80, 0xD8, 0xD9, 0xDA, 0xC0, 0xFE, 0xFF };
  for (size_t at = 0; at < n; at++) {
    for (size_t v = 0; v < sizeof values; v++) {
      uint8_t copy[512];
      memcpy(copy, jpeg, n);
      copy[at] = values[v];
      uint8_t *exact = malloc(n);
      memcpy(exact, copy, n);
      const int status = info_of(exact, n, &info);
      CHECK(status >= ALLOO_PDF_ARGUMENT && status <= ALLOO_PDF_OK);
      if (status == ALLOO_PDF_OK) {
        CHECK(info.width >= 1 && info.height >= 1 && info.header <= n && info.orientation >= 1 && info.orientation <= 8);
        CHECK(info.components == 1 || info.components == 3 || info.components == 4);
      }
      free(exact);
    }
  }
}

static void test_hostile_jpeg(void) {
  uint8_t jpeg[512];
  struct alloo_pdf_jpeg info;
  size_t n;

  static const uint8_t png[] = { 0x89, 'P', 'N', 'G', 13, 10, 26, 10 };
  CHECK(info_of(png, sizeof png, &info) == ALLOO_PDF_NOT_JPEG);
  static const uint8_t one[] = { 0xFF };
  CHECK(info_of(one, 1, &info) == ALLOO_PDF_MORE);
  CHECK(info_of(one, 0, &info) == ALLOO_PDF_MORE);
  static const uint8_t half[] = { 0xFF, 0x00 };
  CHECK(info_of(half, 2, &info) == ALLOO_PDF_NOT_JPEG);
  CHECK(info_of(NULL, 4, &info) == ALLOO_PDF_ARGUMENT);
  CHECK(info_of(png, 4, NULL) == ALLOO_PDF_ARGUMENT);

  /* No marker after the start of image, end of image before a frame, start of scan before a frame. */
  static const uint8_t junk[] = { 0xFF, 0xD8, 0x12, 0x34 };
  CHECK(info_of(junk, sizeof junk, &info) == ALLOO_PDF_DAMAGED);
  static const uint8_t ended[] = { 0xFF, 0xD8, 0xFF, 0xD9 };
  CHECK(info_of(ended, sizeof ended, &info) == ALLOO_PDF_DAMAGED);
  static const uint8_t scan[] = { 0xFF, 0xD8, 0xFF, 0xDA, 0, 8, 1, 1, 0, 0, 63, 0 };
  CHECK(info_of(scan, sizeof scan, &info) == ALLOO_PDF_DAMAGED);
  static const uint8_t stuffed[] = { 0xFF, 0xD8, 0xFF, 0x00, 0, 4, 0, 0 };
  CHECK(info_of(stuffed, sizeof stuffed, &info) == ALLOO_PDF_DAMAGED);
  /* Segment lengths of 0 and 1, and one that runs past the data. */
  static const uint8_t zero[] = { 0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0 };
  CHECK(info_of(zero, sizeof zero, &info) == ALLOO_PDF_DAMAGED);
  static const uint8_t tiny[] = { 0xFF, 0xD8, 0xFF, 0xE0, 0, 1, 0, 0 };
  CHECK(info_of(tiny, sizeof tiny, &info) == ALLOO_PDF_DAMAGED);
  static const uint8_t longer[] = { 0xFF, 0xD8, 0xFF, 0xE0, 0xFF, 0xFF, 0, 0 };
  CHECK(info_of(longer, sizeof longer, &info) == ALLOO_PDF_MORE);
  /* A frame header that claims 200 components but is short. */
  static const uint8_t many[] = { 0xFF, 0xD8, 0xFF, 0xC0, 0, 11, 8, 0, 1, 0, 1, 200, 1, 0x11, 0 };
  CHECK(info_of(many, sizeof many, &info) == ALLOO_PDF_DAMAGED);
  static const uint8_t short_frame[] = { 0xFF, 0xD8, 0xFF, 0xC0, 0, 5, 8, 0, 1 };
  CHECK(info_of(short_frame, sizeof short_frame, &info) == ALLOO_PDF_DAMAGED);

  struct jpeg_options o = plain;
  o.precision = 12;
  n = make_jpeg(jpeg, o);
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_UNSUPPORTED);
  const uint8_t processes[] = { 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF };
  for (size_t i = 0; i < sizeof processes; i++) {
    o = plain; o.sof = processes[i];
    n = make_jpeg(jpeg, o);
    CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_UNSUPPORTED);
  }
  o = plain; o.width = 0;
  n = make_jpeg(jpeg, o);
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_UNSUPPORTED);
  o = plain; o.height = 0;
  n = make_jpeg(jpeg, o);
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_UNSUPPORTED);
  o = plain; o.components = 2;
  n = make_jpeg(jpeg, o);
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_UNSUPPORTED);

  /* Two frame headers. */
  n = make_jpeg(jpeg, plain);
  uint8_t twice[600];
  const size_t sof = 2 + 4 + 65;
  memcpy(twice, jpeg, sof + 19);
  memcpy(twice + sof + 19, jpeg + sof, n - sof);
  CHECK(info_of(twice, n + 19, &info) == ALLOO_PDF_DAMAGED);

  /* Exif blocks with bad offsets, counts, types and byte orders keep orientation 1. */
  o = plain; o.orientation = 6; o.big_endian = 1;
  n = make_jpeg(jpeg, o);
  const size_t tiff = 2 + 4 + 6;
  struct { size_t at; uint8_t value; } breaks[] = {
    { tiff + 4, 0xFF }, { tiff + 7, 0xFF }, { tiff + 7, 0x00 }, { tiff + 7, 27 }, { tiff + 7, 26 },
    { tiff + 11, 0x13 }, { tiff + 13, 4 }, { tiff + 17, 2 }, { tiff + 0, 'X' }, { tiff + 3, 43 },
  };
  for (size_t i = 0; i < sizeof breaks / sizeof breaks[0]; i++) {
    uint8_t copy[512];
    memcpy(copy, jpeg, n);
    copy[breaks[i].at] = breaks[i].value;
    CHECK(info_of(copy, n, &info) == ALLOO_PDF_OK && info.orientation == 1);
  }
  /* An Exif block with a huge entry count but only room for part of one entry. */
  memcpy(jpeg + tiff + 8, "\xFF\xFF", 2);
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_OK);
}

/* ---- Writing, and reading the result back ---- */

struct bytes { uint8_t *data; size_t length, capacity; };

static void append(struct bytes *b, const void *data, size_t length) {
  if (b->length + length > b->capacity) {
    b->capacity = (b->length + length) * 2;
    b->data = realloc(b->data, b->capacity);
  }
  memcpy(b->data + b->length, data, length);
  b->length += length;
}

static int add(struct bytes *b, int written) {
  if (written > 0) append(b, alloo_pdf_output(), (size_t)written);
  return written;
}

static const uint8_t *find(const uint8_t *data, size_t length, const char *text, size_t from) {
  const size_t n = strlen(text);
  for (size_t i = from; i + n <= length; i++) {
    if (memcmp(data + i, text, n) == 0) return data + i;
  }
  return NULL;
}

/* Checks the cross-reference table: every offset points at "<n> 0 obj". Returns the object count. */
static unsigned long check_xref(const struct bytes *pdf) {
  const uint8_t *start = find(pdf->data, pdf->length, "startxref\n", pdf->length > 64 ? pdf->length - 64 : 0);
  CHECK(start != NULL);
  if (!start) return 0;
  const unsigned long xref = strtoul((const char *)start + 10, NULL, 10);
  CHECK(xref < pdf->length && memcmp(pdf->data + xref, "xref\n0 ", 7) == 0);
  char *after;
  const unsigned long count = strtoul((const char *)pdf->data + xref + 7, &after, 10);
  CHECK(*after == '\n');
  const uint8_t *entries = (const uint8_t *)after + 1;
  CHECK(memcmp(entries, "0000000000 65535 f \n", 20) == 0);
  for (unsigned long object = 1; object < count; object++) {
    const uint8_t *entry = entries + 20 * object;
    CHECK(entry[10] == ' ' && memcmp(entry + 11, "00000 n \n", 9) == 0);
    const unsigned long offset = strtoul((const char *)entry, NULL, 10);
    char expected[32];
    snprintf(expected, sizeof expected, "%lu 0 obj\n", object);
    CHECK(offset < pdf->length && memcmp(pdf->data + offset, expected, strlen(expected)) == 0);
  }
  CHECK(memcmp(entries + 20 * count, "trailer\n", 8) == 0);
  CHECK(memcmp(pdf->data + pdf->length - 6, "%%EOF\n", 6) == 0);
  return count;
}

static void test_document(void) {
  uint8_t jpegs[3][512];
  size_t sizes[3];
  struct jpeg_options o = plain;
  sizes[0] = make_jpeg(jpegs[0], o);
  o.orientation = 6; o.width = 4000; o.height = 3000;
  sizes[1] = make_jpeg(jpegs[1], o);
  o = plain; o.components = 4; o.adobe = 1; o.sof = 0xC2;
  sizes[2] = make_jpeg(jpegs[2], o);

  struct bytes pdf = { 0 };
  CHECK(add(&pdf, alloo_pdf_begin()) > 0);
  CHECK(memcmp(pdf.data, "%PDF-1.7\n%", 10) == 0);
  for (int i = 0; i < 3; i++) {
    struct alloo_pdf_jpeg info;
    CHECK(info_of(jpegs[i], sizes[i], &info) == ALLOO_PDF_OK);
    CHECK(add(&pdf, alloo_pdf_page_start(&info, (uint32_t)sizes[i], 59528, 84189, 1000, 2000, 50000, 37500)) > 0);
    append(&pdf, jpegs[i], sizes[i]);
    CHECK(add(&pdf, alloo_pdf_page_end()) > 0);
  }
  CHECK(add(&pdf, alloo_pdf_finish()) > 0);

  CHECK(check_xref(&pdf) == 3 + 3 * 3 + 1);
  CHECK(find(pdf.data, pdf.length, "/Type/Pages/Count 3/Kids[3 0 R 6 0 R 9 0 R]", 0) != NULL);
  CHECK(find(pdf.data, pdf.length, "/MediaBox[0 0 595.28 841.89]", 0) != NULL);
  CHECK(find(pdf.data, pdf.length, "<</Producer(Alloo)>>", 0) != NULL);
  CHECK(find(pdf.data, pdf.length, "/Decode[1 0 1 0 1 0 1 0]", 0) != NULL);
  CHECK(find(pdf.data, pdf.length, "/ColorSpace/DeviceCMYK", 0) != NULL);
  /* Upright, and turned for Exif orientation 6. */
  CHECK(find(pdf.data, pdf.length, "stream\nq\n500 0 0 375 10 20 cm\n/Im0 Do\nQ\nendstream", 0) != NULL);
  CHECK(find(pdf.data, pdf.length, "stream\nq\n0 -375 500 0 10 395 cm\n/Im0 Do\nQ\nendstream", 0) != NULL);
  CHECK(find(pdf.data, pdf.length, "/Width 4000/Height 3000/", 0) != NULL);

  /* Each stream's /Length matches the bytes between "stream\n" and "\nendstream". */
  int streams = 0;
  for (const uint8_t *at = find(pdf.data, pdf.length, "/Length ", 0); at; at = find(pdf.data, pdf.length, "/Length ", (size_t)(at - pdf.data) + 1)) {
    char *end;
    const unsigned long length = strtoul((const char *)at + 8, &end, 10);
    CHECK(memcmp(end, ">>\nstream\n", 10) == 0);
    const uint8_t *body = (const uint8_t *)end + 10;
    CHECK(memcmp(body + length, "\nendstream\nendobj\n", 18) == 0);
    if (length > 100) {
      CHECK(memcmp(body, "\xFF\xD8", 2) == 0 && memcmp(body + length - 2, "\xFF\xD9", 2) == 0);
    }
    streams++;
  }
  CHECK(streams == 6);

  /* Starting again gives the same bytes. */
  struct bytes again = { 0 };
  add(&again, alloo_pdf_begin());
  for (int i = 0; i < 3; i++) {
    struct alloo_pdf_jpeg info;
    info_of(jpegs[i], sizes[i], &info);
    add(&again, alloo_pdf_page_start(&info, (uint32_t)sizes[i], 59528, 84189, 1000, 2000, 50000, 37500));
    append(&again, jpegs[i], sizes[i]);
    add(&again, alloo_pdf_page_end());
  }
  add(&again, alloo_pdf_finish());
  CHECK(again.length == pdf.length && memcmp(again.data, pdf.data, pdf.length) == 0);
  free(again.data);
  free(pdf.data);
}

static void test_every_orientation(void) {
  /* Each maps the unit square onto the box (10, 20, 500 × 375): check the corners land on it. */
  static const char *const expected[9] = { NULL,
    "500 0 0 375 10 20 cm", "-500 0 0 375 510 20 cm", "-500 0 0 -375 510 395 cm", "500 0 0 -375 10 395 cm",
    "0 -375 -500 0 510 395 cm", "0 -375 500 0 10 395 cm", "0 375 500 0 10 20 cm", "0 375 -500 0 510 20 cm",
  };
  uint8_t jpeg[512];
  for (int orientation = 1; orientation <= 8; orientation++) {
    struct jpeg_options o = plain;
    o.orientation = orientation;
    const size_t n = make_jpeg(jpeg, o);
    struct alloo_pdf_jpeg info;
    CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_OK && info.orientation == (uint32_t)orientation);
    struct bytes pdf = { 0 };
    add(&pdf, alloo_pdf_begin());
    CHECK(add(&pdf, alloo_pdf_page_start(&info, (uint32_t)n, 60000, 60000, 1000, 2000, 50000, 37500)) > 0);
    CHECK(find(pdf.data, pdf.length, expected[orientation], 0) != NULL);
    free(pdf.data);
  }
}

static void test_states_and_limits(void) {
  uint8_t jpeg[512];
  const size_t n = make_jpeg(jpeg, plain);
  struct alloo_pdf_jpeg info;
  CHECK(info_of(jpeg, n, &info) == ALLOO_PDF_OK);
  const uint32_t length = (uint32_t)n;

  /* After finishing, nothing more can be added until a new document starts. */
  alloo_pdf_begin();
  CHECK(alloo_pdf_finish() == ALLOO_PDF_STATE);          /* no pages */
  CHECK(alloo_pdf_page_end() == ALLOO_PDF_STATE);        /* no page started */
  CHECK(alloo_pdf_page_start(&info, length, 60000, 60000, 0, 0, 60000, 60000) > 0);
  CHECK(alloo_pdf_page_start(&info, length, 60000, 60000, 0, 0, 60000, 60000) == ALLOO_PDF_STATE);
  CHECK(alloo_pdf_finish() == ALLOO_PDF_STATE);          /* page not ended */
  CHECK(alloo_pdf_page_end() > 0);
  CHECK(alloo_pdf_finish() > 0);
  CHECK(alloo_pdf_page_start(&info, length, 60000, 60000, 0, 0, 60000, 60000) == ALLOO_PDF_STATE);
  CHECK(alloo_pdf_finish() == ALLOO_PDF_STATE);

  /* Bad sizes and descriptions. */
  alloo_pdf_begin();
  CHECK(alloo_pdf_page_start(&info, length, 299, 60000, 0, 0, 100, 100) == ALLOO_PDF_ARGUMENT);
  CHECK(alloo_pdf_page_start(&info, length, 60000, ALLOO_PDF_PAGE_MAX + 1, 0, 0, 100, 100) == ALLOO_PDF_ARGUMENT);
  CHECK(alloo_pdf_page_start(&info, length, 60000, 60000, -1, 0, 100, 100) == ALLOO_PDF_ARGUMENT);
  CHECK(alloo_pdf_page_start(&info, length, 60000, 60000, 0, 0, 0, 100) == ALLOO_PDF_ARGUMENT);
  CHECK(alloo_pdf_page_start(&info, length, 60000, 60000, 1, 0, 60000, 100) == ALLOO_PDF_ARGUMENT);
  CHECK(alloo_pdf_page_start(&info, length, 60000, 60000, 0, INT32_MAX, 100, INT32_MAX) == ALLOO_PDF_ARGUMENT);
  CHECK(alloo_pdf_page_start(&info, length, 60000, 60000, 0, 0, INT32_MIN, 100) == ALLOO_PDF_ARGUMENT);
  CHECK(alloo_pdf_page_start(&info, info.header - 1, 60000, 60000, 0, 0, 100, 100) == ALLOO_PDF_ARGUMENT);
  CHECK(alloo_pdf_page_start(NULL, length, 60000, 60000, 0, 0, 100, 100) == ALLOO_PDF_ARGUMENT);
  struct alloo_pdf_jpeg bad = info;
  bad.components = 2;
  CHECK(alloo_pdf_page_start(&bad, length, 60000, 60000, 0, 0, 100, 100) == ALLOO_PDF_ARGUMENT);
  bad = info; bad.orientation = 0;
  CHECK(alloo_pdf_page_start(&bad, length, 60000, 60000, 0, 0, 100, 100) == ALLOO_PDF_ARGUMENT);
  bad = info; bad.width = 0;
  CHECK(alloo_pdf_page_start(&bad, length, 60000, 60000, 0, 0, 100, 100) == ALLOO_PDF_ARGUMENT);
  CHECK(alloo_pdf_finish() == ALLOO_PDF_STATE);

  /* The most pages, with every offset still right. */
  struct bytes pdf = { 0 };
  add(&pdf, alloo_pdf_begin());
  for (int i = 0; i < ALLOO_PDF_MAX_PAGES; i++) {
    const int page_w = 300 + i * 1000, page_h = ALLOO_PDF_PAGE_MAX - i;
    if (add(&pdf, alloo_pdf_page_start(&info, length, page_w, page_h, 0, 0, page_w, page_h)) <= 0) { CHECK(0); break; }
    append(&pdf, jpeg, n);
    add(&pdf, alloo_pdf_page_end());
  }
  CHECK(alloo_pdf_page_start(&info, length, 60000, 60000, 0, 0, 100, 100) == ALLOO_PDF_LIMIT);
  CHECK(add(&pdf, alloo_pdf_finish()) > 0);
  CHECK(check_xref(&pdf) == 3 + 3 * ALLOO_PDF_MAX_PAGES + 1);
  CHECK(find(pdf.data, pdf.length, "/MediaBox[0 0 3 14400]", 0) != NULL);
  free(pdf.data);

  /* Pictures that would push the file past what the cross-reference table can hold. */
  alloo_pdf_begin();
  int status = 0, pages = 0;
  for (; pages < 4; pages++) {
    status = alloo_pdf_page_start(&info, UINT32_MAX, 60000, 60000, 0, 0, 100, 100);
    if (status < 0) break;
    alloo_pdf_page_end();
  }
  CHECK(status == ALLOO_PDF_LIMIT && pages == 2);
  CHECK(alloo_pdf_finish() > 0);
}

int main(void) {
  test_jpeg_info();
  test_hostile_jpeg();
  test_document();
  test_every_orientation();
  test_states_and_limits();
  if (failures) {
    fprintf(stderr, "%d check(s) failed\n", failures);
    return 1;
  }
  puts("native PDF writer: all tests passed");
  return 0;
}
