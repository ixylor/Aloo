#include "../src/alloo_jpeg.h"

#include <assert.h>
#include <string.h>
#include <time.h>

typedef struct {
  uint8_t *bytes;
  size_t length;
  size_t capacity;
} Writer;

static void put(Writer *writer, const uint8_t *bytes, size_t count) {
  assert(writer->length + count <= writer->capacity);
  memcpy(writer->bytes + writer->length, bytes, count);
  writer->length += count;
}

static void put_byte(Writer *writer, uint8_t byte) {
  put(writer, &byte, 1);
}

static void put_word(Writer *writer, unsigned word) {
  put_byte(writer, (uint8_t)(word >> 8));
  put_byte(writer, (uint8_t)word);
}

static void put_quant_table(Writer *writer) {
  put_word(writer, 0xffdb);
  put_word(writer, 67);
  put_byte(writer, 0);
  for (int i = 0; i < 64; i++) put_byte(writer, 1);
}

/* One DC table and one AC table, each with a single one-bit code for symbol 0. */
static void put_huffman_tables(Writer *writer) {
  put_word(writer, 0xffc4);
  put_word(writer, 2 + 2 * 18);
  for (unsigned table = 0x00; table <= 0x10; table += 0x10) {
    put_byte(writer, (uint8_t)table);
    put_byte(writer, 1);
    for (int i = 1; i < 16; i++) put_byte(writer, 0);
    put_byte(writer, 0);
  }
}

static void put_frame(Writer *writer, unsigned marker, unsigned width, unsigned height,
                      unsigned components) {
  put_word(writer, marker);
  put_word(writer, 8 + 3 * components);
  put_byte(writer, 8);
  put_word(writer, height);
  put_word(writer, width);
  put_byte(writer, (uint8_t)components);
  for (unsigned id = 1; id <= components; id++) {
    put_byte(writer, (uint8_t)id);
    put_byte(writer, 0x11);
    put_byte(writer, 0);
  }
}

static void put_scan(Writer *writer, unsigned components, unsigned start, unsigned end,
                     unsigned high, unsigned low) {
  put_word(writer, 0xffda);
  put_word(writer, 6 + 2 * components);
  put_byte(writer, (uint8_t)components);
  for (unsigned id = 1; id <= components; id++) {
    put_byte(writer, (uint8_t)id);
    put_byte(writer, 0x00);
  }
  put_byte(writer, (uint8_t)start);
  put_byte(writer, (uint8_t)end);
  put_byte(writer, (uint8_t)(high << 4 | low));
  put_byte(writer, 0x00);
}

/* A tiny file that declares a huge progressive image with almost no scan data. */
static uint8_t *huge_header(int progressive, unsigned width, unsigned height, size_t *length) {
  Writer writer = { alloo_alloc(512), 0, 512 };
  assert(writer.bytes);
  put_word(&writer, 0xffd8);
  put_quant_table(&writer);
  put_frame(&writer, progressive ? 0xffc2 : 0xffc0, width, height, 3);
  put_huffman_tables(&writer);
  put_scan(&writer, 3, 0, progressive ? 0 : 63, 0, 0);
  for (int i = 0; i < 4; i++) put_byte(&writer, 0);
  put_word(&writer, 0xffd9);
  *length = writer.length;
  return writer.bytes;
}

/* A valid 8x8 gray progressive file with the given number of scans, preceded by
 * empty comments that each have one stray byte before their marker. */
static uint8_t *many_scans(unsigned scans, unsigned stray_comments, size_t *length) {
  const size_t capacity = 512 + (size_t)scans * 16 + (size_t)stray_comments * 8;
  Writer writer = { alloo_alloc(capacity), 0, capacity };
  assert(writer.bytes);
  put_word(&writer, 0xffd8);
  for (unsigned i = 0; i < stray_comments; i++) {
    put_byte(&writer, 0x5a);
    put_word(&writer, 0xfffe);
    put_word(&writer, 2);
  }
  put_quant_table(&writer);
  put_frame(&writer, 0xffc2, 8, 8, 1);
  put_huffman_tables(&writer);
  unsigned written = 0;
  if (written < scans) {
    put_scan(&writer, 1, 0, 0, 0, 0);
    written++;
  }
  for (unsigned k = 1; k < 64 && written < scans; k++) {
    put_scan(&writer, 1, k, k, 0, 12);
    written++;
    for (unsigned bit = 12; bit > 0 && written < scans; bit--) {
      put_scan(&writer, 1, k, k, bit, bit - 1);
      written++;
    }
  }
  assert(written == scans);
  put_word(&writer, 0xffd9);
  *length = writer.length;
  return writer.bytes;
}

