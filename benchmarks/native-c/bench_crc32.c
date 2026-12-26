#if !defined(_WIN32)
#define _POSIX_C_SOURCE 200809L
#endif

#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <time.h>
#endif

#include "../../engines/binary/src/alloo_binary.h"

static double seconds(void) {
#if defined(_WIN32)
    LARGE_INTEGER elapsed;
    LARGE_INTEGER frequency;
    if (!QueryPerformanceCounter(&elapsed) || !QueryPerformanceFrequency(&frequency)) {
        exit(EXIT_FAILURE);
    }
    return (double)elapsed.QuadPart / (double)frequency.QuadPart;
#else
    struct timespec elapsed;
    if (clock_gettime(CLOCK_MONOTONIC, &elapsed) != 0) {
        exit(EXIT_FAILURE);
    }
    return (double)elapsed.tv_sec + (double)elapsed.tv_nsec / 1000000000.0;
#endif
}

int main(void) {
    enum { SIZE = 64 * 1024 * 1024, WARMUPS = 3, RUNS = 15 };
    uint8_t *data = malloc(SIZE);
    if (data == NULL) {
        fputs("Could not allocate the benchmark buffer.\n", stderr);
        return EXIT_FAILURE;
    }

    uint32_t state = 1;
    for (size_t i = 0; i < SIZE; ++i) {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        data[i] = (uint8_t)state;
    }

    double samples[RUNS];
    uint32_t checksum = 0;
    for (int i = -WARMUPS; i < RUNS; ++i) {
        const double start = seconds();
        const uint32_t crc = alloo_crc32(data, SIZE, 0);
        const double elapsed = seconds() - start;
        if (i == -WARMUPS) {
            checksum = crc;
        } else if (crc != checksum) {
            fputs("The native CRC changed between runs.\n", stderr);
            free(data);
            return EXIT_FAILURE;
        }
        if (i >= 0) {
            samples[i] = elapsed * 1000.0;
        }
    }

    printf("{\"crc32\":%" PRIu32 ",\"milliseconds\":[", checksum);
    for (int i = 0; i < RUNS; ++i) {
        printf("%s%.9f", i == 0 ? "" : ",", samples[i]);
    }
    puts("]}");
    free(data);
    return EXIT_SUCCESS;
}
