/* Small PDFs and checks shared by the page mark, crop and pages-per-sheet tests. */
#ifndef ALLOO_PDFEDIT_PAGE_FIXTURES_H
#define ALLOO_PDFEDIT_PAGE_FIXTURES_H

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "../src/alloo_pdfedit.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

static uint8_t *copy_of(const uint8_t *data, size_t length) {
  uint8_t *copy = alloo_alloc(length);
  if (!copy) { fprintf(stderr, "out of memory\n"); exit(1); }
  memcpy(copy, data, length);
  return copy;
}

static int contains(const uint8_t *data, size_t length, const char *text) {
  const size_t n = strlen(text);
  for (size_t i = 0; i + n <= length; i++) {
    if (memcmp(data + i, text, n) == 0) return 1;
  }
  return 0;
}

static int output_has(const char *text) {
  return contains(alloo_pdfedit_output(), alloo_pdfedit_output_size(), text);
}

/* Copies the last output for the next call. */
static uint8_t *take(size_t *length) {
  *length = alloo_pdfedit_output_size();
  return copy_of(alloo_pdfedit_output(), *length);
}

/* A PDF made of the given objects (numbered from 1; object 1 is the catalog), with a correct index. */
static uint8_t *build_pdf(const char *const *objects, int count, size_t *length) {
  size_t capacity = 4096;
  for (int i = 0; i < count; i++) capacity += strlen(objects[i]) + 64;
  char *pdf = malloc(capacity);
  size_t offsets[64];
  if (!pdf || count > 64) { fprintf(stderr, "out of memory\n"); exit(1); }
  size_t at = (size_t)snprintf(pdf, capacity, "%%PDF-1.7\n");
  for (int i = 0; i < count; i++) {
    offsets[i] = at;
    at += (size_t)snprintf(pdf + at, capacity - at, "%d 0 obj\n%s\nendobj\n", i + 1, objects[i]);
  }
  const size_t xref = at;
  at += (size_t)snprintf(pdf + at, capacity - at, "xref\n0 %d\n0000000000 65535 f \n", count + 1);
  for (int i = 0; i < count; i++) at += (size_t)snprintf(pdf + at, capacity - at, "%010zu 00000 n \n", offsets[i]);
  at += (size_t)snprintf(pdf + at, capacity - at, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%zu\n%%%%EOF\n", count + 1, xref);
  uint8_t *copy = copy_of((const uint8_t *)pdf, at);
  free(pdf);
  *length = at;
  return copy;
}

/*
 * Three pages: 200 x 100 points; 200 x 100 with a crop box [10 20 110 70] turned 90 degrees
 * (shown 50 x 100); and an inherited 300 x 400 page turned 180 degrees. Each draws a small square.
 */
static uint8_t *three_pages(size_t *length) {
  const char *objects[] = {
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 /MediaBox [0 0 300 400] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 6 0 R /Resources << >> >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /CropBox [10 20 110 70] /Rotate 90 /Contents 6 0 R >>",
    "<< /Type /Page /Parent 2 0 R /Rotate 180 /Contents 6 0 R >>",
    "<< /Length 22 >>\nstream\n0 0 1 rg 0 0 9 9 re f\nendstream",
  };
  return build_pdf(objects, 6, length);
}

/* A PDF that needs a password (the check fails, or it opens and is still marked encrypted). */
static uint8_t *locked_pdf(size_t *length) {
  const char *objects[] = {
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>",
  };
  size_t plain_length;
  uint8_t *plain = build_pdf(objects, 3, &plain_length);
  uint8_t *locked = NULL;
  *length = 0;
  if (alloo_pdfedit_protect(plain, plain_length, "pw", 2, 0) == 1) locked = take(length);
  alloo_free(plain);
  return locked;
}

/* Reads the page sizes of `data` into sizes[0..2n-1]. Returns the page count. */
static int page_sizes(const uint8_t *data, size_t length, double *sizes, int most) {
  const int pages = alloo_pdfedit_page_sizes(data, length);
  if (pages > 0 && pages <= most && alloo_pdfedit_output_size() == (size_t)pages * 2 * sizeof(double)) {
    memcpy(sizes, alloo_pdfedit_output(), (size_t)pages * 2 * sizeof(double));
  }
  return pages;
}

static int near(double a, double b) {
  return a - b < 0.01 && b - a < 0.01;
}

#endif
