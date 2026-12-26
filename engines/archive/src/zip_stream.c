#include <stdbool.h>
#include <string.h>

#include "alloo_archive.h"
#include "miniz.h"

_Static_assert(ALLOO_INFLATE_WINDOW == TINFL_LZ_DICT_SIZE, "The output window must be the inflate dictionary.");

struct alloo_inflate {
    tinfl_decompressor inflator;
    uint8_t window[ALLOO_INFLATE_WINDOW];
    uint64_t compressed, size, budget, in_total, out_total;
    /* Input and output of earlier files in the same task. */
    uint64_t carried_in, carried_out;
    uint32_t crc, expected_crc, method;
    size_t position;
    int status;
};

struct alloo_deflate {
    tdefl_compressor compressor;
    uint8_t output[ALLOO_DEFLATE_OUTPUT];
    uint32_t crc;
    int status;
};

size_t alloo_inflate_size(void) {
    return sizeof(alloo_inflate);
}

const uint8_t *alloo_inflate_window(const alloo_inflate *state) {
    return state->window;
}

int alloo_inflate_init(alloo_inflate *state, uint32_t method, uint64_t compressed, uint64_t size, uint32_t crc, uint64_t budget) {
    if (state == NULL) {
        return ALLOO_ZIP_ARGUMENT;
    }
    memset(state, 0, offsetof(alloo_inflate, window));
    state->compressed = compressed;
    state->size = size;
    state->expected_crc = crc;
    state->budget = budget;
    state->method = method;
    state->position = 0;
    state->in_total = 0;
    state->out_total = 0;
    state->crc = 0;
    state->carried_in = 0;
    state->carried_out = 0;
    tinfl_init(&state->inflator);
    if (method != 0 && method != 8) {
        state->status = ALLOO_ZIP_METHOD;
    } else if (method == 0 && compressed != size) {
        state->status = ALLOO_ZIP_DAMAGED;
    } else if (size > budget) {
        state->status = ALLOO_ZIP_TOO_BIG;
    } else {
        state->status = ALLOO_ZIP_OK;
    }
    return state->status;
}

/* Carried totals are limited so that adding one entry's counts can never overflow. */
#define CARRY_LIMIT (UINT64_MAX / 4)

int alloo_inflate_carry(alloo_inflate *state, uint64_t input, uint64_t output) {
    if (state == NULL || input > CARRY_LIMIT || output > CARRY_LIMIT) {
        return ALLOO_ZIP_ARGUMENT;
    }
    if (state->status != ALLOO_ZIP_OK || state->in_total != 0 || state->out_total != 0) {
        return state->status != ALLOO_ZIP_OK ? state->status : ALLOO_ZIP_ARGUMENT;
    }
    state->carried_in = input;
    state->carried_out = output;
    return ALLOO_ZIP_OK;
}

static int finish(alloo_inflate *state) {
    if (state->out_total != state->size) {
        state->status = ALLOO_ZIP_DAMAGED;
    } else if (state->crc != state->expected_crc) {
        state->status = ALLOO_ZIP_CRC;
    } else {
        state->status = ALLOO_ZIP_DONE;
    }
    return state->status;
}

/* Accepts `produced` bytes of new output at the window position, or stops the entry. */
static int take_output(alloo_inflate *state, size_t produced) {
    if (produced > state->size - state->out_total) {
        /* More data than the directory said: the sizes lie or the data is damaged. */
        return state->status = ALLOO_ZIP_DAMAGED;
    }
    state->out_total += produced;
    if (state->out_total > state->budget) {
        return state->status = ALLOO_ZIP_TOO_BIG;
    }
    if (state->out_total > ALLOO_BOMB_FLOOR && state->out_total / ALLOO_BOMB_RATIO > state->in_total) {
        return state->status = ALLOO_ZIP_BOMB;
    }
    /* The same check over the whole task. out_total <= size and in_total <= compressed come
     * from the archive, so the sums saturate rather than wrap. */
    const uint64_t all_out = state->out_total > UINT64_MAX - state->carried_out ? UINT64_MAX : state->carried_out + state->out_total;
    const uint64_t all_in = state->in_total > UINT64_MAX - state->carried_in ? UINT64_MAX : state->carried_in + state->in_total;
    if (all_out > ALLOO_BOMB_TOTAL_FLOOR && all_out / ALLOO_BOMB_RATIO > all_in) {
        return state->status = ALLOO_ZIP_BOMB;
    }
    state->crc = alloo_crc32(state->window + state->position, produced, state->crc);
    return ALLOO_ZIP_OK;
}

