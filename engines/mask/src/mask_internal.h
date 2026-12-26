#ifndef ALLOO_MASK_INTERNAL_H
#define ALLOO_MASK_INTERNAL_H

#include "alloo_mask.h"

#if defined(__wasm__)
#define mask_alloc(size) alloo_alloc(size)
#define mask_free(ptr) alloo_free(ptr)
#else
#include <stdlib.h>
#define mask_alloc(size) malloc(size)
#define mask_free(ptr) free(ptr)
#endif

/* True when width x height is an image this engine accepts. */
static inline int mask_size_ok(uint32_t width, uint32_t height) {
    return width > 0 && height > 0 && width <= ALLOO_MASK_MAX_SIDE &&
           height <= ALLOO_MASK_MAX_SIDE &&
           (uint64_t)width * height <= ALLOO_MASK_MAX_PIXELS;
}

/* Allocates count items of size bytes, or returns NULL (also on overflow). */
static inline void *mask_array(size_t count, size_t size) {
    if (count == 0 || size == 0 || count > (SIZE_MAX / 2) / size) {
        return NULL;
    }
    return mask_alloc(count * size);
}

/* Queue entries for a fill (4 bytes each); tests lower it to exercise the pending path. */
extern size_t mask_queue_size;

/* A breadth-first fill with a queue of bounded size. When the queue is full, newly reached
 * pixels are labelled `pending`; once the queue empties, the image is scanned for them and
 * they continue from there. Memory stays fixed however large the area is. */
typedef struct mask_flood mask_flood;
/* Decides whether the fill may step from pixel `from` (SIZE_MAX for a starting pixel) to
 * pixel `to`: 0 = no, 1 = yes and keep going, 2 = yes but stop there. */
typedef int (*mask_accept)(mask_flood *flood, size_t from, size_t to);

struct mask_flood {
    uint8_t *label;
    uint32_t width, height;
    uint32_t *queue;
    size_t capacity, head, tail;
    size_t count;      /* pixels taken in by the current fill */
    int overflowed;    /* the queue ran full during the current fill */
    int pending_left;  /* some pixels are still labelled pending */
    uint8_t done, pending;
    mask_accept accept;
    void *context;
};

int mask_flood_init(mask_flood *flood, uint8_t *label, uint32_t width, uint32_t height,
                    size_t capacity);
void mask_flood_release(mask_flood *flood);
/* Starts a new area: clears the queue and the count. */
void mask_flood_reset(mask_flood *flood);
/* Takes in pixel `index` (already accepted) with the given accept result. */
void mask_flood_take(mask_flood *flood, size_t index, int how);
/* Runs the fill until every reachable pixel has been taken in. */
void mask_flood_run(mask_flood *flood);

#endif
