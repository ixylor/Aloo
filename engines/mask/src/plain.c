#include "mask_internal.h"

/* sRGB byte to linear light. */
static const float srgb_linear[256] = {
    0.0000000f, 0.00030352698f, 0.00060705397f, 0.00091058095f, 0.0012141079f, 0.0015176349f, 0.0018211619f, 0.0021246889f,
    0.0024282159f, 0.0027317429f, 0.0030352698f, 0.0033465358f, 0.0036765073f, 0.0040247170f, 0.0043914420f, 0.0047769535f,
    0.0051815167f, 0.0056053916f, 0.0060488330f, 0.0065120908f, 0.0069954102f, 0.0074990320f, 0.0080231930f, 0.0085681256f,
    0.0091340587f, 0.0097212173f, 0.010329823f, 0.010960094f, 0.011612245f, 0.012286488f, 0.012983032f, 0.013702083f,
    0.014443844f, 0.015208514f, 0.015996293f, 0.016807376f, 0.017641954f, 0.018500220f, 0.019382361f, 0.020288563f,
    0.021219010f, 0.022173885f, 0.023153366f, 0.024157632f, 0.025186860f, 0.026241222f, 0.027320892f, 0.028426040f,
    0.029556834f, 0.030713444f, 0.031896033f, 0.033104767f, 0.034339807f, 0.035601315f, 0.036889450f, 0.038204372f,
    0.039546235f, 0.040915197f, 0.042311411f, 0.043735029f, 0.045186204f, 0.046665086f, 0.048171824f, 0.049706566f,
    0.051269458f, 0.052860647f, 0.054480276f, 0.056128490f, 0.057805430f, 0.059511238f, 0.061246054f, 0.063010018f,
    0.064803267f, 0.066625939f, 0.068478170f, 0.070360096f, 0.072271851f, 0.074213568f, 0.076185381f, 0.078187422f,
    0.080219820f, 0.082282707f, 0.084376212f, 0.086500462f, 0.088655586f, 0.090841711f, 0.093058963f, 0.095307467f,
    0.097587347f, 0.099898728f, 0.10224173f, 0.10461648f, 0.10702310f, 0.10946171f, 0.11193243f, 0.11443537f,
    0.11697067f, 0.11953843f, 0.12213877f, 0.12477182f, 0.12743768f, 0.13013648f, 0.13286832f, 0.13563333f,
    0.13843162f, 0.14126329f, 0.14412847f, 0.14702727f, 0.14995979f, 0.15292615f, 0.15592646f, 0.15896084f,
    0.16202938f, 0.16513219f, 0.16826940f, 0.17144110f, 0.17464740f, 0.17788842f, 0.18116424f, 0.18447499f,
    0.18782077f, 0.19120168f, 0.19461783f, 0.19806932f, 0.20155625f, 0.20507874f, 0.20863687f, 0.21223076f,
    0.21586050f, 0.21952620f, 0.22322796f, 0.22696587f, 0.23074005f, 0.23455058f, 0.23839757f, 0.24228112f,
    0.24620133f, 0.25015828f, 0.25415209f, 0.25818285f, 0.26225066f, 0.26635560f, 0.27049779f, 0.27467731f,
    0.27889426f, 0.28314874f, 0.28744084f, 0.29177065f, 0.29613827f, 0.30054379f, 0.30498731f, 0.30946892f,
    0.31398871f, 0.31854678f, 0.32314321f, 0.32777810f, 0.33245154f, 0.33716362f, 0.34191442f, 0.34670406f,
    0.35153260f, 0.35640014f, 0.36130678f, 0.36625260f, 0.37123768f, 0.37626212f, 0.38132601f, 0.38642943f,
    0.39157248f, 0.39675523f, 0.40197778f, 0.40724021f, 0.41254261f, 0.41788507f, 0.42326767f, 0.42869050f,
    0.43415364f, 0.43965717f, 0.44520119f, 0.45078578f, 0.45641102f, 0.46207700f, 0.46778380f, 0.47353150f,
    0.47932018f, 0.48514994f, 0.49102085f, 0.49693300f, 0.50288646f, 0.50888132f, 0.51491767f, 0.52099557f,
    0.52711513f, 0.53327640f, 0.53947949f, 0.54572446f, 0.55201140f, 0.55834039f, 0.56471151f, 0.57112483f,
    0.57758044f, 0.58407842f, 0.59061884f, 0.59720179f, 0.60382734f, 0.61049557f, 0.61720656f, 0.62396039f,
    0.63075714f, 0.63759687f, 0.64447968f, 0.65140564f, 0.65837482f, 0.66538730f, 0.67244316f, 0.67954247f,
    0.68668531f, 0.69387176f, 0.70110189f, 0.70837578f, 0.71569350f, 0.72305513f, 0.73046074f, 0.73791041f,
    0.74540421f, 0.75294222f, 0.76052450f, 0.76815115f, 0.77582222f, 0.78353779f, 0.79129794f, 0.79910274f,
    0.80695226f, 0.81484657f, 0.82278575f, 0.83076988f, 0.83879901f, 0.84687323f, 0.85499261f, 0.86315721f,
    0.87136712f, 0.87962240f, 0.88792312f, 0.89626935f, 0.90466117f, 0.91309865f, 0.92158186f, 0.93011086f,
    0.93868573f, 0.94730654f, 0.95597335f, 0.96468625f, 0.97344529f, 0.98225055f, 0.99110210f, 1.0000000f,

};

