#include "mask_internal.h"

/* The guided filter works on strips of rows. Each strip of `body` output rows reads 2 * radius
 * rows above and below it, so memory stays at a few strips of floats whatever the image size,
 * and the output may overwrite the input: a strip is written only after the next one is read. */

enum { PLAIN = 0, SQUARE = 1, PRODUCT = 2 };

typedef struct {
    uint32_t width, height, radius;
    uint32_t first;  /* image row held in row 0 of every strip buffer */
    double *columns; /* running column sums, one per column */
    float *across;   /* sums along each row */
} box_context;

static inline float *row_of(float *buffer, const box_context *box, uint32_t row) {
    return buffer + (size_t)(row - box->first) * box->width;
}

/* Mean of f(a, b) over the (2r+1) x (2r+1) window around each pixel of rows [top, bottom),
 * clipped to the image. Reads rows [top - r, bottom + r) of a and b. */
static void box_mean(box_context *box, float *a, float *b, int mode, uint32_t top, uint32_t bottom,
                     float *out) {
    const uint32_t width = box->width, radius = box->radius;
    const uint32_t from = top > radius ? top - radius : 0;
    const uint32_t to = bottom + radius < box->height ? bottom + radius : box->height;

    for (uint32_t y = from; y < to; y++) {
        const float *pa = row_of(a, box, y), *pb = row_of(b, box, y);
        float *sums = row_of(box->across, box, y);
        double running = 0.0;
        uint32_t entered = 0;
        for (uint32_t x = 0; x < width + radius; x++) {
            if (entered < width) {
                const float v = pa[entered];
                running += mode == PLAIN ? v : mode == SQUARE ? v * v : v * pb[entered];
                entered++;
            }
            if (x >= radius) {
                const uint32_t centre = x - radius;
                if (centre >= radius + 1) {
                    const uint32_t left = centre - radius - 1;
                    const float v = pa[left];
                    running -= mode == PLAIN ? v : mode == SQUARE ? v * v : v * pb[left];
                }
                sums[centre] = (float)running;
            }
        }
    }

    for (uint32_t x = 0; x < width; x++) {
        box->columns[x] = 0.0;
    }
    uint32_t added = from;
    uint32_t removed = from;
    for (uint32_t y = top; y < bottom; y++) {
        const uint32_t high = y + radius + 1 < box->height ? y + radius + 1 : box->height;
        const uint32_t low = y > radius ? y - radius : 0;
        for (; added < high; added++) {
            const float *sums = row_of(box->across, box, added);
            for (uint32_t x = 0; x < width; x++) {
                box->columns[x] += sums[x];
            }
        }
        for (; removed < low; removed++) {
            const float *sums = row_of(box->across, box, removed);
            for (uint32_t x = 0; x < width; x++) {
                box->columns[x] -= sums[x];
            }
        }
        const uint32_t rows = high - low;
        float *target = row_of(out, box, y);
        for (uint32_t x = 0; x < width; x++) {
            const uint32_t left = x > radius ? x - radius : 0;
            const uint32_t right = x + radius + 1 < width ? x + radius + 1 : width;
            target[x] = (float)(box->columns[x] / (double)((right - left) * rows));
        }
    }
}

