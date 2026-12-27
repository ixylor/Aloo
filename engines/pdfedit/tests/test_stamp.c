/* Native tests for page marks (Add watermark, Add page numbers): alloo_pdfedit_page_sizes and alloo_pdfedit_stamp. */
#include "page_fixtures.h"

struct stamp { uint8_t data[4096]; size_t length; };

static void u32(struct stamp *s, uint32_t value) {
  for (int i = 0; i < 4; i++) s->data[s->length++] = (uint8_t)(value >> (8 * i));
}

static void bytes(struct stamp *s, const void *data, size_t length) {
  memcpy(s->data + s->length, data, length);
  s->length += length;
}

static void page(struct stamp *s, uint32_t number, const char *content) {
  u32(s, number);
  u32(s, (uint32_t)strlen(content));
  bytes(s, content, strlen(content));
}

static void test_page_sizes(void) {
  size_t length;
  uint8_t *pdf = three_pages(&length);
  double sizes[6] = { 0 };
  CHECK(page_sizes(pdf, length, sizes, 3) == 3);
  /* As shown: the crop box counts, and a quarter turn swaps the sides. */
  CHECK(near(sizes[0], 200) && near(sizes[1], 100));
  CHECK(near(sizes[2], 50) && near(sizes[3], 100));
  CHECK(near(sizes[4], 300) && near(sizes[5], 400));

  CHECK(alloo_pdfedit_page_sizes(NULL, 4) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_page_sizes((const uint8_t *)"not a pdf", 9) == ALLOO_PDFEDIT_DAMAGED);
  CHECK(alloo_pdfedit_output_size() == 0);
  size_t locked_length;
  uint8_t *locked = locked_pdf(&locked_length);
  CHECK(locked != NULL);
  if (locked) {
    CHECK(alloo_pdfedit_page_sizes(locked, locked_length) == ALLOO_PDFEDIT_ENCRYPTED);
    alloo_free(locked);
  }
  alloo_free(pdf);
}

static void test_text_and_levels(void) {
  size_t length;
  uint8_t *pdf = three_pages(&length);
  struct stamp s = { .length = 0 };
  u32(&s, 2); u32(&s, 500); u32(&s, 1000);
  u32(&s, 0);
  page(&s, 0, "/AllooA0 gs BT /AllooF 12 Tf 10 10 Td (Page 1) Tj ET");
  page(&s, 1, "/AllooA1 gs BT /AllooF 12 Tf 10 10 Td (Page 2) Tj ET");
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == 3);
  CHECK(strcmp(alloo_pdfedit_message(), "") == 0);
  CHECK(output_has("/BaseFont /Helvetica"));
  CHECK(output_has("/Encoding /WinAnsiEncoding"));
  CHECK(output_has("/ca .5") || output_has("/ca 0.5"));
  CHECK(output_has("/AllooStamp1"));
  CHECK(output_has("/Subtype /Form"));
  /* The marks are drawn on the page as shown: the turned page's form maps the shown page to its own space. */
  CHECK(output_has("/Matrix [ 0 1 -1 0 110 20 ]"));
  CHECK(output_has("/Matrix [ 1 0 0 1 0 0 ]"));
  CHECK(output_has("/BBox [ 0 0 50 100 ]"));

  /* Stamping the result again gives the new marks a name of their own; the old ones stay. */
  size_t once_length;
  uint8_t *once = take(&once_length);
  double sizes[6] = { 0 };
  CHECK(page_sizes(once, once_length, sizes, 3) == 3);
  CHECK(near(sizes[2], 50) && near(sizes[3], 100));
  struct stamp again = { .length = 0 };
  u32(&again, 0); u32(&again, 0);
  page(&again, 0, "BT /AllooF 30 Tf 50 50 Td (Draft) Tj ET");
  CHECK(alloo_pdfedit_stamp(once, once_length, again.data, again.length) == 3);
  CHECK(output_has("/AllooStamp1"));
  CHECK(output_has("/AllooStamp2"));
  alloo_free(once);

  /* No page records: a plain copy. */
  struct stamp none = { .length = 0 };
  u32(&none, 0); u32(&none, 0);
  CHECK(alloo_pdfedit_stamp(pdf, length, none.data, none.length) == 3);
  CHECK(!output_has("/AllooStamp"));
  alloo_free(pdf);
}

