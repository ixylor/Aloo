#include "../src/alloo_jpeg.h"

#include <assert.h>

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
  return 0;
}