enum { CURVE_STEPS = 1024 };
static float lab_curve[CURVE_STEPS + 1];
static int curve_ready;

static float cube_root(float value) {
    float x = 1.0f;
    for (int i = 0; i < 40; i++) {
        x -= (x * x * x - value) / (3.0f * x * x);
    }
    return x;
}

static void curve_init(void) {
    if (curve_ready) {
        return;
    }
    for (int i = 0; i <= CURVE_STEPS; i++) {
        const float t = (float)i / CURVE_STEPS;
        lab_curve[i] = t > 0.008856f ? cube_root(t) : 7.787f * t + 16.0f / 116.0f;
    }
    curve_ready = 1;
}

static inline float curve(float t) {
    if (!(t > 0.0f)) {
        return lab_curve[0];
    }
    if (t >= 1.0f) {
        return lab_curve[CURVE_STEPS];
    }
    const float position = t * CURVE_STEPS;
    const int i = (int)position;
    const float fraction = position - (float)i;
    return lab_curve[i] + (lab_curve[i + 1] - lab_curve[i]) * fraction;
}

/* CIE Lab (D65) of one RGBA pixel. */
static void to_lab(const uint8_t *pixel, float lab[3]) {
    const float r = srgb_linear[pixel[0]], g = srgb_linear[pixel[1]], b = srgb_linear[pixel[2]];
    const float fx = curve((0.4124564f * r + 0.3575761f * g + 0.1804375f * b) / 0.95047f);
    const float fy = curve(0.2126729f * r + 0.7151522f * g + 0.0721750f * b);
    const float fz = curve((0.0193339f * r + 0.1191920f * g + 0.9503041f * b) / 1.08883f);
    lab[0] = 116.0f * fy - 16.0f;
    lab[1] = 500.0f * (fx - fy);
    lab[2] = 200.0f * (fy - fz);
}

static inline float distance2(const float *a, const float *b) {
    const float d0 = a[0] - b[0], d1 = a[1] - b[1], d2 = a[2] - b[2];
    return d0 * d0 + d1 * d1 + d2 * d2;
}

enum { UNSEEN = 0, BACKGROUND = 1, SUBJECT = 2, PENDING = 3, SMALL = 4 };

typedef struct {
    const uint8_t *rgba;
    float centres[ALLOO_MASK_MAX_COLOURS][3];
    int count;
    float near2, tolerance2, wide2, step2;
    int edge;
} plain_context;

static float background_distance2(const plain_context *context, const float lab[3]) {
    float best = distance2(lab, context->centres[0]);
    for (int i = 1; i < context->count; i++) {
        const float d = distance2(lab, context->centres[i]);
        if (d < best) {
            best = d;
        }
    }
    return best;
}

