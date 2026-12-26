/* Native tests for the QR engine. Built + run by `pnpm test:native`. */
#include <stdio.h>
#include <string.h>
#include <stdint.h>
#include "../src/alloo_qr.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

static int encode(const char *text, size_t length, int ecc) {
  memcpy(alloo_qr_input(), text, length);
  return alloo_qr_encode(length, ecc);
}

/* "HELLO WORLD" at quartile: version 1, alphanumeric mode. Checked by decoding it in
 * tests/unit/qr-engine.test.ts. '#' = dark. */
static const char *const hello[21] = {
  "#######.##....#######",
  "#.....#.#..#..#.....#",
  "#.###.#.#..##.#.###.#",
  "#.###.#.#.....#.###.#",
  "#.###.#.#.#...#.###.#",
  "#.....#...#...#.....#",
  "#######.#.#.#.#######",
  "........#............",
  ".##.#.##....#.#.#####",
  ".#......####....#...#",
  "..##.###.##...#.##...",
  ".##.##.#..##.#.#.###.",
  "#...#.#.#.###.###.#.#",
  "........##.#..#...#.#",
  "#######.#.#....#.##..",
  "#.....#..#.##.##.#...",
  "#.###.#.#.#...#######",
  "#.###.#..#.#.#.#...#.",
  "#.###.#.#..#.###.#..#",
  "#.....#.#.####...#.##",
  "#######....#.###....#",
};

int main(void) {
  /* Known answer. */
  CHECK(encode("HELLO WORLD", 11, ALLOO_QR_QUARTILE) == 21);
  const uint8_t *matrix = alloo_qr_matrix();
  int mismatches = 0;
  for (int y = 0; y < 21; y++) {
    for (int x = 0; x < 21; x++) {
      mismatches += matrix[y * 21 + x] != (hello[y][x] == '#');
    }
  }
  CHECK(mismatches == 0);
  uint8_t first[21 * 21];
  memcpy(first, matrix, sizeof first);

  /* Every module is 0 or 1, and the three finder patterns are in place. */
  CHECK(encode("https://example.com", 19, ALLOO_QR_MEDIUM) == 25);
  for (int i = 0; i < 25 * 25; i++) CHECK(matrix[i] <= 1);
  CHECK(matrix[0] == 1 && matrix[24] == 1 && matrix[24 * 25] == 1 && matrix[2 * 25 + 2] == 1 && matrix[1 * 25 + 1] == 0);

  /* Text with a zero byte is stored as bytes. */
  CHECK(encode("a\0b", 3, ALLOO_QR_LOW) == 21);

  /* Largest input: fits at low only. */
  static char big[ALLOO_QR_INPUT_MAX + 1];
  memset(big, 'a', sizeof big);
  CHECK(encode(big, ALLOO_QR_INPUT_MAX, ALLOO_QR_LOW) == ALLOO_QR_SIZE_MAX);

  /* Too long, or a bad level, fails cleanly and the engine keeps working. */
  CHECK(encode(big, ALLOO_QR_INPUT_MAX, ALLOO_QR_HIGH) == 0);
  CHECK(alloo_qr_encode(ALLOO_QR_INPUT_MAX + 1, ALLOO_QR_LOW) == 0);
  CHECK(alloo_qr_encode((size_t)-1, ALLOO_QR_LOW) == 0);
  CHECK(encode("x", 1, -1) == 0);
  CHECK(encode("x", 1, 4) == 0);
  CHECK(encode("HELLO WORLD", 11, ALLOO_QR_QUARTILE) == 21);
  CHECK(memcmp(alloo_qr_matrix(), first, sizeof first) == 0);

  if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
  puts("native QR engine: all tests passed");
  return 0;
}