int alloo_mask_guided(const uint8_t *rgba, uint32_t width, uint32_t height, const uint8_t *mask,
                      uint8_t *out, uint32_t radius, float eps) {
    if (rgba == NULL || mask == NULL || out == NULL || !mask_size_ok(width, height) ||
        radius == 0 || radius > ALLOO_MASK_MAX_RADIUS || !(eps > 0.0f && eps <= 1.0f)) {
        return ALLOO_MASK_EINVAL;
    }
    /* Output rows per strip: at least 2 * radius (so the delayed write is safe) and about
     * a million values per buffer when the image is narrow. */
    uint32_t body = (uint32_t)((1u << 20) / width);
    if (body < 2 * radius) {
        body = 2 * radius;
    }
    if (body < 16) {
        body = 16;
    }
    if (body > height) {
        body = height;
    }
    uint32_t span = body + 4 * radius;
    if (span > height) {
        span = height;
    }
    const size_t values = (size_t)span * width;

    enum { GUIDE, INPUT, ACROSS, MEAN_I, MEAN_P, MEAN_II, MEAN_IP, BUFFERS };
    float *buffers[BUFFERS] = { 0 };
    double *columns = mask_array(width, sizeof *columns);
    uint8_t *held = mask_array((size_t)body * width, 1);
    int status = columns != NULL && held != NULL ? ALLOO_MASK_OK : ALLOO_MASK_ENOMEM;
    for (int i = 0; i < BUFFERS && status == ALLOO_MASK_OK; i++) {
        buffers[i] = mask_array(values, sizeof(float));
        if (buffers[i] == NULL) {
            status = ALLOO_MASK_ENOMEM;
        }
    }

    uint32_t held_top = 0, held_rows = 0;
    for (uint32_t top = 0; top < height && status == ALLOO_MASK_OK; top += body) {
        const uint32_t bottom = top + body < height ? top + body : height;
        const uint32_t first = top > 2 * radius ? top - 2 * radius : 0;
        const uint32_t last = bottom + 2 * radius < height ? bottom + 2 * radius : height;
        box_context box = { width, height, radius, first, columns, buffers[ACROSS] };

        for (uint32_t y = first; y < last; y++) {
            float *guide = row_of(buffers[GUIDE], &box, y), *input = row_of(buffers[INPUT], &box, y);
            const uint8_t *pixel = rgba + (size_t)y * width * 4;
            const uint8_t *alpha = mask + (size_t)y * width;
            for (uint32_t x = 0; x < width; x++) {
                guide[x] = (0.299f * pixel[4 * x] + 0.587f * pixel[4 * x + 1] + 0.114f * pixel[4 * x + 2]) / 255.0f;
                input[x] = alpha[x] / 255.0f;
            }
        }
        /* The previous strip can be written now: nothing above `first` is read again. */
        for (uint32_t y = 0; y < held_rows; y++) {
            for (uint32_t x = 0; x < width; x++) {
                out[(size_t)(held_top + y) * width + x] = held[(size_t)y * width + x];
            }
        }

        /* a and b are needed one radius around the output rows. */
        const uint32_t near_top = top > radius ? top - radius : 0;
        const uint32_t near_bottom = bottom + radius < height ? bottom + radius : height;
        box_mean(&box, buffers[GUIDE], buffers[GUIDE], PLAIN, near_top, near_bottom, buffers[MEAN_I]);
        box_mean(&box, buffers[INPUT], buffers[INPUT], PLAIN, near_top, near_bottom, buffers[MEAN_P]);
        box_mean(&box, buffers[GUIDE], buffers[GUIDE], SQUARE, near_top, near_bottom, buffers[MEAN_II]);
        box_mean(&box, buffers[GUIDE], buffers[INPUT], PRODUCT, near_top, near_bottom, buffers[MEAN_IP]);
        for (uint32_t y = near_top; y < near_bottom; y++) {
            const float *mi = row_of(buffers[MEAN_I], &box, y), *mp = row_of(buffers[MEAN_P], &box, y);
            float *a = row_of(buffers[MEAN_II], &box, y), *b = row_of(buffers[MEAN_IP], &box, y);
            for (uint32_t x = 0; x < width; x++) {
                float variance = a[x] - mi[x] * mi[x];
                variance = variance > 0.0f ? variance : 0.0f;
                const float slope = (b[x] - mi[x] * mp[x]) / (variance + eps);
                a[x] = slope;
                b[x] = mp[x] - slope * mi[x];
            }
        }
        box_mean(&box, buffers[MEAN_II], buffers[MEAN_II], PLAIN, top, bottom, buffers[MEAN_I]);
        box_mean(&box, buffers[MEAN_IP], buffers[MEAN_IP], PLAIN, top, bottom, buffers[MEAN_P]);
        for (uint32_t y = top; y < bottom; y++) {
            const float *a = row_of(buffers[MEAN_I], &box, y), *b = row_of(buffers[MEAN_P], &box, y);
            const float *guide = row_of(buffers[GUIDE], &box, y);
            uint8_t *target = held + (size_t)(y - top) * width;
            for (uint32_t x = 0; x < width; x++) {
                const float q = a[x] * guide[x] + b[x];
                target[x] = q <= 0.0f ? 0 : q >= 1.0f ? 255 : (uint8_t)(q * 255.0f + 0.5f);
            }
        }
        held_top = top;
        held_rows = bottom - top;
    }
    if (status == ALLOO_MASK_OK) {
        for (uint32_t y = 0; y < held_rows; y++) {
            for (uint32_t x = 0; x < width; x++) {
                out[(size_t)(held_top + y) * width + x] = held[(size_t)y * width + x];
            }
        }
    }

    for (int i = 0; i < BUFFERS; i++) {
        mask_free(buffers[i]);
    }
    mask_free(columns);
    mask_free(held);
    return status;
}