static inline int absolute(int value) {
    return value < 0 ? -value : value;
}

/* Sobel edge strength at one pixel: |gx| + |gy| of the strongest colour channel. */
static int edge_strength(const uint8_t *rgba, uint32_t width, uint32_t height, size_t index) {
    const uint32_t x = (uint32_t)(index % width), y = (uint32_t)(index / width);
    const uint32_t left = x > 0 ? x - 1 : x, right = x + 1 < width ? x + 1 : x;
    const uint32_t up = y > 0 ? y - 1 : y, down = y + 1 < height ? y + 1 : y;
    const size_t rows[3] = { (size_t)up * width, (size_t)y * width, (size_t)down * width };
    int strongest = 0;
    for (int c = 0; c < 3; c++) {
#define P(row, column) ((int)rgba[(rows[row] + (column)) * 4 + (size_t)c])
        const int gx = P(0, right) + 2 * P(1, right) + P(2, right) - P(0, left) - 2 * P(1, left) - P(2, left);
        const int gy = P(2, left) + 2 * P(2, x) + P(2, right) - P(0, left) - 2 * P(0, x) - P(0, right);
#undef P
        const int strength = absolute(gx) + absolute(gy);
        if (strength > strongest) {
            strongest = strength;
        }
    }
    return strongest;
}

/* The fill from the border. A pixel close to a background colour is taken in; one a little
 * further away is taken in only when it is very close to its neighbour (soft shadows and
 * uneven light). Pixels on a strong edge stop the fill. */
static int accept_border(mask_flood *flood, size_t from, size_t to) {
    if (flood->label[to] != UNSEEN) {
        return 0;
    }
    const plain_context *context = flood->context;
    float lab[3];
    to_lab(context->rgba + to * 4, lab);
    const float distance = background_distance2(context, lab);
    if (distance >= context->wide2) {
        flood->label[to] = SUBJECT;
        return 0;
    }
    const int edge = edge_strength(context->rgba, flood->width, flood->height, to);
    if (distance < context->tolerance2) {
        if (edge < context->edge) {
            return 1;
        }
        if (distance < context->near2) {
            return 2;
        }
        flood->label[to] = SUBJECT;
        return 0;
    }
    if (edge >= context->edge) {
        flood->label[to] = SUBJECT;
        return 0;
    }
    if (from == SIZE_MAX) {
        return 0;
    }
    float previous[3];
    to_lab(context->rgba + from * 4, previous);
    return distance2(lab, previous) < context->step2 ? 1 : 0;
}

/* The second fill, for background showing through gaps inside the subject: only colours very
 * close to the background. */
static int accept_enclosed(mask_flood *flood, size_t from, size_t to) {
    (void)from;
    if (flood->label[to] != UNSEEN) {
        return 0;
    }
    const plain_context *context = flood->context;
    float lab[3];
    to_lab(context->rgba + to * 4, lab);
    if (background_distance2(context, lab) >= context->near2) {
        return 0;
    }
    return edge_strength(context->rgba, flood->width, flood->height, to) < context->edge ? 1 : 2;
}

/* Groups the border colours with k-means (k up to 3). A group counts as background when it
 * is plain (its colours stay close together), covers at least a tenth of the border and
 * reaches at least two sides, so a subject touching one edge is not taken for background.
 * Groups closer than the tolerance are merged. Returns the number kept. */
