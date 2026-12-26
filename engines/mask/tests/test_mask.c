/* Native tests for the mask engine. Built + run by `pnpm test:native`. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "../src/mask_internal.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

static uint32_t seed = 12345;
static int noise(int amount) {
    seed = seed * 1664525u + 1013904223u;
    return (int)((seed >> 16) % (uint32_t)(2 * amount + 1)) - amount;
}

static uint8_t clamp8(int value) {
    return (uint8_t)(value < 0 ? 0 : value > 255 ? 255 : value);
}

static void put(uint8_t *rgba, size_t index, int r, int g, int b, int amount) {
    rgba[index * 4] = clamp8(r + noise(amount));
    rgba[index * 4 + 1] = clamp8(g + noise(amount));
    rgba[index * 4 + 2] = clamp8(b + noise(amount));
    rgba[index * 4 + 3] = 255;
}

static double iou(const uint8_t *mask, const uint8_t *truth, size_t pixels) {
    size_t both = 0, either = 0;
    for (size_t i = 0; i < pixels; i++) {
        const int a = mask[i] >= 128, b = truth[i] >= 128;
        both += a && b;
        either += a || b;
    }
    return either ? (double)both / (double)either : 1.0;
}

/* A portrait-like subject: a head (ellipse) above shoulders that touch the bottom edge. */
static void portrait(uint8_t *rgba, uint8_t *truth, uint32_t w, uint32_t h, const int left[3],
                     const int right[3]) {
    for (uint32_t y = 0; y < h; y++) {
        for (uint32_t x = 0; x < w; x++) {
            const size_t i = (size_t)y * w + x;
            const double dx = ((double)x - w / 2.0) / (w * 0.16), dy = ((double)y - h * 0.4) / (h * 0.22);
            const int head = dx * dx + dy * dy <= 1.0;
            const int body = y >= h * 0.65 && x >= w * 0.25 && x < w * 0.75;
            truth[i] = head || body ? 255 : 0;
            if (head) {
                put(rgba, i, y < h * 0.3 ? 50 : 215, y < h * 0.3 ? 35 : 165, y < h * 0.3 ? 30 : 135, 4);
            } else if (body) {
                put(rgba, i, 50, 70, 140, 4);
            } else {
                const int *c = x < w / 2 ? left : right;
                put(rgba, i, c[0], c[1], c[2], 5);
            }
        }
    }
}

static void test_plain_portrait(void) {
    const uint32_t w = 240, h = 180;
    uint8_t *rgba = malloc((size_t)w * h * 4), *mask = malloc((size_t)w * h), *truth = malloc((size_t)w * h);
    uint8_t colours[9];
    const int grey[3] = { 200, 200, 205 };
    portrait(rgba, truth, w, h, grey, grey);
    CHECK(alloo_mask_plain(rgba, w, h, 20.0f, 180.0f, mask, colours) == 1);
    CHECK(abs(colours[0] - 200) <= 2 && abs(colours[2] - 205) <= 2);
    const double score = iou(mask, truth, (size_t)w * h);
    printf("plain background IoU %.4f\n", score);
    CHECK(score > 0.95);

    /* The same with a tiny queue, so the fill has to pick up pending pixels. */
    uint8_t *again = malloc((size_t)w * h);
    mask_queue_size = 64;
    CHECK(alloo_mask_plain(rgba, w, h, 20.0f, 180.0f, again, colours) == 1);
    mask_queue_size = (size_t)1 << 20;
    CHECK(memcmp(mask, again, (size_t)w * h) == 0);

    /* A two-tone backdrop: both colours are found. */
    const int blue[3] = { 120, 160, 220 };
    portrait(rgba, truth, w, h, grey, blue);
    CHECK(alloo_mask_plain(rgba, w, h, 20.0f, 180.0f, mask, colours) == 2);
    const double two = iou(mask, truth, (size_t)w * h);
    printf("two-tone background IoU %.4f\n", two);
    CHECK(two > 0.95);
    free(again);
    free(rgba);
    free(mask);
    free(truth);
}

/* A subject whose colour is within the tolerance of the backdrop is kept because its outline
 * is a strong edge; without the edge stop it is eaten. */