int alloo_inflate_run(alloo_inflate *state, const uint8_t *input, size_t length, uint32_t *result) {
    if (state == NULL || result == NULL || (input == NULL && length != 0)) {
        return ALLOO_ZIP_ARGUMENT;
    }
    result[0] = result[1] = result[2] = 0;
    if (state->status != ALLOO_ZIP_OK) {
        return state->status;
    }
    const uint64_t remaining = state->compressed - state->in_total;
    /* Never reads past the entry's compressed size, whatever the caller hands over. */
    const size_t available = (uint64_t)length < remaining ? length : (size_t)remaining;
    if (available > UINT32_MAX) {
        return ALLOO_ZIP_ARGUMENT;
    }

    if (state->method == 0) {
        if (state->size == state->out_total) {
            return finish(state);
        }
        const size_t take = available < ALLOO_INFLATE_WINDOW ? available : ALLOO_INFLATE_WINDOW;
        if (take == 0) {
            return remaining == 0 ? finish(state) : ALLOO_ZIP_OK;
        }
        memcpy(state->window, input, take);
        state->position = 0;
        state->in_total += take;
        result[0] = (uint32_t)take;
        if (take_output(state, take) != ALLOO_ZIP_OK) {
            return state->status;
        }
        result[2] = (uint32_t)take;
        return state->out_total == state->size ? finish(state) : ALLOO_ZIP_OK;
    }

    if (state->compressed == 0) {
        return finish(state);
    }
    const bool last = available == remaining;
    size_t in_size = available, out_size = ALLOO_INFLATE_WINDOW - state->position;
    static const uint8_t nothing[1] = { 0 };
    const tinfl_status status = tinfl_decompress(&state->inflator, available ? input : nothing, &in_size,
        state->window, state->window + state->position, &out_size, last ? 0 : TINFL_FLAG_HAS_MORE_INPUT);
    state->in_total += in_size;
    result[0] = (uint32_t)in_size;
    if (out_size != 0) {
        if (take_output(state, out_size) != ALLOO_ZIP_OK) {
            return state->status;
        }
        result[1] = (uint32_t)state->position;
        result[2] = (uint32_t)out_size;
        state->position = (state->position + out_size) & (ALLOO_INFLATE_WINDOW - 1);
    }
    if (status == TINFL_STATUS_DONE) {
        return finish(state);
    }
    if (status < 0) {
        return state->status = ALLOO_ZIP_DAMAGED;
    }
    return ALLOO_ZIP_OK;
}

size_t alloo_deflate_size(void) {
    return sizeof(alloo_deflate);
}

const uint8_t *alloo_deflate_output(const alloo_deflate *state) {
    return state->output;
}

uint32_t alloo_deflate_crc(const alloo_deflate *state) {
    return state->crc;
}

int alloo_deflate_init(alloo_deflate *state, int level) {
    if (state == NULL || level < 1 || level > 9) {
        return ALLOO_ZIP_ARGUMENT;
    }
    /* Negative window bits: raw deflate data, as ZIP stores it (no zlib header). */
    const mz_uint flags = tdefl_create_comp_flags_from_zip_params(level, -15, MZ_DEFAULT_STRATEGY);
    state->crc = 0;
    state->status = tdefl_init(&state->compressor, NULL, NULL, (int)flags) == TDEFL_STATUS_OKAY ? ALLOO_ZIP_OK : ALLOO_ZIP_ARGUMENT;
    return state->status;
}

int alloo_deflate_run(alloo_deflate *state, const uint8_t *input, size_t length, int last, uint32_t *result) {
    if (state == NULL || result == NULL || (input == NULL && length != 0) || length > UINT32_MAX) {
        return ALLOO_ZIP_ARGUMENT;
    }
    result[0] = result[1] = 0;
    if (state->status != ALLOO_ZIP_OK) {
        return state->status;
    }
    size_t in_size = length, out_size = ALLOO_DEFLATE_OUTPUT;
    const tdefl_status status = tdefl_compress(&state->compressor, input, &in_size, state->output, &out_size,
        last ? TDEFL_FINISH : TDEFL_NO_FLUSH);
    state->crc = alloo_crc32(input, in_size, state->crc);
    result[0] = (uint32_t)in_size;
    result[1] = (uint32_t)out_size;
    if (status == TDEFL_STATUS_DONE) {
        return state->status = ALLOO_ZIP_DONE;
    }
    if (status != TDEFL_STATUS_OKAY) {
        return state->status = ALLOO_ZIP_ARGUMENT;
    }
    return ALLOO_ZIP_OK;
}

/* ---- Pieces miniz expects from its zlib part, which is not included ------------------ */

mz_ulong mz_adler32(mz_ulong adler, const unsigned char *ptr, size_t buf_len) {
    uint32_t a = (uint32_t)(adler & 0xffff), b = (uint32_t)(adler >> 16);
    if (ptr == NULL) {
        return MZ_ADLER32_INIT;
    }
    while (buf_len != 0) {
        const size_t block = buf_len < 5552 ? buf_len : 5552;
        for (size_t i = 0; i < block; i++) {
            a += ptr[i];
            b += a;
        }
        a %= 65521u;
        b %= 65521u;
        ptr += block;
        buf_len -= block;
    }
    return ((mz_ulong)b << 16) | a;
}

mz_ulong mz_crc32(mz_ulong crc, const unsigned char *ptr, size_t buf_len) {
    return ptr == NULL ? MZ_CRC32_INIT : alloo_crc32(ptr, buf_len, (uint32_t)crc);
}

void mz_free(void *p) {
    (void)p;
}

#if defined(__wasm__)
/* The freestanding build has no C library; these cover what miniz and the engine use. */
__attribute__((no_builtin)) void *memset(void *destination, int value, size_t length) {
    uint8_t *out = destination;
    for (size_t i = 0; i < length; i++) {
        out[i] = (uint8_t)value;
    }
    return destination;
}

__attribute__((no_builtin)) void *memcpy(void *restrict destination, const void *restrict source, size_t length) {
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
        for (size_t i = length; i-- > 0;) {
            out[i] = in[i];
        }
    }
    return destination;
}
#endif
