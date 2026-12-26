/* Native tests for streaming SHA-256 and SHA-512 with the FIPS 180-4 example vectors
 * (NIST "Examples with Intermediate Values") and the one-million-'a' message. */
#include <stdio.h>
#include <string.h>
#include <stdint.h>
#include "../src/alloo_binary.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

static void hex(const uint8_t *digest, size_t length, char *out) {
    static const char digits[] = "0123456789abcdef";
    for (size_t i = 0; i < length; ++i) {
        out[2 * i] = digits[digest[i] >> 4];
        out[2 * i + 1] = digits[digest[i] & 15];
    }
    out[2 * length] = '\0';
}

/* Feeds the message in pieces of `step` bytes (0 = all at once). */
static int sha256_is(const char *message, size_t length, size_t step, const char *expected) {
    alloo_sha256_state state;
    uint8_t digest[32];
    char text[65];
    alloo_sha256_init(&state);
    if (step == 0) step = length ? length : 1;
    for (size_t offset = 0; offset < length; offset += step) {
        alloo_sha256_update(&state, (const uint8_t *)message + offset, length - offset < step ? length - offset : step);
    }
    alloo_sha256_final(&state, digest);
    hex(digest, 32, text);
    if (strcmp(text, expected) != 0) fprintf(stderr, "  got %s\n", text);
    return strcmp(text, expected) == 0;
}

static int sha512_is(const char *message, size_t length, size_t step, const char *expected) {
    alloo_sha512_state state;
    uint8_t digest[64];
    char text[129];
    alloo_sha512_init(&state);
    if (step == 0) step = length ? length : 1;
    for (size_t offset = 0; offset < length; offset += step) {
        alloo_sha512_update(&state, (const uint8_t *)message + offset, length - offset < step ? length - offset : step);
    }
    alloo_sha512_final(&state, digest);
    hex(digest, 64, text);
    if (strcmp(text, expected) != 0) fprintf(stderr, "  got %s\n", text);
    return strcmp(text, expected) == 0;
}

static const char m448[] = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
static const char m896[] = "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu";

static const char *const sha256_expected[] = {
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    "cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1",
};

static const char *const sha512_expected[] = {
    "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e",
    "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
    "204a8fc6dda82f0a0ced7beb8e08a41657c16ef468b228a8279be331a703c33596fd15c13b1b07f9aa1d3bea57789ca031ad85c7a71dd70354ec631238ca3445",
    "8e959b75dae313da8cf4f72814fc143f8f7779c6eb9f7fa17299aeadb6889018501d289e4900f7e4331b99dec4b5433ac7d329eeb6dd26545e96e55b874be909",
};

int main(void) {
    const char *messages[] = { "", "abc", m448, m896 };
    const size_t steps[] = { 0, 1, 3, 63, 64, 65, 127, 128, 129 };

    for (size_t m = 0; m < 4; ++m) {
        const size_t length = strlen(messages[m]);
        for (size_t s = 0; s < sizeof steps / sizeof steps[0]; ++s) {
            CHECK(sha256_is(messages[m], length, steps[s], sha256_expected[m]));
            CHECK(sha512_is(messages[m], length, steps[s], sha512_expected[m]));
        }
    }

    /* One million 'a', fed in uneven pieces. */
    static char million[1000000];
    memset(million, 'a', sizeof million);
    CHECK(sha256_is(million, sizeof million, 0, "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"));
    CHECK(sha256_is(million, sizeof million, 8191, "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"));
    CHECK(sha512_is(million, sizeof million, 0,
        "e718483d0ce769644e2e42c7bc15b4638e1f98b13b2044285632a803afa973ebde0ff244877ea60a4cb0432ce577c31beb009c5c2c49aa2e4eadb217ad8cc09b"));
    CHECK(sha512_is(million, sizeof million, 8191,
        "e718483d0ce769644e2e42c7bc15b4638e1f98b13b2044285632a803afa973ebde0ff244877ea60a4cb0432ce577c31beb009c5c2c49aa2e4eadb217ad8cc09b"));

    /* Final resets the state, so it can be used for the next file. */
    alloo_sha256_state state;
    uint8_t digest[32];
    char text[65];
    alloo_sha256_init(&state);
    alloo_sha256_update(&state, (const uint8_t *)"xyz", 3);
    alloo_sha256_final(&state, digest);
    alloo_sha256_update(&state, (const uint8_t *)"abc", 3);
    alloo_sha256_final(&state, digest);
    hex(digest, 32, text);
    CHECK(strcmp(text, sha256_expected[1]) == 0);
    /* An empty update with no data pointer is allowed. */
    alloo_sha256_update(&state, NULL, 0);
    alloo_sha256_final(&state, digest);
    hex(digest, 32, text);
    CHECK(strcmp(text, sha256_expected[0]) == 0);
    CHECK(alloo_sha256_size() == sizeof(alloo_sha256_state));
    CHECK(alloo_sha512_size() == sizeof(alloo_sha512_state));

    if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
    puts("native sha2: all tests passed");
    return 0;
}
