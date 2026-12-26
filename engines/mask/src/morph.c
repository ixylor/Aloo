#include "mask_internal.h"

/* One direction of a square grow or shrink: a pixel becomes subject when any (grow) or all
 * (shrink) pixels within `radius` along the line are subject. Lines are `length` long and
 * `stride` apart in memory; `line` holds a copy of the current line. */
static void morph_rows(uint8_t *mask, uint32_t width, uint32_t height, uint32_t radius, int grow,
                       uint8_t *line) {
    for (uint32_t y = 0; y < height; y++) {
        uint8_t *row = mask + (size_t)y * width;
        for (uint32_t x = 0; x < width; x++) {
            line[x] = row[x];
        }
        uint32_t count = 0, entered = 0;
        for (uint32_t x = 0; x < width + radius; x++) {
            if (entered < width) {
                count += line[entered] != 0;
                entered++;
            }
            if (x < radius) {
                continue;
            }
            const uint32_t centre = x - radius;
            if (centre >= radius + 1) {
                count -= line[centre - radius - 1] != 0;
            }
            const uint32_t left = centre > radius ? centre - radius : 0;
            const uint32_t right = centre + radius + 1 < width ? centre + radius + 1 : width;
            row[centre] = (grow ? count > 0 : count == right - left) ? 255 : 0;
        }
    }
}

/* The same down the columns, a row at a time: `counts` holds the subject count of the window
 * in each column and `saved` the original values of the last radius + 1 rows. */
static void morph_columns(uint8_t *mask, uint32_t width, uint32_t height, uint32_t radius, int grow,
                          uint32_t *counts, uint8_t *saved) {
    for (uint32_t x = 0; x < width; x++) {
        counts[x] = 0;
    }
    for (uint32_t y = 0; y <= radius && y < height; y++) {
        for (uint32_t x = 0; x < width; x++) {
            counts[x] += mask[(size_t)y * width + x] != 0;
        }
    }
    for (uint32_t y = 0; y < height; y++) {
        if (y >= 1 && y + radius < height) {
            const uint8_t *entering = mask + (size_t)(y + radius) * width;
            for (uint32_t x = 0; x < width; x++) {
                counts[x] += entering[x] != 0;
            }
        }
        if (y >= radius + 1) {
            const uint8_t *leaving = saved + (size_t)((y - radius - 1) % (radius + 1)) * width;
            for (uint32_t x = 0; x < width; x++) {
                counts[x] -= leaving[x] != 0;
            }
        }
        uint8_t *row = mask + (size_t)y * width;
        uint8_t *keep = saved + (size_t)(y % (radius + 1)) * width;
        const uint32_t top = y > radius ? y - radius : 0;
        const uint32_t bottom = y + radius + 1 < height ? y + radius + 1 : height;
        for (uint32_t x = 0; x < width; x++) {
            keep[x] = row[x];
            row[x] = (grow ? counts[x] > 0 : counts[x] == bottom - top) ? 255 : 0;
        }
    }
}

int alloo_mask_morph(uint8_t *mask, uint32_t width, uint32_t height, int32_t radius) {
    if (mask == NULL || !mask_size_ok(width, height) || radius < -ALLOO_MASK_MAX_RADIUS ||
        radius > ALLOO_MASK_MAX_RADIUS) {
        return ALLOO_MASK_EINVAL;
    }
    const size_t pixels = (size_t)width * height;
    for (size_t i = 0; i < pixels; i++) {
        mask[i] = mask[i] >= 128 ? 255 : 0;
    }
    if (radius == 0) {
        return ALLOO_MASK_OK;
    }
    const int grow = radius > 0;
    const uint32_t size = (uint32_t)(grow ? radius : -radius);
    uint8_t *line = mask_array(width, 1);
    uint32_t *counts = mask_array(width, sizeof *counts);
    uint8_t *saved = mask_array((size_t)(size + 1) * width, 1);
    int status = ALLOO_MASK_ENOMEM;
    if (line != NULL && counts != NULL && saved != NULL) {
        morph_rows(mask, width, height, size, grow, line);
        morph_columns(mask, width, height, size, grow, counts, saved);
        status = ALLOO_MASK_OK;
    }
    mask_free(line);
    mask_free(counts);
    mask_free(saved);
    return status;
}

enum { KEPT = 100, WAITING = 101 };

typedef struct {
    uint8_t value;
} island_context;

static int accept_island(mask_flood *flood, size_t from, size_t to) {
    (void)from;
    const island_context *context = flood->context;
    return flood->label[to] == context->value ? 1 : 0;
}

