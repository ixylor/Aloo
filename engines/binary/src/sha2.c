/* SHA-256 and SHA-512, written from FIPS 180-4 (sections 4.1, 4.2, 5.1, 6.2, 6.4).
 * Streaming: init, update with any number of pieces, then final. */
#include "alloo_binary.h"

static const uint32_t k256[64] = {
    0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
    0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
    0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
    0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
    0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
    0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
    0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
    0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u,
};

static const uint64_t k512[80] = {
    0x428a2f98d728ae22u, 0x7137449123ef65cdu, 0xb5c0fbcfec4d3b2fu, 0xe9b5dba58189dbbcu,
    0x3956c25bf348b538u, 0x59f111f1b605d019u, 0x923f82a4af194f9bu, 0xab1c5ed5da6d8118u,
    0xd807aa98a3030242u, 0x12835b0145706fbeu, 0x243185be4ee4b28cu, 0x550c7dc3d5ffb4e2u,
    0x72be5d74f27b896fu, 0x80deb1fe3b1696b1u, 0x9bdc06a725c71235u, 0xc19bf174cf692694u,
    0xe49b69c19ef14ad2u, 0xefbe4786384f25e3u, 0x0fc19dc68b8cd5b5u, 0x240ca1cc77ac9c65u,
    0x2de92c6f592b0275u, 0x4a7484aa6ea6e483u, 0x5cb0a9dcbd41fbd4u, 0x76f988da831153b5u,
    0x983e5152ee66dfabu, 0xa831c66d2db43210u, 0xb00327c898fb213fu, 0xbf597fc7beef0ee4u,
    0xc6e00bf33da88fc2u, 0xd5a79147930aa725u, 0x06ca6351e003826fu, 0x142929670a0e6e70u,
    0x27b70a8546d22ffcu, 0x2e1b21385c26c926u, 0x4d2c6dfc5ac42aedu, 0x53380d139d95b3dfu,
    0x650a73548baf63deu, 0x766a0abb3c77b2a8u, 0x81c2c92e47edaee6u, 0x92722c851482353bu,
    0xa2bfe8a14cf10364u, 0xa81a664bbc423001u, 0xc24b8b70d0f89791u, 0xc76c51a30654be30u,
    0xd192e819d6ef5218u, 0xd69906245565a910u, 0xf40e35855771202au, 0x106aa07032bbd1b8u,
    0x19a4c116b8d2d0c8u, 0x1e376c085141ab53u, 0x2748774cdf8eeb99u, 0x34b0bcb5e19b48a8u,
    0x391c0cb3c5c95a63u, 0x4ed8aa4ae3418acbu, 0x5b9cca4f7763e373u, 0x682e6ff3d6b2b8a3u,
    0x748f82ee5defb2fcu, 0x78a5636f43172f60u, 0x84c87814a1f0ab72u, 0x8cc702081a6439ecu,
    0x90befffa23631e28u, 0xa4506cebde82bde9u, 0xbef9a3f7b2c67915u, 0xc67178f2e372532bu,
    0xca273eceea26619cu, 0xd186b8c721c0c207u, 0xeada7dd6cde0eb1eu, 0xf57d4f7fee6ed178u,
    0x06f067aa72176fbau, 0x0a637dc5a2c898a6u, 0x113f9804bef90daeu, 0x1b710b35131c471bu,
    0x28db77f523047d84u, 0x32caab7b40c72493u, 0x3c9ebe0a15c9bebcu, 0x431d67c49c100d4cu,
    0x4cc5d4becb3e42b6u, 0x597f299cfc657e2au, 0x5fcb6fab3ad6faecu, 0x6c44198c4a475817u,
};

static uint32_t rotr32(uint32_t x, unsigned n) { return (x >> n) | (x << (32 - n)); }
static uint64_t rotr64(uint64_t x, unsigned n) { return (x >> n) | (x << (64 - n)); }

static uint32_t load32(const uint8_t *p) {
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | (uint32_t)p[3];
}

static uint64_t load64(const uint8_t *p) {
    return ((uint64_t)load32(p) << 32) | (uint64_t)load32(p + 4);
}

static void store32(uint8_t *p, uint32_t x) {
    p[0] = (uint8_t)(x >> 24);
    p[1] = (uint8_t)(x >> 16);
    p[2] = (uint8_t)(x >> 8);
    p[3] = (uint8_t)x;
}

static void store64(uint8_t *p, uint64_t x) {
    store32(p, (uint32_t)(x >> 32));
    store32(p + 4, (uint32_t)x);
}