static void test_edge_stop(void) {
    const uint32_t w = 120, h = 90;
    uint8_t *rgba = malloc((size_t)w * h * 4), *mask = malloc((size_t)w * h), *truth = malloc((size_t)w * h);
    uint8_t colours[9];
    for (uint32_t y = 0; y < h; y++) {
        for (uint32_t x = 0; x < w; x++) {
            const size_t i = (size_t)y * w + x;
            const int inside = x >= 30 && x < 90 && y >= 20 && y < 75;
            truth[i] = inside ? 255 : 0;
            if (inside) {
                put(rgba, i, 238, 205, 160, 1);
            } else {
                put(rgba, i, 200, 200, 205, 1);
            }
        }
    }
    CHECK(alloo_mask_plain(rgba, w, h, 32.0f, 100.0f, mask, colours) == 1);
    const double kept = iou(mask, truth, (size_t)w * h);
    CHECK(alloo_mask_plain(rgba, w, h, 32.0f, 8000.0f, mask, colours) == 1);
    const double eaten = iou(mask, truth, (size_t)w * h);
    printf("edge stop IoU %.4f, without it %.4f\n", kept, eaten);
    CHECK(kept > 0.95);
    CHECK(eaten < 0.5);
    free(rgba);
    free(mask);
    free(truth);
}

static void test_enclosed_and_busy(void) {
    /* Background showing through a ring is removed too. */
    const uint32_t w = 200, h = 200;
    uint8_t *rgba = malloc((size_t)w * h * 4), *mask = malloc((size_t)w * h);
    uint8_t colours[9];
    for (uint32_t y = 0; y < h; y++) {
        for (uint32_t x = 0; x < w; x++) {
            const int dx = (int)x - 100, dy = (int)y - 100, d2 = dx * dx + dy * dy;
            const int ring = d2 >= 1600 && d2 < 4900;
            put(rgba, (size_t)y * w + x, ring ? 30 : 230, ring ? 120 : 230, ring ? 60 : 230, 3);
        }
    }
    CHECK(alloo_mask_plain(rgba, w, h, 20.0f, 180.0f, mask, colours) == 1);
    CHECK(mask[100 * w + 100] == 0);
    CHECK(mask[100 * w + 155] == 255);
    CHECK(mask[5 * w + 5] == 0);

    /* No plain border: nothing is removed. */
    for (size_t i = 0; i < (size_t)w * h; i++) {
        put(rgba, i, 128, 128, 128, 127);
    }
    CHECK(alloo_mask_plain(rgba, w, h, 10.0f, 180.0f, mask, colours) == 0);
    int all = 1;
    for (size_t i = 0; i < (size_t)w * h; i++) {
        all &= mask[i] == 255;
    }
    CHECK(all);
    free(rgba);
    free(mask);
}

