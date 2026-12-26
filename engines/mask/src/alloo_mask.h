#ifndef ALLOO_MASK_H
#define ALLOO_MASK_H

/* Masks for cutting a subject out of a photo.
 *
 * Images are RGBA, 4 bytes per pixel, rows top to bottom, no padding. A mask has one byte per
 * pixel: 255 = subject (kept), 0 = background (removed), values between are partly see-through.
 * Every function checks its sizes first and returns a negative ALLOO_MASK_E* value for input
 * it cannot handle. Work buffers are sized from the image (at most a few rows of floats, or a
 * bounded queue) and freed before returning. */

#include <stddef.h>
#include <stdint.h>

#if defined(__wasm__)
#define ALLOO_EXPORT(name) __attribute__((export_name(#name)))
#else
#define ALLOO_EXPORT(name)
#endif

enum {
    ALLOO_MASK_MAX_PIXELS = 32000000,
    ALLOO_MASK_MAX_SIDE = 32768,
    ALLOO_MASK_MAX_RADIUS = 64,
    ALLOO_MASK_MAX_COLOURS = 3,
};

enum {
    ALLOO_MASK_OK = 0,
    ALLOO_MASK_EINVAL = -1, /* missing buffer, bad size or parameter */
    ALLOO_MASK_ENOMEM = -2, /* a work buffer could not be allocated */
};

/* Edit values for alloo_mask_paint and the compose functions. */
enum { ALLOO_EDIT_NONE = 0, ALLOO_EDIT_KEEP = 1, ALLOO_EDIT_ERASE = 2 };

/* Finds a plain background: groups the colours along the image border (up to 3, in Lab),
 * then fills inward from the border through pixels within `tolerance` (Lab distance) of one
 * of them. The fill does not cross strong edges (Sobel strength above `edge`), so a subject
 * that touches a similar colour is not eaten. Large regions of the same colour that are
 * enclosed by the subject are removed too. Writes a hard mask (0 or 255).
 * `colours` receives the background colours found, 3 bytes (RGB) each.
 * Returns how many colours were found (1 to 3), 0 when the border has no plain colour (the
 * mask is then all 255), or a negative error. */
ALLOO_EXPORT(alloo_mask_plain)
int alloo_mask_plain(const uint8_t *rgba, uint32_t width, uint32_t height, float tolerance,
                     float edge, uint8_t *mask, uint8_t *colours);

/* Guided filter (He, Sun and Tang): turns a hard or blocky mask into a soft one that follows
 * the edges of the photo. Box filters make it O(pixels) for any radius. Works on strips of
 * rows, so `out` may be the same buffer as `mask`. `eps` is on a 0..1 scale (1e-4 to 1e-1). */
ALLOO_EXPORT(alloo_mask_guided)
int alloo_mask_guided(const uint8_t *rgba, uint32_t width, uint32_t height, const uint8_t *mask,
                      uint8_t *out, uint32_t radius, float eps);

/* Grows (radius > 0) or shrinks (radius < 0) the subject by a square of |radius| pixels.
 * The mask is made hard first (128 and above is subject). */
ALLOO_EXPORT(alloo_mask_morph)
int alloo_mask_morph(uint8_t *mask, uint32_t width, uint32_t height, int32_t radius);

/* Removes connected areas (4-neighbours) smaller than `min_area` pixels. With subject = 1,
 * small subject specks become background; with subject = 0, small holes are filled.
 * The mask is made hard first. Returns how many areas were removed. */
ALLOO_EXPORT(alloo_mask_islands)
int alloo_mask_islands(uint8_t *mask, uint32_t width, uint32_t height, uint32_t min_area,
                       int subject);

/* Smooth (bilinear) resize of a mask, for masks made at a lower resolution. */
ALLOO_EXPORT(alloo_mask_resize)
int alloo_mask_resize(const uint8_t *source, uint32_t source_width, uint32_t source_height,
                      uint8_t *out, uint32_t width, uint32_t height);

/* Paints a round brush stroke from (x0, y0) to (x1, y1) with `value` (ALLOO_EDIT_*). */
ALLOO_EXPORT(alloo_mask_paint)
int alloo_mask_paint(uint8_t *edits, uint32_t width, uint32_t height, float x0, float y0,
                     float x1, float y1, float radius, uint8_t value);

/* Writes `rows` rows starting at `row` of the cut-out (RGBA, straight alpha) to `out`.
 * The alpha is `soft` with the brush `edits` (may be NULL) on top. With background colours
 * (count 1 to 3), the background colour is taken out of partly see-through edge pixels. */
ALLOO_EXPORT(alloo_mask_compose)
int alloo_mask_compose(const uint8_t *rgba, const uint8_t *soft, const uint8_t *edits,
                       uint32_t width, uint32_t height, uint32_t row, uint32_t rows,
                       const uint8_t *colours, uint32_t count, uint8_t *out);

/* A small copy of the cut-out (or of the original with `original` = 1) for the screen, sized
 * preview_width x preview_height. Only the rectangle (x, y, w, h) of the preview is written,
 * to `out` (w * h * 4 bytes). Each preview pixel averages up to 4 x 4 samples. */
ALLOO_EXPORT(alloo_mask_preview)
int alloo_mask_preview(const uint8_t *rgba, const uint8_t *soft, const uint8_t *edits,
                       uint32_t width, uint32_t height, const uint8_t *colours, uint32_t count,
                       uint32_t preview_width, uint32_t preview_height, uint32_t x, uint32_t y,
                       uint32_t w, uint32_t h, int original, uint8_t *out);

#if defined(__wasm__)
ALLOO_EXPORT(alloo_alloc)
void *alloo_alloc(size_t size);
ALLOO_EXPORT(alloo_free)
void alloo_free(void *ptr);
#endif

#undef ALLOO_EXPORT

#endif