static int border_colours(const uint8_t *rgba, uint32_t width, uint32_t height, float tolerance2,
                          plain_context *context, uint8_t *colours) {
    const size_t count = height == 1 ? width : width == 1 ? height : 2 * (size_t)width + 2 * ((size_t)height - 2);
    float *labs = mask_array(count, 3 * sizeof *labs);
    uint8_t *side = mask_array(count, 1);
    size_t *where = mask_array(count, sizeof *where);
    if (labs == NULL || side == NULL || where == NULL) {
        mask_free(labs);
        mask_free(side);
        mask_free(where);
        return ALLOO_MASK_ENOMEM;
    }
    size_t n = 0;
    size_t side_size[4] = { 0, 0, 0, 0 };
#define ADD(index, which) do { where[n] = (index); side[n] = (which); side_size[which]++; \
        to_lab(rgba + where[n] * 4, labs + 3 * n); n++; } while (0)
    for (uint32_t x = 0; x < width; x++) {
        ADD(x, 0);
        if (height > 1) {
            ADD((size_t)(height - 1) * width + x, 1);
        }
    }
    for (uint32_t y = 1; y + 1 < height; y++) {
        ADD((size_t)y * width, 2);
        if (width > 1) {
            ADD((size_t)y * width + width - 1, 3);
        }
    }
#undef ADD
    int sides = 0;
    for (int s = 0; s < 4; s++) {
        sides += side_size[s] > 0;
    }

    float centres[3][3] = { { 0 } };
    for (size_t i = 0; i < n; i++) {
        for (int c = 0; c < 3; c++) {
            centres[0][c] += labs[3 * i + c] / (float)n;
        }
    }
    int k = 1;
    /* Start each further group at the border colour furthest from the groups so far. */
    while (k < 3) {
        float far = 0.0f;
        size_t pick = 0;
        for (size_t i = 0; i < n; i++) {
            float nearest = distance2(labs + 3 * i, centres[0]);
            for (int j = 1; j < k; j++) {
                const float d = distance2(labs + 3 * i, centres[j]);
                nearest = d < nearest ? d : nearest;
            }
            if (nearest > far) {
                far = nearest;
                pick = i;
            }
        }
        if (far < 4.0f) {
            break;
        }
        for (int c = 0; c < 3; c++) {
            centres[k][c] = labs[3 * pick + c];
        }
        k++;
    }

    double sums[3][3], rgb[3][3], spread[3];
    size_t members[3], on_side[3][4];
    for (int round = 0; round < 12; round++) {
        for (int j = 0; j < k; j++) {
            for (int c = 0; c < 3; c++) {
                sums[j][c] = rgb[j][c] = 0.0;
            }
            spread[j] = 0.0;
            members[j] = 0;
            on_side[j][0] = on_side[j][1] = on_side[j][2] = on_side[j][3] = 0;
        }
        for (size_t i = 0; i < n; i++) {
            int best = 0;
            float nearest = distance2(labs + 3 * i, centres[0]);
            for (int j = 1; j < k; j++) {
                const float d = distance2(labs + 3 * i, centres[j]);
                if (d < nearest) {
                    nearest = d;
                    best = j;
                }
            }
            members[best]++;
            on_side[best][side[i]]++;
            spread[best] += nearest;
            for (int c = 0; c < 3; c++) {
                sums[best][c] += labs[3 * i + c];
                rgb[best][c] += rgba[where[i] * 4 + (size_t)c];
            }
        }
        for (int j = 0; j < k; j++) {
            if (members[j]) {
                for (int c = 0; c < 3; c++) {
                    centres[j][c] = (float)(sums[j][c] / (double)members[j]);
                }
            }
        }
    }
    mask_free(labs);
    mask_free(side);
    mask_free(where);

    /* Merge groups closer than the tolerance into the bigger one. */
    for (int a = 0; a < k; a++) {
        for (int b = a + 1; b < k; b++) {
            if (!members[a] || !members[b] || distance2(centres[a], centres[b]) >= tolerance2) {
                continue;
            }
            const int big = members[a] >= members[b] ? a : b, small = big == a ? b : a;
            /* Spread around the merged centre: add the distance between the centres. */
            const double gap = distance2(centres[a], centres[b]);
            spread[big] += spread[small] + gap * (double)members[small];
            members[big] += members[small];
            members[small] = 0;
            for (int c = 0; c < 3; c++) {
                rgb[big][c] += rgb[small][c];
            }
            for (int s = 0; s < 4; s++) {
                on_side[big][s] += on_side[small][s];
            }
        }
    }
    size_t covered = 0;
    int kept = 0;
    for (int j = 0; j < k; j++) {
        if (members[j] == 0 || members[j] * 10 < n ||
            spread[j] / (double)members[j] > 2.25 * tolerance2) {
            continue;
        }
        int reached = 0;
        for (int s = 0; s < 4; s++) {
            reached += side_size[s] > 0 && on_side[j][s] * 10 >= side_size[s];
        }
        if (reached < (sides < 2 ? sides : 2)) {
            continue;
        }
        covered += members[j];
        for (int c = 0; c < 3; c++) {
            context->centres[kept][c] = centres[j][c];
            colours[3 * kept + c] = (uint8_t)(rgb[j][c] / (double)members[j] + 0.5);
        }
        kept++;
    }
    /* Half the border should be background; otherwise the subject fills the frame. */
    if (kept == 0 || covered * 2 < n) {
        return 0;
    }
    context->count = kept;
    return kept;
}