static void test_guided(void) {
    const uint32_t w = 80, h = 40;
    uint8_t *rgba = malloc((size_t)w * h * 4), *mask = malloc((size_t)w * h), *out = malloc((size_t)w * h);
    for (uint32_t y = 0; y < h; y++) {
        for (uint32_t x = 0; x < w; x++) {
            const int v = x < 40 ? 30 : 220;
            put(rgba, (size_t)y * w + x, v, v, v, 2);
            /* A hard mask two pixels off the real edge. */
            mask[(size_t)y * w + x] = x < 42 ? 0 : 255;
        }
    }
    CHECK(alloo_mask_guided(rgba, w, h, mask, out, 4, 1e-3f) == ALLOO_MASK_OK);
    const uint8_t *row = out + 20 * w;
    printf("guided row: x35 %d x39 %d x40 %d x41 %d x44 %d\n", row[35], row[39], row[40], row[41], row[44]);
    /* The biggest step is at the photo's edge (39 to 40), not where the mask was cut (41 to 42). */
    int biggest = 0;
    for (uint32_t x = 1; x < w; x++) {
        if (abs(row[x] - row[x - 1]) > abs(row[biggest + 1] - row[biggest])) {
            biggest = (int)x - 1;
        }
    }
    CHECK(biggest == 39);
    CHECK(row[35] < 25 && row[39] < 64 && row[48] > 230);

    /* A blocky low-resolution mask becomes sharp along the photo's edge. */
    uint8_t small[10 * 5];
    for (int i = 0; i < 50; i++) {
        small[i] = i % 10 >= 5 ? 255 : 0;
    }
    CHECK(alloo_mask_resize(small, 10, 5, mask, w, h) == ALLOO_MASK_OK);
    const int blurred = mask[20 * w + 41] - mask[20 * w + 38];
    CHECK(alloo_mask_guided(rgba, w, h, mask, mask, 4, 1e-3f) == ALLOO_MASK_OK);
    const int sharp = mask[20 * w + 40] - mask[20 * w + 39];
    printf("edge step: resized %d, filtered %d\n", blurred, sharp);
    CHECK(sharp > blurred + 25 && mask[20 * w + 33] < 40 && mask[20 * w + 47] > 215);
    printf("filtered x33 %d x47 %d\n", mask[20 * w + 33], mask[20 * w + 47]);

    /* Flat regions keep their value; in place equals out of place on a taller image. */
    const uint32_t tall = 300;
    uint8_t *big = malloc((size_t)w * tall * 4), *m1 = malloc((size_t)w * tall), *m2 = malloc((size_t)w * tall);
    for (size_t i = 0; i < (size_t)w * tall; i++) {
        const uint32_t x = (uint32_t)(i % w), y = (uint32_t)(i / w);
        const int dx = (int)x - 40, dy = (int)y - 150, inside = dx * dx + dy * dy < 900;
        put(big, i, inside ? 200 : 40, inside ? 60 : 40, 40, 3);
        m1[i] = inside ? 255 : 0;
    }
    memcpy(m2, m1, (size_t)w * tall);
    uint8_t *separate = malloc((size_t)w * tall);
    CHECK(alloo_mask_guided(big, w, tall, m1, separate, 6, 1e-2f) == ALLOO_MASK_OK);
    CHECK(alloo_mask_guided(big, w, tall, m2, m2, 6, 1e-2f) == ALLOO_MASK_OK);
    CHECK(memcmp(separate, m2, (size_t)w * tall) == 0);
    CHECK(separate[150 * w + 40] > 250 && separate[10 * w + 10] < 5);
    free(big);
    free(m1);
    free(m2);
    free(separate);
    free(rgba);
    free(mask);
    free(out);
}

static size_t count_set(const uint8_t *mask, size_t pixels) {
    size_t n = 0;
    for (size_t i = 0; i < pixels; i++) {
        n += mask[i] >= 128;
    }
    return n;
}

static void test_morphology(void) {
    const uint32_t w = 50, h = 40;
    uint8_t mask[50 * 40];
    memset(mask, 0, sizeof mask);
    mask[20 * w + 25] = 255;
    CHECK(alloo_mask_morph(mask, w, h, 2) == ALLOO_MASK_OK);
    CHECK(count_set(mask, sizeof mask) == 25);
    CHECK(mask[18 * w + 23] == 255 && mask[22 * w + 27] == 255 && mask[17 * w + 25] == 0);
    CHECK(alloo_mask_morph(mask, w, h, -2) == ALLOO_MASK_OK);
    CHECK(count_set(mask, sizeof mask) == 1 && mask[20 * w + 25] == 255);

    /* Growing at the edge of the image stays inside it; shrinking a full mask keeps it full. */
    memset(mask, 0, sizeof mask);
    mask[0] = 255;
    CHECK(alloo_mask_morph(mask, w, h, 3) == ALLOO_MASK_OK);
    CHECK(count_set(mask, sizeof mask) == 16);
    memset(mask, 255, sizeof mask);
    CHECK(alloo_mask_morph(mask, w, h, -5) == ALLOO_MASK_OK);
    CHECK(count_set(mask, sizeof mask) == sizeof mask);

    /* Islands: a 3 x 3 speck goes, a 20 x 20 block stays, its 2 x 2 hole is filled. */
    memset(mask, 0, sizeof mask);
    for (uint32_t y = 2; y < 5; y++) {
        for (uint32_t x = 2; x < 5; x++) {
            mask[y * w + x] = 255;
        }
    }
    for (uint32_t y = 10; y < 30; y++) {
        for (uint32_t x = 20; x < 40; x++) {
            mask[y * w + x] = 200;
        }
    }
    mask[15 * w + 25] = mask[15 * w + 26] = mask[16 * w + 25] = mask[16 * w + 26] = 0;
    CHECK(alloo_mask_islands(mask, w, h, 20, 1) == 1);
    CHECK(mask[3 * w + 3] == 0 && mask[20 * w + 30] == 255);
    mask_queue_size = 8;
    CHECK(alloo_mask_islands(mask, w, h, 10, 0) == 1);
    mask_queue_size = (size_t)1 << 20;
    CHECK(mask[15 * w + 25] == 255 && mask[0] == 0);
    CHECK(count_set(mask, sizeof mask) == 400);
}