static size_t occurrences(const char *text) {
  const uint8_t *data = alloo_pdfedit_output();
  const size_t length = alloo_pdfedit_output_size(), n = strlen(text);
  size_t found = 0;
  for (size_t i = 0; i + n <= length; i++) if (memcmp(data + i, text, n) == 0) found++;
  return found;
}

static void test_shared_marks(void) {
  /* Two pages of the same shape with the same marks share one form; a third, different mark gets its own. */
  const char *objects[] = {
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 /MediaBox [0 0 595 842] >>",
    "<< /Type /Page /Parent 2 0 R >>",
    "<< /Type /Page /Parent 2 0 R >>",
    "<< /Type /Page /Parent 2 0 R >>",
  };
  size_t length;
  uint8_t *pdf = build_pdf(objects, 5, &length);
  struct stamp s = { .length = 0 };
  u32(&s, 0); u32(&s, 0);
  page(&s, 0, "BT /AllooF 40 Tf 100 400 Td (CONFIDENTIAL) Tj ET");
  page(&s, 1, "BT /AllooF 40 Tf 100 400 Td (CONFIDENTIAL) Tj ET");
  page(&s, 2, "BT /AllooF 40 Tf 100 400 Td (COPY) Tj ET");
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == 3);
  CHECK(occurrences("/Subtype /Form") == 2);
  CHECK(occurrences("/AllooStamp1") == 3);
  alloo_free(pdf);
}

static void test_pictures(void) {
  size_t length;
  uint8_t *pdf = three_pages(&length);
  /* A 2 x 1 picture, its second pixel half see-through, and a JPEG (only its start is checked). */
  const uint8_t rgba[] = { 255, 0, 0, 255, 0, 0, 255, 128 };
  const uint8_t jpeg[] = { 0xFF, 0xD8, 0xFF, 0xD9 };
  struct stamp s = { .length = 0 };
  u32(&s, 1); u32(&s, 300);
  u32(&s, 2);
  u32(&s, ALLOO_PDFEDIT_STAMP_RGBA); u32(&s, 2); u32(&s, 1); u32(&s, 4); u32(&s, sizeof rgba); bytes(&s, rgba, sizeof rgba);
  u32(&s, ALLOO_PDFEDIT_STAMP_JPEG); u32(&s, 1); u32(&s, 1); u32(&s, 3); u32(&s, sizeof jpeg); bytes(&s, jpeg, sizeof jpeg);
  for (uint32_t p = 0; p < 3; p++) page(&s, p, "/AllooA0 gs q 50 0 0 25 10 10 cm /AllooP0 Do Q q 20 0 0 20 0 0 cm /AllooP1 Do Q");
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == 3);
  CHECK(output_has("/SMask"));
  CHECK(output_has("/DCTDecode"));
  /* No text: no font. */
  CHECK(!output_has("/Helvetica"));
  CHECK(output_has("/ColorSpace /DeviceRGB"));
  CHECK(output_has("/ColorSpace /DeviceGray"));
  CHECK(output_has("/ca .3") || output_has("/ca 0.3"));

  /* A fully solid picture needs no mask. */
  const uint8_t solid[] = { 1, 2, 3, 255 };
  struct stamp o = { .length = 0 };
  u32(&o, 0); u32(&o, 1);
  u32(&o, ALLOO_PDFEDIT_STAMP_RGBA); u32(&o, 1); u32(&o, 1); u32(&o, 4); u32(&o, 4); bytes(&o, solid, 4);
  page(&o, 0, "q 10 0 0 10 0 0 cm /AllooP0 Do Q");
  CHECK(alloo_pdfedit_stamp(pdf, length, o.data, o.length) == 3);
  CHECK(!output_has("/SMask"));
  alloo_free(pdf);
}