static void sha256_block(uint32_t h[8], const uint8_t *block) {
    uint32_t w[64];
    for (int t = 0; t < 16; ++t) w[t] = load32(block + 4 * t);
    for (int t = 16; t < 64; ++t) {
        const uint32_t s0 = rotr32(w[t - 15], 7) ^ rotr32(w[t - 15], 18) ^ (w[t - 15] >> 3);
        const uint32_t s1 = rotr32(w[t - 2], 17) ^ rotr32(w[t - 2], 19) ^ (w[t - 2] >> 10);
        w[t] = w[t - 16] + s0 + w[t - 7] + s1;
    }
    uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
    for (int t = 0; t < 64; ++t) {
        const uint32_t t1 = k + (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) + ((e & f) ^ (~e & g)) + k256[t] + w[t];
        const uint32_t t2 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
        k = g; g = f; f = e; e = d + t1;
        d = c; c = b; b = a; a = t1 + t2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += k;
}

static void sha512_block(uint64_t h[8], const uint8_t *block) {
    uint64_t w[80];
    for (int t = 0; t < 16; ++t) w[t] = load64(block + 8 * t);
    for (int t = 16; t < 80; ++t) {
        const uint64_t s0 = rotr64(w[t - 15], 1) ^ rotr64(w[t - 15], 8) ^ (w[t - 15] >> 7);
        const uint64_t s1 = rotr64(w[t - 2], 19) ^ rotr64(w[t - 2], 61) ^ (w[t - 2] >> 6);
        w[t] = w[t - 16] + s0 + w[t - 7] + s1;
    }
    uint64_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
    for (int t = 0; t < 80; ++t) {
        const uint64_t t1 = k + (rotr64(e, 14) ^ rotr64(e, 18) ^ rotr64(e, 41)) + ((e & f) ^ (~e & g)) + k512[t] + w[t];
        const uint64_t t2 = (rotr64(a, 28) ^ rotr64(a, 34) ^ rotr64(a, 39)) + ((a & b) ^ (a & c) ^ (b & c));
        k = g; g = f; f = e; e = d + t1;
        d = c; c = b; b = a; a = t1 + t2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += k;
}

/* Copies one byte at a time so the freestanding WebAssembly build needs no memcpy. */
static void copy_bytes(uint8_t *to, const uint8_t *from, size_t length) {
    for (size_t i = 0; i < length; ++i) {
        volatile uint8_t byte = from[i];
        to[i] = byte;
    }
}

size_t alloo_sha256_size(void) { return sizeof(alloo_sha256_state); }
size_t alloo_sha512_size(void) { return sizeof(alloo_sha512_state); }

void alloo_sha256_init(alloo_sha256_state *state) {
    static const uint32_t start[8] = {
        0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au, 0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u,
    };
    for (int i = 0; i < 8; ++i) state->h[i] = start[i];
    state->length = 0;
    state->used = 0;
}

void alloo_sha512_init(alloo_sha512_state *state) {
    static const uint64_t start[8] = {
        0x6a09e667f3bcc908u, 0xbb67ae8584caa73bu, 0x3c6ef372fe94f82bu, 0xa54ff53a5f1d36f1u,
        0x510e527fade682d1u, 0x9b05688c2b3e6c1fu, 0x1f83d9abfb41bd6bu, 0x5be0cd19137e2179u,
    };
    for (int i = 0; i < 8; ++i) state->h[i] = start[i];
    state->length = 0;
    state->used = 0;
}

void alloo_sha256_update(alloo_sha256_state *state, const uint8_t *data, size_t length) {
    if (length == 0) return;
    state->length += length;
    if (state->used > 0) {
        const size_t room = sizeof state->block - state->used;
        const size_t take = length < room ? length : room;
        copy_bytes(state->block + state->used, data, take);
        state->used += take;
        data += take;
        length -= take;
        if (state->used < sizeof state->block) return;
        sha256_block(state->h, state->block);
        state->used = 0;
    }
    for (; length >= sizeof state->block; data += sizeof state->block, length -= sizeof state->block) {
        sha256_block(state->h, data);
    }
    copy_bytes(state->block, data, length);
    state->used = length;
}

void alloo_sha512_update(alloo_sha512_state *state, const uint8_t *data, size_t length) {
    if (length == 0) return;
    state->length += length;
    if (state->used > 0) {
        const size_t room = sizeof state->block - state->used;
        const size_t take = length < room ? length : room;
        copy_bytes(state->block + state->used, data, take);
        state->used += take;
        data += take;
        length -= take;
        if (state->used < sizeof state->block) return;
        sha512_block(state->h, state->block);
        state->used = 0;
    }
    for (; length >= sizeof state->block; data += sizeof state->block, length -= sizeof state->block) {
        sha512_block(state->h, data);
    }
    copy_bytes(state->block, data, length);
    state->used = length;
}

void alloo_sha256_final(alloo_sha256_state *state, uint8_t digest[32]) {
    const uint64_t bits = state->length << 3;
    size_t used = state->used;
    state->block[used++] = 0x80;
    if (used > 56) {
        while (used < 64) state->block[used++] = 0;
        sha256_block(state->h, state->block);
        used = 0;
    }
    while (used < 56) state->block[used++] = 0;
    store64(state->block + 56, bits);
    sha256_block(state->h, state->block);
    for (int i = 0; i < 8; ++i) store32(digest + 4 * i, state->h[i]);
    alloo_sha256_init(state);
}

void alloo_sha512_final(alloo_sha512_state *state, uint8_t digest[64]) {
    /* The message length in bits is 128 bits wide; the byte count is 64 bits. */
    const uint64_t high = state->length >> 61;
    const uint64_t low = state->length << 3;
    size_t used = state->used;
    state->block[used++] = 0x80;
    if (used > 112) {
        while (used < 128) state->block[used++] = 0;
        sha512_block(state->h, state->block);
        used = 0;
    }
    while (used < 112) state->block[used++] = 0;
    store64(state->block + 112, high);
    store64(state->block + 120, low);
    sha512_block(state->h, state->block);
    for (int i = 0; i < 8; ++i) store64(digest + 8 * i, state->h[i]);
    alloo_sha512_init(state);
}