int alloo_mask_islands(uint8_t *mask, uint32_t width, uint32_t height, uint32_t min_area,
                       int subject) {
    if (mask == NULL || !mask_size_ok(width, height) || min_area > ALLOO_MASK_MAX_PIXELS) {
        return ALLOO_MASK_EINVAL;
    }
    const size_t pixels = (size_t)width * height;
    for (size_t i = 0; i < pixels; i++) {
        mask[i] = mask[i] >= 128 ? 255 : 0;
    }
    if (min_area <= 1) {
        return 0;
    }
    island_context context = { subject ? 255 : 0 };
    const uint8_t other = subject ? 0 : 255;
    mask_flood flood;
    const size_t capacity = (size_t)min_area + 1 > mask_queue_size ? (size_t)min_area + 1 : mask_queue_size;
    const int status = mask_flood_init(&flood, mask, width, height, capacity);
    if (status != ALLOO_MASK_OK) {
        return status;
    }
    flood.done = KEPT;
    flood.pending = WAITING;
    flood.context = &context;
    flood.accept = accept_island;

    int removed = 0;
    for (size_t i = 0; i < pixels; i++) {
        if (mask[i] != context.value) {
            continue;
        }
        mask_flood_reset(&flood);
        mask_flood_take(&flood, i, 1);
        mask_flood_run(&flood);
        if (!flood.overflowed && flood.tail <= flood.capacity && flood.count < min_area) {
            for (size_t j = 0; j < flood.tail; j++) {
                mask[flood.queue[j] & 0x7fffffffu] = other;
            }
            removed++;
        }
    }
    mask_flood_release(&flood);
    for (size_t i = 0; i < pixels; i++) {
        if (mask[i] == KEPT) {
            mask[i] = context.value;
        }
    }
    return removed;
}

int alloo_mask_resize(const uint8_t *source, uint32_t source_width, uint32_t source_height,
                      uint8_t *out, uint32_t width, uint32_t height) {
    if (source == NULL || out == NULL || !mask_size_ok(source_width, source_height) ||
        !mask_size_ok(width, height)) {
        return ALLOO_MASK_EINVAL;
    }
    const float scale_x = (float)source_width / (float)width;
    const float scale_y = (float)source_height / (float)height;
    for (uint32_t y = 0; y < height; y++) {
        float sy = ((float)y + 0.5f) * scale_y - 0.5f;
        sy = sy < 0.0f ? 0.0f : sy;
        uint32_t y0 = (uint32_t)sy;
        if (y0 >= source_height) {
            y0 = source_height - 1;
        }
        const uint32_t y1 = y0 + 1 < source_height ? y0 + 1 : y0;
        const float fy = sy - (float)y0 > 1.0f ? 1.0f : sy - (float)y0;
        const uint8_t *top = source + (size_t)y0 * source_width;
        const uint8_t *bottom = source + (size_t)y1 * source_width;
        for (uint32_t x = 0; x < width; x++) {
            float sx = ((float)x + 0.5f) * scale_x - 0.5f;
            sx = sx < 0.0f ? 0.0f : sx;
            uint32_t x0 = (uint32_t)sx;
            if (x0 >= source_width) {
                x0 = source_width - 1;
            }
            const uint32_t x1 = x0 + 1 < source_width ? x0 + 1 : x0;
            const float fx = sx - (float)x0 > 1.0f ? 1.0f : sx - (float)x0;
            const float upper = top[x0] + (top[x1] - top[x0]) * fx;
            const float lower = bottom[x0] + (bottom[x1] - bottom[x0]) * fx;
            const float value = upper + (lower - upper) * fy;
            out[(size_t)y * width + x] = value <= 0.0f ? 0 : value >= 255.0f ? 255 : (uint8_t)(value + 0.5f);
        }
    }
    return ALLOO_MASK_OK;
}

int alloo_mask_paint(uint8_t *edits, uint32_t width, uint32_t height, float x0, float y0,
                     float x1, float y1, float radius, uint8_t value) {
    const float limit = (float)ALLOO_MASK_MAX_SIDE * 2.0f;
    if (edits == NULL || !mask_size_ok(width, height) || value > ALLOO_EDIT_ERASE ||
        !(radius > 0.0f && radius <= 4096.0f) || !(x0 > -limit && x0 < limit) ||
        !(y0 > -limit && y0 < limit) || !(x1 > -limit && x1 < limit) || !(y1 > -limit && y1 < limit)) {
        return ALLOO_MASK_EINVAL;
    }
    float left = (x0 < x1 ? x0 : x1) - radius, right = (x0 > x1 ? x0 : x1) + radius;
    float top = (y0 < y1 ? y0 : y1) - radius, bottom = (y0 > y1 ? y0 : y1) + radius;
    if (right < 0.0f || bottom < 0.0f || left >= (float)width || top >= (float)height) {
        return ALLOO_MASK_OK;
    }
    const uint32_t from_x = left > 0.0f ? (uint32_t)left : 0;
    const uint32_t from_y = top > 0.0f ? (uint32_t)top : 0;
    const uint32_t to_x = right < (float)(width - 1) ? (uint32_t)right : width - 1;
    const uint32_t to_y = bottom < (float)(height - 1) ? (uint32_t)bottom : height - 1;
    const float dx = x1 - x0, dy = y1 - y0, length2 = dx * dx + dy * dy;
    const float radius2 = radius * radius;
    for (uint32_t y = from_y; y <= to_y; y++) {
        for (uint32_t x = from_x; x <= to_x; x++) {
            const float px = (float)x + 0.5f - x0, py = (float)y + 0.5f - y0;
            float t = length2 > 0.0f ? (px * dx + py * dy) / length2 : 0.0f;
            t = t < 0.0f ? 0.0f : t > 1.0f ? 1.0f : t;
            const float ex = px - t * dx, ey = py - t * dy;
            if (ex * ex + ey * ey <= radius2) {
                edits[(size_t)y * width + x] = value;
            }
        }
    }
    return ALLOO_MASK_OK;
}
