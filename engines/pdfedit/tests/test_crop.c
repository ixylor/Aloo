/* Native tests for Crop PDF: alloo_pdfedit_crop. */
#include <math.h>
#include "page_fixtures.h"

static void test_crop_boxes(void) {
  size_t length;
  uint8_t *pdf = three_pages(&length);
  /* Page 1 (200 x 100, upright); page 2 (crop box [10 20 110 70], turned 90: shown 50 x 100); page 3 inherited 300 x 400 turned 180. */
  const double boxes[] = {
    0, 10, 20, 110, 70,
    1, 5, 10, 45, 90,
    2, 0, 0, 100, 50,
  };
  CHECK(alloo_pdfedit_crop(pdf, length, boxes, 3) == 3);
  CHECK(strcmp(alloo_pdfedit_message(), "") == 0);
  CHECK(output_has("/CropBox [ 10 20 110 70 ]"));
  CHECK(output_has("/TrimBox [ 10 20 110 70 ]"));
  /* Shown (x, y) on a page turned 90 is (110 - y, 20 + x) in its own space. */
  CHECK(output_has("/CropBox [ 20 25 100 65 ]"));
  /* Turned 180: shown (x, y) is (300 - x, 400 - y). */
  CHECK(output_has("/CropBox [ 200 350 300 400 ]"));
  /* The pages keep their rotation. */
  CHECK(output_has("/Rotate 90"));
  CHECK(output_has("/Rotate 180"));

  size_t cropped_length;
  uint8_t *cropped = take(&cropped_length);
  double sizes[6] = { 0 };
  CHECK(page_sizes(cropped, cropped_length, sizes, 3) == 3);
  CHECK(near(sizes[0], 100) && near(sizes[1], 50));
  CHECK(near(sizes[2], 40) && near(sizes[3], 80));
  CHECK(near(sizes[4], 100) && near(sizes[5], 50));

  /* Cropping again works on the page as now shown. */
  const double again[] = { 0, 0, 0, 50, 50 };
  CHECK(alloo_pdfedit_crop(cropped, cropped_length, again, 1) == 3);
  CHECK(output_has("/CropBox [ 10 20 60 70 ]"));
  alloo_free(cropped);

  /* Boxes past the page are kept inside it; corners may come in any order. */
  const double past[] = { 0, 150, 120, -40, -10 };
  CHECK(alloo_pdfedit_crop(pdf, length, past, 1) == 3);
  CHECK(output_has("/CropBox [ 0 0 150 100 ]"));
  alloo_free(pdf);
}

static void test_bleed_and_art_boxes(void) {
  const char *objects[] = {
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /BleedBox [0 0 200 200] /ArtBox [5 5 195 195] >>",
  };
  size_t length;
  uint8_t *pdf = build_pdf(objects, 3, &length);
  const double box[] = { 0, 50, 50, 150, 150 };
  CHECK(alloo_pdfedit_crop(pdf, length, box, 1) == 1);
  CHECK(output_has("/BleedBox [ 50 50 150 150 ]"));
  CHECK(output_has("/ArtBox [ 50 50 150 150 ]"));
  alloo_free(pdf);
}

static void test_bad_crops(void) {
  size_t length;
  uint8_t *pdf = three_pages(&length);
  const double tiny[] = { 0, 10, 10, 12, 50 };
  CHECK(alloo_pdfedit_crop(pdf, length, tiny, 1) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_output_size() == 0);
  CHECK(strlen(alloo_pdfedit_message()) > 0);
  const double outside[] = { 0, 300, 0, 400, 50 };
  CHECK(alloo_pdfedit_crop(pdf, length, outside, 1) == ALLOO_PDFEDIT_ARGUMENT);
  const double page_out[] = { 3, 0, 0, 50, 50 };
  CHECK(alloo_pdfedit_crop(pdf, length, page_out, 1) == ALLOO_PDFEDIT_ARGUMENT);
  const double page_part[] = { 0.5, 0, 0, 50, 50 };
  CHECK(alloo_pdfedit_crop(pdf, length, page_part, 1) == ALLOO_PDFEDIT_ARGUMENT);
  const double negative[] = { -1, 0, 0, 50, 50 };
  CHECK(alloo_pdfedit_crop(pdf, length, negative, 1) == ALLOO_PDFEDIT_ARGUMENT);
  const double twice[] = { 0, 0, 0, 50, 50, 0, 0, 0, 60, 60 };
  CHECK(alloo_pdfedit_crop(pdf, length, twice, 2) == ALLOO_PDFEDIT_ARGUMENT);
  double not_number[] = { 0, 0, 0, 50, 50 };
  not_number[3] = NAN;
  CHECK(alloo_pdfedit_crop(pdf, length, not_number, 1) == ALLOO_PDFEDIT_ARGUMENT);
  not_number[3] = INFINITY;
  CHECK(alloo_pdfedit_crop(pdf, length, not_number, 1) == ALLOO_PDFEDIT_ARGUMENT);
  const double fine[] = { 0, 0, 0, 50, 50 };
  CHECK(alloo_pdfedit_crop(pdf, length, NULL, 1) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_crop(pdf, length, fine, 0) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_crop(NULL, length, fine, 1) == ALLOO_PDFEDIT_ARGUMENT);
  CHECK(alloo_pdfedit_crop((const uint8_t *)"not a pdf", 9, fine, 1) == ALLOO_PDFEDIT_DAMAGED);
  size_t locked_length;
  uint8_t *locked = locked_pdf(&locked_length);
  CHECK(locked != NULL);
  if (locked) {
    CHECK(alloo_pdfedit_crop(locked, locked_length, fine, 1) == ALLOO_PDFEDIT_ENCRYPTED);
    alloo_free(locked);
  }
  alloo_free(pdf);
  alloo_pdfedit_output_free();
}

int main(void) {
  test_crop_boxes();
  test_bleed_and_art_boxes();
  test_bad_crops();
  if (failures) {
    fprintf(stderr, "%d check(s) failed\n", failures);
    return 1;
  }
  printf("pdfedit crop: all tests passed\n");
  return 0;
}
