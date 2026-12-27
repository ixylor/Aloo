/* Native tests for Pages per sheet: alloo_pdfedit_n_up. */
#include <math.h>
#include "page_fixtures.h"

static int count_of(const char *text) {
  const uint8_t *data = alloo_pdfedit_output();
  const size_t length = alloo_pdfedit_output_size(), n = strlen(text);
  int found = 0;
  for (size_t i = 0; i + n <= length; i++) if (memcmp(data + i, text, n) == 0) found++;
  return found;
}

static void test_sheets(void) {
  size_t length;
  uint8_t *pdf = three_pages(&length);
  /* Two A4 sheets: pages 1 and 2 side by side on the first, page 3 alone on the second. */
  const uint32_t slots[] = { 0, 0, 0, 1, 1, 2 };
  const double boxes[] = {
    10, 10, 287, 822,
    298, 10, 287, 822,
    10, 10, 287, 822,
  };
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 842, 2, slots, boxes, 3, 0.5) == 2);
  CHECK(strcmp(alloo_pdfedit_message(), "") == 0);
  /* Each page is a form made from it; turned pages carry their turn in the form's matrix. */
  CHECK(count_of("/Subtype /Form") == 3);
  CHECK(count_of("/AllooPage") == 3);
  CHECK(output_has("/Matrix"));
  CHECK(output_has("/MediaBox [ 0 0 595 842 ]"));
  CHECK(!output_has("/Rotate"));

  size_t sheets_length;
  uint8_t *sheets = take(&sheets_length);
  double sizes[4] = { 0 };
  CHECK(page_sizes(sheets, sheets_length, sizes, 2) == 2);
  CHECK(near(sizes[0], 595) && near(sizes[1], 842));
  CHECK(near(sizes[2], 595) && near(sizes[3], 842));
  alloo_free(sheets);

  /* A page may appear twice; empty sheets are allowed; no border. */
  const uint32_t twice[] = { 0, 0, 0, 0 };
  const double two_boxes[] = { 0, 0, 100, 100, 100, 0, 100, 100 };
  CHECK(alloo_pdfedit_n_up(pdf, length, 200, 100, 3, twice, two_boxes, 2, 0) == 3);
  CHECK(count_of("/Subtype /Form") == 1);
  alloo_free(pdf);
}

static void test_document_parts_left_out(void) {
  const char *objects[] = {
    "<< /Type /Catalog /Pages 2 0 R /Outlines 5 0 R /PageLabels << /Nums [0 << /S /r >>] >> /OpenAction [3 0 R /Fit] >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 100 100] >>",
    "<< /Type /Page /Parent 2 0 R /Annots [6 0 R] >>",
    "<< /Type /Page /Parent 2 0 R >>",
    "<< /Type /Outlines /Count 0 >>",
    "<< /Type /Annot /Subtype /Square /Rect [10 10 50 50] /F 4 /AP << /N 7 0 R >> >>",
    "<< /Type /XObject /Subtype /Form /BBox [0 0 40 40] /Length 21 >>\nstream\n0 0 1 rg 0 0 40 40 re f\nendstream",
  };
  size_t length;
  uint8_t *pdf = build_pdf(objects, 7, &length);
  const uint32_t slots[] = { 0, 0, 0, 1 };
  const double boxes[] = { 0, 0, 100, 100, 100, 0, 100, 100 };
  CHECK(alloo_pdfedit_n_up(pdf, length, 200, 100, 1, slots, boxes, 2, 0) == 1);
  CHECK(!output_has("/Outlines"));
  CHECK(!output_has("/PageLabels"));
  CHECK(!output_has("/OpenAction"));
  /* The printed comment is drawn into its page first; nothing refers to the old pages. */
  CHECK(!output_has("/Annots"));
  CHECK(!output_has("/Subtype /Square"));
  alloo_free(pdf);
}

static void test_bad_layouts(void) {
  size_t length;
  uint8_t *pdf = three_pages(&length);
  const uint32_t slots[] = { 0, 0 };
  const double boxes[] = { 0, 0, 100, 100 };
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 842, 1, slots, boxes, 1, 0) == 1);
  const uint32_t sheet_out[] = { 1, 0 };
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 842, 1, sheet_out, boxes, 1, 0) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_output_size() == 0);
  CHECK(strlen(alloo_pdfedit_message()) > 0);
  const uint32_t page_out[] = { 0, 3 };
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 842, 1, page_out, boxes, 1, 0) == ALLOO_PDFEDIT_ARGUMENT);
  const double off_sheet[] = { 500, 0, 100, 100 };
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 842, 1, slots, off_sheet, 1, 0) == ALLOO_PDFEDIT_ARGUMENT);
  const double flat[] = { 0, 0, 0, 100 };
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 842, 1, slots, flat, 1, 0) == ALLOO_PDFEDIT_ARGUMENT);
  const double not_number[] = { 0, 0, NAN, 100 };
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 842, 1, slots, not_number, 1, 0) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_n_up(pdf, length, 2, 842, 1, slots, boxes, 1, 0) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 20000, 1, slots, boxes, 1, 0) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 842, 1, slots, boxes, 1, 21) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 842, 1, slots, boxes, 1, -1) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 842, 0, slots, boxes, 1, 0) == ALLOO_PDFEDIT_LIMIT);
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 842, 1, slots, boxes, 0, 0) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_n_up(pdf, length, 595, 842, 1, NULL, boxes, 1, 0) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_n_up(NULL, length, 595, 842, 1, slots, boxes, 1, 0) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_n_up((const uint8_t *)"not a pdf", 9, 595, 842, 1, slots, boxes, 1, 0) == ALLOO_PDFEDIT_DAMAGED);
  size_t locked_length;
  uint8_t *locked = locked_pdf(&locked_length);
  CHECK(locked != NULL);
  if (locked) {
    CHECK(alloo_pdfedit_n_up(locked, locked_length, 595, 842, 1, slots, boxes, 1, 0) == ALLOO_PDFEDIT_ENCRYPTED);
    alloo_free(locked);
  }
  alloo_free(pdf);
  alloo_pdfedit_output_free();
}

int main(void) {
  test_sheets();
  test_document_parts_left_out();
  test_bad_layouts();
  if (failures) {
    fprintf(stderr, "%d check(s) failed\n", failures);
    return 1;
  }
  printf("pdfedit pages per sheet: all tests passed\n");
  return 0;
}