int alloo_mask_plain(const uint8_t *rgba, uint32_t width, uint32_t height, float tolerance,
                     float edge, uint8_t *mask, uint8_t *colours) {
    if (rgba == NULL || mask == NULL || colours == NULL || !mask_size_ok(width, height) ||
        !(tolerance > 0.0f && tolerance <= 200.0f) || !(edge > 0.0f && edge <= 8192.0f)) {
        return ALLOO_MASK_EINVAL;
    }
    curve_init();
    const size_t pixels = (size_t)width * height;
    plain_context context = {
        .rgba = rgba,
        .tolerance2 = tolerance * tolerance,
        .near2 = tolerance * tolerance / 4.0f,
        .wide2 = tolerance * tolerance * 4.0f,
        .step2 = tolerance * tolerance / 9.0f,
        .edge = (int)edge,
    };
    const int found = border_colours(rgba, width, height, context.tolerance2, &context, colours);
    if (found <= 0) {
        for (size_t i = 0; i < pixels; i++) {
            mask[i] = 255;
        }
        return found;
    }

    for (size_t i = 0; i < pixels; i++) {
        mask[i] = UNSEEN;
    }
    mask_flood flood;
    const size_t enclosed_min = pixels / 500 > 64 ? pixels / 500 : 64;
    const int status = mask_flood_init(&flood, mask, width, height,
                                       enclosed_min + 1 > mask_queue_size ? enclosed_min + 1 : mask_queue_size);
    if (status != ALLOO_MASK_OK) {
        return status;
    }
    flood.done = BACKGROUND;
    flood.pending = PENDING;
    flood.context = &context;
    flood.accept = accept_border;

    for (uint32_t x = 0; x < width; x++) {
        for (int pass = 0; pass < 2; pass++) {
            const size_t index = (pass ? (size_t)(height - 1) * width : 0) + x;
            const int how = accept_border(&flood, SIZE_MAX, index);
            if (how) {
                mask_flood_take(&flood, index, how);
            }
        }
    }
    for (uint32_t y = 0; y < height; y++) {
        for (int pass = 0; pass < 2; pass++) {
            const size_t index = (size_t)y * width + (pass ? width - 1 : 0);
            const int how = accept_border(&flood, SIZE_MAX, index);
            if (how) {
                mask_flood_take(&flood, index, how);
            }
        }
    }
    mask_flood_run(&flood);

    /* Large areas of background colour that the subject closes off. */
    flood.accept = accept_enclosed;
    for (size_t i = 0; i < pixels; i++) {
        const int how = accept_enclosed(&flood, SIZE_MAX, i);
        if (!how) {
            continue;
        }
        mask_flood_reset(&flood);
        mask_flood_take(&flood, i, how);
        mask_flood_run(&flood);
        if (!flood.overflowed && flood.tail <= flood.capacity && flood.count < enclosed_min) {
            for (size_t j = 0; j < flood.tail; j++) {
                mask[flood.queue[j] & 0x7fffffffu] = SMALL;
            }
        }
    }
    mask_flood_release(&flood);

    for (size_t i = 0; i < pixels; i++) {
        mask[i] = mask[i] == BACKGROUND ? 0 : 255;
    }
    return found;
}