static void test_paint_and_compose(void) {
    const uint32_t w = 40, h = 30;
    uint8_t edits[40 * 30] = { 0 };
    CHECK(alloo_mask_paint(edits, w, h, 5.0f, 5.0f, 30.0f, 5.0f, 2.0f, ALLOO_EDIT_ERASE) == ALLOO_MASK_OK);
    CHECK(edits[5 * w + 4] == ALLOO_EDIT_ERASE && edits[5 * w + 29] == ALLOO_EDIT_ERASE);
    CHECK(edits[5 * w + 34] == 0 && edits[10 * w + 15] == 0);
    CHECK(alloo_mask_paint(edits, w, h, -100.0f, -100.0f, 1000.0f, 1000.0f, 3.0f, ALLOO_EDIT_KEEP) == ALLOO_MASK_OK);
    CHECK(edits[20 * w + 20] == ALLOO_EDIT_KEEP);
    CHECK(alloo_mask_paint(edits, w, h, 500.0f, 500.0f, 600.0f, 600.0f, 3.0f, ALLOO_EDIT_KEEP) == ALLOO_MASK_OK);

    /* A half see-through pixel of purple over a blue backdrop comes out red. */
    uint8_t pixel[4] = { 128, 0, 128, 255 }, soft = 128, out[4];
    const uint8_t blue[3] = { 0, 0, 255 };
    CHECK(alloo_mask_compose(pixel, &soft, NULL, 1, 1, 0, 1, blue, 1, out) == ALLOO_MASK_OK);
    CHECK(out[0] == 255 && out[1] == 0 && out[2] <= 2 && out[3] == 128);
    uint8_t erase = ALLOO_EDIT_ERASE, keep = ALLOO_EDIT_KEEP;
    CHECK(alloo_mask_compose(pixel, &soft, &erase, 1, 1, 0, 1, NULL, 0, out) == ALLOO_MASK_OK && out[3] == 0);
    CHECK(alloo_mask_compose(pixel, &soft, &keep, 1, 1, 0, 1, NULL, 0, out) == ALLOO_MASK_OK);
    CHECK(out[3] == 255 && out[0] == 128);

    /* Preview: 4 x 2 down to 2 x 1; the left half is see-through, the right half white. */
    uint8_t rgba[4 * 2 * 4], mask[8] = { 0, 0, 255, 255, 0, 0, 255, 255 }, preview[8];
    memset(rgba, 255, sizeof rgba);
    CHECK(alloo_mask_preview(rgba, mask, NULL, 4, 2, NULL, 0, 2, 1, 0, 0, 2, 1, 0, preview) == ALLOO_MASK_OK);
    CHECK(preview[3] == 0 && preview[7] == 255 && preview[4] == 255);
    CHECK(alloo_mask_preview(rgba, mask, NULL, 4, 2, NULL, 0, 2, 1, 1, 0, 1, 1, 1, preview) == ALLOO_MASK_OK);
    CHECK(preview[3] == 255);
}

