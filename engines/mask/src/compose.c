#include "mask_internal.h"

static inline uint32_t final_alpha(const uint8_t *soft, const uint8_t *edits, size_t index) {
    if (edits != NULL) {
        if (edits[index] == ALLOO_EDIT_KEEP) {
            return 255;
        }
        if (edits[index] == ALLOO_EDIT_ERASE) {
            return 0;
        }
    }
    return soft != NULL ? soft[index] : 255;
}

/* Colour of one cut-out pixel. A partly see-through edge pixel is a mix of the subject and
 * the background; with the background colour known, the mix is undone so the edge does not
 * keep a rim of the old background. */
static void cut_pixel(const uint8_t *pixel, uint32_t alpha, const uint8_t *colours, uint32_t count,
                      uint8_t *out) {
    out[0] = pixel[0];
    out[1] = pixel[1];
    out[2] = pixel[2];
    out[3] = (uint8_t)alpha;
    if (count == 0 || alpha == 0 || alpha == 255) {
        return;
    }
    const uint8_t *background = colours;
    int32_t best = INT32_MAX;
    for (uint32_t i = 0; i < count; i++) {
        int32_t distance = 0;
        for (int c = 0; c < 3; c++) {
            const int32_t d = (int32_t)pixel[c] - colours[3 * i + c];
            distance += d * d;
        }
        if (distance < best) {
            best = distance;
            background = colours + 3 * i;
        }
    }
    /* Below about 15% the colour is mostly guesswork; use 15% for the sum instead. */
    const int32_t weight = alpha < 38 ? 38 : (int32_t)alpha;
    for (int c = 0; c < 3; c++) {
        const int32_t value = ((int32_t)pixel[c] * 255 - (255 - weight) * background[c] + weight / 2) / weight;
        out[c] = (uint8_t)(value < 0 ? 0 : value > 255 ? 255 : value);
    }
}

int alloo_mask_compose(const uint8_t *rgba, const uint8_t *soft, const uint8_t *edits,
                       uint32_t width, uint32_t height, uint32_t row, uint32_t rows,
                       const uint8_t *colours, uint32_t count, uint8_t *out) {
    if (rgba == NULL || out == NULL || !mask_size_ok(width, height) || rows == 0 ||
        row >= height || rows > height - row || count > ALLOO_MASK_MAX_COLOURS ||
        (count > 0 && colours == NULL)) {
        return ALLOO_MASK_EINVAL;
    }
    for (uint32_t y = row; y < row + rows; y++) {
        for (uint32_t x = 0; x < width; x++) {
            const size_t index = (size_t)y * width + x;
            cut_pixel(rgba + index * 4, final_alpha(soft, edits, index), colours, count,
                      out + ((size_t)(y - row) * width + x) * 4);
        }
    }
    return ALLOO_MASK_OK;
}

int alloo_mask_preview(const uint8_t *rgba, const uint8_t *soft, const uint8_t *edits,
                       uint32_t width, uint32_t height, const uint8_t *colours, uint32_t count,
                       uint32_t preview_width, uint32_t preview_height, uint32_t x, uint32_t y,
                       uint32_t w, uint32_t h, int original, uint8_t *out) {
    if (rgba == NULL || out == NULL || !mask_size_ok(width, height) ||
        !mask_size_ok(preview_width, preview_height) || preview_width > width ||
        preview_height > height || w == 0 || h == 0 || x >= preview_width ||
        w > preview_width - x || y >= preview_height || h > preview_height - y ||
        count > ALLOO_MASK_MAX_COLOURS || (count > 0 && colours == NULL)) {
        return ALLOO_MASK_EINVAL;
    }
    for (uint32_t py = y; py < y + h; py++) {
        const uint32_t top = (uint32_t)((uint64_t)py * height / preview_height);
        uint32_t bottom = (uint32_t)((uint64_t)(py + 1) * height / preview_height);
        bottom = bottom > top ? bottom : top + 1;
        const uint32_t steps_y = bottom - top < 4 ? bottom - top : 4;
        for (uint32_t px = x; px < x + w; px++) {
            const uint32_t left = (uint32_t)((uint64_t)px * width / preview_width);
            uint32_t right = (uint32_t)((uint64_t)(px + 1) * width / preview_width);
            right = right > left ? right : left + 1;
            const uint32_t steps_x = right - left < 4 ? right - left : 4;
            uint32_t sum[4] = { 0, 0, 0, 0 };
            for (uint32_t sy = 0; sy < steps_y; sy++) {
                const uint32_t source_y = top + (bottom - top) * sy / steps_y;
                for (uint32_t sx = 0; sx < steps_x; sx++) {
                    const uint32_t source_x = left + (right - left) * sx / steps_x;
                    const size_t index = (size_t)source_y * width + source_x;
                    uint8_t pixel[4];
                    if (original) {
                        pixel[0] = rgba[index * 4];
                        pixel[1] = rgba[index * 4 + 1];
                        pixel[2] = rgba[index * 4 + 2];
                        pixel[3] = 255;
                    } else {
                        cut_pixel(rgba + index * 4, final_alpha(soft, edits, index), colours, count, pixel);
                    }
                    /* Average with alpha weights so see-through pixels do not darken edges. */
                    for (int c = 0; c < 3; c++) {
                        sum[c] += (uint32_t)pixel[c] * pixel[3];
                    }
                    sum[3] += pixel[3];
                }
            }
            uint8_t *target = out + ((size_t)(py - y) * w + (px - x)) * 4;
            const uint32_t samples = steps_x * steps_y;
            for (int c = 0; c < 3; c++) {
                target[c] = (uint8_t)(sum[3] ? (sum[c] + sum[3] / 2) / sum[3] : 0);
            }
            target[3] = (uint8_t)((sum[3] + samples / 2) / samples);
        }
    }
    return ALLOO_MASK_OK;
}