static void test_bad_stamps(void) {
  size_t length;
  uint8_t *pdf = three_pages(&length);
  struct stamp s;

  /* Cut short anywhere. */
  s.length = 0; u32(&s, 1);
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_output_size() == 0);
  CHECK(strlen(alloo_pdfedit_message()) > 0);
  s.length = 0; u32(&s, 0); u32(&s, 0); u32(&s, 0); u32(&s, 100); bytes(&s, "q Q", 3);
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == ALLOO_PDFEDIT_ARGUMENT);
  s.length = 0; u32(&s, 0); u32(&s, 0); u32(&s, 0); s.data[s.length++] = 1;
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, 0) == ALLOO_PDFEDIT_ARGUMENT);

  /* Pages out of range or twice. */
  s.length = 0; u32(&s, 0); u32(&s, 0); page(&s, 3, "q Q");
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == ALLOO_PDFEDIT_ARGUMENT);
  s.length = 0; u32(&s, 0); u32(&s, 0); page(&s, 1, "q Q"); page(&s, 1, "q Q");
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == ALLOO_PDFEDIT_ARGUMENT);

  /* Levels and pictures out of range. */
  s.length = 0; u32(&s, 1); u32(&s, 1001); u32(&s, 0);
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == ALLOO_PDFEDIT_ARGUMENT);
  s.length = 0; u32(&s, ALLOO_PDFEDIT_MAX_STAMP_ALPHAS + 1);
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == ALLOO_PDFEDIT_LIMIT);
  s.length = 0; u32(&s, 0); u32(&s, ALLOO_PDFEDIT_MAX_STAMP_PICTURES + 1);
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == ALLOO_PDFEDIT_LIMIT);
  const uint8_t rgba[] = { 1, 2, 3, 4 };
  s.length = 0; u32(&s, 0); u32(&s, 1);
  u32(&s, ALLOO_PDFEDIT_STAMP_RGBA); u32(&s, 2); u32(&s, 1); u32(&s, 4); u32(&s, 4); bytes(&s, rgba, 4);
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == ALLOO_PDFEDIT_ARGUMENT);
  s.length = 0; u32(&s, 0); u32(&s, 1);
  u32(&s, ALLOO_PDFEDIT_STAMP_JPEG); u32(&s, 1); u32(&s, 1); u32(&s, 3); u32(&s, 4); bytes(&s, rgba, 4);
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == ALLOO_PDFEDIT_ARGUMENT);
  s.length = 0; u32(&s, 0); u32(&s, 1);
  u32(&s, ALLOO_PDFEDIT_STAMP_RGBA); u32(&s, 0); u32(&s, 1); u32(&s, 4); u32(&s, 0);
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == ALLOO_PDFEDIT_ARGUMENT);
  s.length = 0; u32(&s, 0); u32(&s, 1);
  u32(&s, 7); u32(&s, 1); u32(&s, 1); u32(&s, 4); u32(&s, 4); bytes(&s, rgba, 4);
  CHECK(alloo_pdfedit_stamp(pdf, length, s.data, s.length) == ALLOO_PDFEDIT_ARGUMENT);

  /* Bad files and arguments. */
  s.length = 0; u32(&s, 0); u32(&s, 0);
  CHECK(alloo_pdfedit_stamp(NULL, length, s.data, s.length) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_stamp(pdf, length, NULL, 8) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_stamp((const uint8_t *)"not a pdf", 9, s.data, s.length) == ALLOO_PDFEDIT_DAMAGED);
  size_t locked_length;
  uint8_t *locked = locked_pdf(&locked_length);
  if (locked) {
    CHECK(alloo_pdfedit_stamp(locked, locked_length, s.data, s.length) == ALLOO_PDFEDIT_ENCRYPTED);
    alloo_free(locked);
  }
  alloo_free(pdf);
  alloo_pdfedit_output_free();
}

int main(void) {
  test_page_sizes();
  test_text_and_levels();
  test_shared_marks();
  test_pictures();
  test_bad_stamps();
  if (failures) {
    fprintf(stderr, "%d check(s) failed\n", failures);
    return 1;
  }
  printf("pdfedit stamp: all tests passed\n");
  return 0;
}
