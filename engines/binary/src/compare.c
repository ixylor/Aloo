#include "alloo_binary.h"

int64_t alloo_compare(const uint8_t *a, size_t na, const uint8_t *b, size_t nb,
                      uint64_t *diff_count) {
    const size_t shared = na < nb ? na : nb;
    const size_t extra = (na < nb ? nb : na) - shared;
    uint64_t count = 0;
    int64_t first = -1;

    for (size_t i = 0; i < shared; ++i) {
        if (a[i] != b[i]) {
            if (first == -1) {
                first = (int64_t)i;
            }
            ++count;
        }
    }
    if (diff_count != NULL) {
        *diff_count = count + extra;
    }
    return first == -1 && extra != 0 ? (int64_t)shared : first;
}
