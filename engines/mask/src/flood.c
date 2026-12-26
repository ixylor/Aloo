#include "mask_internal.h"

/* Queue entries with this bit set were taken in but do not spread. Pixel indexes stay below
 * ALLOO_MASK_MAX_PIXELS, so the bit is free. */
#define STOP_BIT 0x80000000u

size_t mask_queue_size = (size_t)1 << 20;

int mask_flood_init(mask_flood *flood, uint8_t *label, uint32_t width, uint32_t height,
                    size_t capacity) {
    const size_t pixels = (size_t)width * height;
    if (capacity > pixels) {
        capacity = pixels;
    }
    *flood = (mask_flood){ .label = label, .width = width, .height = height };
    flood->queue = mask_array(capacity, sizeof *flood->queue);
    if (flood->queue == NULL) {
        return ALLOO_MASK_ENOMEM;
    }
    flood->capacity = capacity;
    return ALLOO_MASK_OK;
}

void mask_flood_release(mask_flood *flood) {
    mask_free(flood->queue);
    flood->queue = NULL;
}

void mask_flood_reset(mask_flood *flood) {
    flood->head = flood->tail = flood->count = 0;
    flood->overflowed = flood->pending_left = 0;
}

void mask_flood_take(mask_flood *flood, size_t index, int how) {
    flood->count++;
    if (flood->tail - flood->head < flood->capacity) {
        flood->label[index] = flood->done;
        flood->queue[flood->tail % flood->capacity] = (uint32_t)index | (how == 2 ? STOP_BIT : 0);
        flood->tail++;
    } else if (how == 2) {
        flood->label[index] = flood->done;
        flood->overflowed = 1;
    } else {
        flood->label[index] = flood->pending;
        flood->overflowed = 1;
        flood->pending_left = 1;
    }
}

static void spread(mask_flood *flood, size_t from, size_t to) {
    const int how = flood->accept(flood, from, to);
    if (how) {
        mask_flood_take(flood, to, how);
    }
}

void mask_flood_run(mask_flood *flood) {
    const uint32_t width = flood->width;
    const size_t pixels = (size_t)width * flood->height;
    for (;;) {
        while (flood->head < flood->tail) {
            const uint32_t entry = flood->queue[flood->head % flood->capacity];
            flood->head++;
            if (entry & STOP_BIT) {
                continue;
            }
            const size_t index = entry;
            const uint32_t x = (uint32_t)(index % width);
            if (x > 0) {
                spread(flood, index, index - 1);
            }
            if (x + 1 < width) {
                spread(flood, index, index + 1);
            }
            if (index >= width) {
                spread(flood, index, index - width);
            }
            if (index + width < pixels) {
                spread(flood, index, index + width);
            }
        }
        if (!flood->pending_left) {
            return;
        }
        flood->pending_left = 0;
        for (size_t index = 0; index < pixels; index++) {
            if (flood->label[index] != flood->pending) {
                continue;
            }
            if (flood->tail - flood->head >= flood->capacity) {
                flood->pending_left = 1;
                break;
            }
            flood->label[index] = flood->done;
            flood->queue[flood->tail % flood->capacity] = (uint32_t)index;
            flood->tail++;
        }
    }
}

#if defined(__wasm__)
/* The freestanding build has no C library; the compiler may still call these. */
__attribute__((no_builtin)) void *memset(void *destination, int value, size_t length) {
    uint8_t *out = destination;
    for (size_t i = 0; i < length; i++) {
        out[i] = (uint8_t)value;
    }
    return destination;
}

__attribute__((no_builtin)) void *memcpy(void *restrict destination, const void *restrict source,
                                         size_t length) {
    uint8_t *out = destination;
    const uint8_t *in = source;
    for (size_t i = 0; i < length; i++) {
        out[i] = in[i];
    }
    return destination;
}

__attribute__((no_builtin)) void *memmove(void *destination, const void *source, size_t length) {
    uint8_t *out = destination;
    const uint8_t *in = source;
    if (out < in) {
        for (size_t i = 0; i < length; i++) {
            out[i] = in[i];
        }
    } else {
        for (size_t i = length; i > 0; i--) {
            out[i - 1] = in[i - 1];
        }
    }
    return destination;
}
#endif
