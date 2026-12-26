/* Native unit tests for the binary engine. Built + run by `pnpm test:native`.
 * The engine headers live in engines/binary/src/alloo_binary.h and must declare:
 *   uint32_t alloo_crc32(const uint8_t *p, size_t n, uint32_t prev);   prev=0 to start
 *   int      alloo_detect(const uint8_t *p, size_t n);                  index into table or -1
 *   const char *alloo_detect_ext(int id);                               e.g. "png"
 *   int64_t  alloo_compare(const uint8_t *a, size_t na, const uint8_t *b, size_t nb,
 *                          uint64_t *diff_count);                       first diff or -1
 */
#include <stdio.h>
#include <string.h>
#include <stdint.h>
#include "../src/alloo_binary.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

int main(void) {
  const uint8_t *s = (const uint8_t *)"123456789";
  CHECK(alloo_crc32(s, 9, 0) == 0xCBF43926u);
  CHECK(alloo_crc32(s, 0, 0) == 0u);
  /* incremental == one-shot */
  CHECK(alloo_crc32(s + 4, 5, alloo_crc32(s, 4, 0)) == 0xCBF43926u);
  CHECK(alloo_crc32(NULL, 0, 0) == 0u);

  uint8_t png[16] = {0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a};
  int id = alloo_detect(png, sizeof png);
  CHECK(id >= 0 && strcmp(alloo_detect_ext(id), "png") == 0);
  CHECK(alloo_detect(png, 3) == -1);           /* too short */
  CHECK(alloo_detect(NULL, 0) == -1);
  CHECK(alloo_detect_ext(-1) == NULL || alloo_detect_ext(-1)[0] == '\0');
  CHECK(alloo_detect_ext(100000) == NULL || alloo_detect_ext(100000)[0] == '\0');

  uint64_t dc = 99;
  CHECK(alloo_compare((const uint8_t *)"abc", 3, (const uint8_t *)"abc", 3, &dc) == -1 && dc == 0);
  CHECK(alloo_compare((const uint8_t *)"abcdef", 6, (const uint8_t *)"abXdeY", 6, &dc) == 2 && dc == 2);
  CHECK(alloo_compare((const uint8_t *)"abc", 3, (const uint8_t *)"abcde", 5, &dc) == 3 && dc == 2);

  if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
  puts("native binary engine: all tests passed");
  return 0;
}