static int decodes(const uint8_t *jpeg, size_t length) {
  uint8_t *pixels;
  uint32_t width, height;
  if (alloo_jpeg_decode(jpeg, length, &pixels, &width, &height)) {
    assert(pixels == NULL);
    return 0;
  }
  alloo_free(pixels);
  return 1;
}

static void hostile_files(void) {
  const size_t limit = (size_t)300 << 20;

  /* 16384 x 16384 is over the pixel cap: rejected before any large allocation. */
  size_t length;
  uint8_t *jpeg = huge_header(1, 16384, 16384, &length);
  assert(length < 400);
  clock_t start = clock();
  assert(!decodes(jpeg, length));
  assert(clock() - start < 2 * CLOCKS_PER_SEC);
  assert(alloo_jpeg_peak_bytes() < limit);
  alloo_free(jpeg);

  /* The same size as a single-scan file needs no coefficient buffer:
   * only the pixel cap stops it before the pixel buffer is allocated. */
  jpeg = huge_header(0, 16384, 16384, &length);
  start = clock();
  assert(!decodes(jpeg, length));
  assert(clock() - start < 2 * CLOCKS_PER_SEC);
  assert(alloo_jpeg_peak_bytes() < limit);
  alloo_free(jpeg);

  /* 10000 x 10000 fits the pixel cap, but its coefficients exceed the memory cap. */
  jpeg = huge_header(1, 10000, 10000, &length);
  start = clock();
  assert(!decodes(jpeg, length));
  assert(clock() - start < 2 * CLOCKS_PER_SEC);
  assert(alloo_jpeg_peak_bytes() < limit);
  alloo_free(jpeg);

  /* Scan count cap. */
  jpeg = many_scans(400, 0, &length);
  assert(decodes(jpeg, length));
  alloo_free(jpeg);
  jpeg = many_scans(800, 0, &length);
  assert(!decodes(jpeg, length));
  alloo_free(jpeg);

  /* A few stray bytes before markers are tolerated; a flood of them is not. */
  jpeg = many_scans(10, 50, &length);
  assert(decodes(jpeg, length));
  alloo_free(jpeg);
  jpeg = many_scans(10, 150, &length);
  assert(!decodes(jpeg, length));
  alloo_free(jpeg);
}

int main(void) {
  enum { WIDTH = 128, HEIGHT = 96 };
  uint8_t *rgba = alloo_alloc(WIDTH * HEIGHT * 4);
  assert(rgba);
  for (size_t y = 0; y < HEIGHT; y++) {
    for (size_t x = 0; x < WIDTH; x++) {
      size_t offset = (y * WIDTH + x) * 4;
      rgba[offset] = (uint8_t)(x * 2);
      rgba[offset + 1] = (uint8_t)(y * 2);
      rgba[offset + 2] = (uint8_t)(x + y);
      rgba[offset + 3] = 255;
    }
  }

  for (int progressive = 0; progressive <= 1; progressive++) {
    uint8_t *jpeg;
    size_t length;
    assert(alloo_jpeg_encode(rgba, WIDTH, HEIGHT, 85, progressive, &jpeg, &length) == 0);
    assert(length > 4 && length < WIDTH * HEIGHT * 4);
    assert(jpeg[0] == 0xff && jpeg[1] == 0xd8);
    assert(jpeg[length - 2] == 0xff && jpeg[length - 1] == 0xd9);
    int frame = 0;
    for (size_t i = 2; i + 1 < length; i++) {
      if (jpeg[i] == 0xff && (jpeg[i + 1] == 0xc0 || jpeg[i + 1] == 0xc2)) {
        frame = jpeg[i + 1];
        break;
      }
    }
    assert(frame == (progressive ? 0xc2 : 0xc0));

    uint32_t width, height;
    uint8_t *decoded;
    assert(alloo_jpeg_decode(jpeg, length - 2, &decoded, &width, &height) != 0);
    assert(decoded == NULL);
    assert(alloo_jpeg_decode(jpeg, length, &decoded, &width, &height) == 0);
    assert(width == WIDTH && height == HEIGHT && decoded[3] == 255);
    alloo_free(decoded);
    alloo_free(jpeg);
  }
  uint8_t *output;
  size_t length;
  assert(alloo_jpeg_encode(rgba, WIDTH - 1, HEIGHT, 85, 1, &output, &length) != 0);
  alloo_free(rgba);
  hostile_files();
  return 0;
}