static void test_hostile(void) {
    uint8_t buffer[64] = { 0 }, colours[9];
    CHECK(alloo_mask_plain(NULL, 1, 1, 20.0f, 100.0f, buffer, colours) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_plain(buffer, 0, 1, 20.0f, 100.0f, buffer, colours) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_plain(buffer, 1, 0, 20.0f, 100.0f, buffer, colours) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_plain(buffer, 40000, 1, 20.0f, 100.0f, buffer, colours) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_plain(buffer, 6000, 6000, 20.0f, 100.0f, buffer, colours) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_plain(buffer, 0xffffffffu, 0xffffffffu, 20.0f, 100.0f, buffer, colours) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_plain(buffer, 2, 2, NAN, 100.0f, buffer + 16, colours) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_plain(buffer, 2, 2, 20.0f, -1.0f, buffer + 16, colours) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_guided(buffer, 2, 2, buffer, buffer, 0, 1e-3f) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_guided(buffer, 2, 2, buffer, buffer, 65, 1e-3f) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_guided(buffer, 2, 2, buffer, buffer, 1, 0.0f) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_guided(buffer, 2, 2, buffer, buffer, 1, INFINITY) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_morph(buffer, 2, 2, 65) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_morph(buffer, 2, 2, -65) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_morph(NULL, 2, 2, 1) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_islands(buffer, 0, 2, 4, 1) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_resize(buffer, 2, 2, buffer, 0, 2) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_paint(buffer, 2, 2, NAN, 0.0f, 1.0f, 1.0f, 1.0f, 1) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_paint(buffer, 2, 2, 0.0f, 0.0f, 1.0f, 1.0f, 0.0f, 1) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_paint(buffer, 2, 2, 0.0f, 0.0f, 1.0f, 1.0f, 1.0f, 3) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_paint(buffer, 2, 2, 1e30f, 0.0f, 1.0f, 1.0f, 1.0f, 1) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_compose(buffer, buffer, NULL, 2, 2, 2, 1, NULL, 0, buffer) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_compose(buffer, buffer, NULL, 2, 2, 1, 2, NULL, 0, buffer) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_compose(buffer, buffer, NULL, 2, 2, 0, 1, NULL, 1, buffer) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_compose(buffer, buffer, NULL, 2, 2, 0, 1, colours, 4, buffer) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_preview(buffer, buffer, NULL, 2, 2, NULL, 0, 3, 1, 0, 0, 1, 1, 0, buffer) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_preview(buffer, buffer, NULL, 2, 2, NULL, 0, 2, 2, 1, 0, 2, 1, 0, buffer) == ALLOO_MASK_EINVAL);
    CHECK(alloo_mask_preview(buffer, buffer, NULL, 2, 2, NULL, 0, 2, 2, 0, 0, 0, 1, 0, buffer) == ALLOO_MASK_EINVAL);

    /* Thin and tiny images work. */
    const uint32_t sizes[][2] = { { 1, 1 }, { 1, 37 }, { 37, 1 }, { 2, 2 }, { 3, 500 }, { 500, 3 } };
    for (size_t s = 0; s < sizeof sizes / sizeof sizes[0]; s++) {
        const uint32_t w = sizes[s][0], h = sizes[s][1];
        uint8_t *rgba = malloc((size_t)w * h * 4), *mask = malloc((size_t)w * h);
        for (size_t i = 0; i < (size_t)w * h; i++) {
            put(rgba, i, 200, 200, 200, 3);
        }
        const int found = alloo_mask_plain(rgba, w, h, 20.0f, 180.0f, mask, colours);
        CHECK(found == 1);
        CHECK(count_set(mask, (size_t)w * h) == 0);
        CHECK(alloo_mask_guided(rgba, w, h, mask, mask, 8, 1e-3f) == ALLOO_MASK_OK);
        CHECK(alloo_mask_morph(mask, w, h, 3) == ALLOO_MASK_OK);
        CHECK(alloo_mask_islands(mask, w, h, 5, 1) >= 0);
        CHECK(alloo_mask_resize(mask, w, h, mask, w, h) == ALLOO_MASK_OK);
        free(rgba);
        free(mask);
    }
}

/* Timing on a 12-megapixel photo, only when ALLOO_MASK_TIMING is set. */
static void time_large(void) {
    if (getenv("ALLOO_MASK_TIMING") == NULL) {
        return;
    }
    const uint32_t w = 4000, h = 3000;
    uint8_t *rgba = malloc((size_t)w * h * 4), *mask = malloc((size_t)w * h), *truth = malloc((size_t)w * h);
    uint8_t colours[9];
    const int grey[3] = { 200, 200, 205 };
    portrait(rgba, truth, w, h, grey, grey);
    clock_t start = clock();
    alloo_mask_plain(rgba, w, h, 20.0f, 180.0f, mask, colours);
    clock_t plain = clock();
    alloo_mask_guided(rgba, w, h, mask, mask, 12, 2e-3f);
    clock_t guided = clock();
    printf("12 MP: plain %.2f s, guided %.2f s\n", (double)(plain - start) / CLOCKS_PER_SEC,
           (double)(guided - plain) / CLOCKS_PER_SEC);
    free(rgba);
    free(mask);
    free(truth);
}

int main(void) {
    test_plain_portrait();
    test_edge_stop();
    test_enclosed_and_busy();
    test_guided();
    test_morphology();
    test_paint_and_compose();
    test_hostile();
    time_large();
    if (failures) {
        fprintf(stderr, "%d mask check(s) failed\n", failures);
        return 1;
    }
    printf("mask engine: all checks passed\n");
    return 0;
}
