#include <stdbool.h>
#include <string.h>

#include "alloo_archive.h"

/* Code page 437 (the original IBM PC character set), bytes 0x80 to 0xFF. ZIP names without the
 * UTF-8 flag use it. */
static const uint16_t cp437[128] = {
    0x00C7, 0x00FC, 0x00E9, 0x00E2, 0x00E4, 0x00E0, 0x00E5, 0x00E7, 0x00EA, 0x00EB, 0x00E8, 0x00EF, 0x00EE, 0x00EC, 0x00C4, 0x00C5,
    0x00C9, 0x00E6, 0x00C6, 0x00F4, 0x00F6, 0x00F2, 0x00FB, 0x00F9, 0x00FF, 0x00D6, 0x00DC, 0x00A2, 0x00A3, 0x00A5, 0x20A7, 0x0192,
    0x00E1, 0x00ED, 0x00F3, 0x00FA, 0x00F1, 0x00D1, 0x00AA, 0x00BA, 0x00BF, 0x2310, 0x00AC, 0x00BD, 0x00BC, 0x00A1, 0x00AB, 0x00BB,
    0x2591, 0x2592, 0x2593, 0x2502, 0x2524, 0x2561, 0x2562, 0x2556, 0x2555, 0x2563, 0x2551, 0x2557, 0x255D, 0x255C, 0x255B, 0x2510,
    0x2514, 0x2534, 0x252C, 0x251C, 0x2500, 0x253C, 0x255E, 0x255F, 0x255A, 0x2554, 0x2569, 0x2566, 0x2560, 0x2550, 0x256C, 0x2567,
    0x2568, 0x2564, 0x2565, 0x2559, 0x2558, 0x2552, 0x2553, 0x256B, 0x256A, 0x2518, 0x250C, 0x2588, 0x2584, 0x258C, 0x2590, 0x2580,
    0x03B1, 0x00DF, 0x0393, 0x03C0, 0x03A3, 0x03C3, 0x00B5, 0x03C4, 0x03A6, 0x0398, 0x03A9, 0x03B4, 0x221E, 0x03C6, 0x03B5, 0x2229,
    0x2261, 0x00B1, 0x2265, 0x2264, 0x2320, 0x2321, 0x00F7, 0x2248, 0x00B0, 0x2219, 0x00B7, 0x221A, 0x207F, 0x00B2, 0x25A0, 0x00A0,
};

enum { INVALID = 0xFFFFFFFFu };

/* Decodes one UTF-8 character at `*at`, moving past it. Returns INVALID (moving one byte) for
 * malformed, overlong or surrogate sequences. */
static uint32_t next_utf8(const uint8_t *text, size_t length, size_t *at) {
    const size_t i = *at;
    const uint32_t first = text[i];
    size_t count;
    uint32_t value, minimum;
    if (first < 0x80) {
        *at = i + 1;
        return first;
    } else if ((first & 0xE0) == 0xC0) {
        count = 1, value = first & 0x1F, minimum = 0x80;
    } else if ((first & 0xF0) == 0xE0) {
        count = 2, value = first & 0x0F, minimum = 0x800;
    } else if ((first & 0xF8) == 0xF0) {
        count = 3, value = first & 0x07, minimum = 0x10000;
    } else {
        *at = i + 1;
        return INVALID;
    }
    if (length - i - 1 < count) {
        *at = i + 1;
        return INVALID;
    }
    for (size_t k = 1; k <= count; k++) {
        const uint32_t next = text[i + k];
        if ((next & 0xC0) != 0x80) {
            *at = i + 1;
            return INVALID;
        }
        value = (value << 6) | (next & 0x3F);
    }
    if (value < minimum || value > 0x10FFFF || (value >= 0xD800 && value <= 0xDFFF)) {
        *at = i + 1;
        return INVALID;
    }
    *at = i + 1 + count;
    return value;
}

/* Names without the UTF-8 flag that are nonetheless valid UTF-8 with non-ASCII letters were
 * almost certainly written as UTF-8 (many tools forget the flag); CP437 would garble them. */
static bool looks_utf8(const uint8_t *text, size_t length) {
    bool high = false;
    for (size_t at = 0; at < length;) {
        high = high || text[at] >= 0x80;
        if (next_utf8(text, length, &at) == INVALID) {
            return false;
        }
    }
    return high;
}

static bool unsafe(uint32_t c) {
    /* Control characters, characters Windows does not allow in names, and the invisible
     * direction marks that can make "gpj.exe" look like "exe.jpg". */
    return c < 0x20 || c == 0x7F || c == '<' || c == '>' || c == ':' || c == '"' || c == '|' || c == '?' || c == '*' ||
        (c >= 0x80 && c < 0xA0) || (c >= 0x202A && c <= 0x202E) || (c >= 0x2066 && c <= 0x2069) || c == 0x200E || c == 0x200F;
}

static size_t put_utf8(uint8_t *out, uint32_t c) {
    if (c < 0x80) {
        out[0] = (uint8_t)c;
        return 1;
    } else if (c < 0x800) {
        out[0] = (uint8_t)(0xC0 | (c >> 6));
        out[1] = (uint8_t)(0x80 | (c & 0x3F));
        return 2;
    } else if (c < 0x10000) {
        out[0] = (uint8_t)(0xE0 | (c >> 12));
        out[1] = (uint8_t)(0x80 | ((c >> 6) & 0x3F));
        out[2] = (uint8_t)(0x80 | (c & 0x3F));
        return 3;
    }
    out[0] = (uint8_t)(0xF0 | (c >> 18));
    out[1] = (uint8_t)(0x80 | ((c >> 12) & 0x3F));
    out[2] = (uint8_t)(0x80 | ((c >> 6) & 0x3F));
    out[3] = (uint8_t)(0x80 | (c & 0x3F));
    return 4;
}

static uint8_t upper(uint8_t c) {
    return c >= 'a' && c <= 'z' ? (uint8_t)(c - 32) : c;
}

/* CON, PRN, AUX, NUL, COM1-9 and LPT1-9, with or without an extension, are devices on Windows.
 * So are COM¹ COM² COM³ and LPT¹ LPT² LPT³, and Windows ignores spaces before the extension,
 * so "CON .txt" is the device too. `segment` is UTF-8. */
static bool reserved(const uint8_t *segment, size_t length) {
    size_t base = 0;
    while (base < length && segment[base] != '.') base++;
    while (base > 0 && segment[base - 1] == ' ') base--;
    if (base == 5 && segment[3] == 0xC2 && (segment[4] == 0xB9 || segment[4] == 0xB2 || segment[4] == 0xB3)) {
        const uint8_t a = upper(segment[0]), b = upper(segment[1]), c = upper(segment[2]);
        return (a == 'C' && b == 'O' && c == 'M') || (a == 'L' && b == 'P' && c == 'T');
    }
    if (base == 3) {
        static const char names[4][4] = { "CON", "PRN", "AUX", "NUL" };
        for (size_t n = 0; n < 4; n++) {
            if (upper(segment[0]) == names[n][0] && upper(segment[1]) == names[n][1] && upper(segment[2]) == names[n][2]) {
                return true;
            }
        }
    } else if (base == 4 && segment[3] >= '1' && segment[3] <= '9') {
        const uint8_t a = upper(segment[0]), b = upper(segment[1]), c = upper(segment[2]);
        return (a == 'C' && b == 'O' && c == 'M') || (a == 'L' && b == 'P' && c == 'T');
    }
    return false;
}

size_t alloo_zip_clean_name(const uint8_t *name, size_t length, int utf8, uint8_t *out, size_t capacity, uint32_t *status) {
    if (out == NULL || status == NULL || (name == NULL && length != 0) || length > 65535u) {
        return 0;
    }
    *status = 0;
    if (capacity < length * 3 + 16) {
        return 0;
    }
    const bool as_utf8 = utf8 || looks_utf8(name, length);
    if (length != 0 && (name[length - 1] == '/' || name[length - 1] == '\\')) {
        *status |= ALLOO_ENTRY_DIRECTORY;
    }
    uint32_t renamed = 0;
    size_t in = 0, at = 0, segment = 0;
    bool in_segment = false;

    /* A drive letter ("C:") or a leading "/" would place the file outside the chosen folder. */
    if (length >= 2 && name[1] == ':' && ((name[0] | 32) >= 'a' && (name[0] | 32) <= 'z')) {
        in = 2;
        renamed = 1;
    }
    if (in < length && (name[in] == '/' || name[in] == '\\')) {
        renamed = 1;
    }

    for (;;) {
        const bool end = in >= length;
        uint32_t c = 0;
        if (!end) {
            if (as_utf8) {
                c = next_utf8(name, length, &in);
                if (c == INVALID) {
                    c = '_';
                    renamed = 1;
                }
            } else {
                c = name[in] < 0x80 ? name[in] : cp437[name[in] - 0x80];
                in++;
            }
        }
        if (end || c == '/' || c == '\\') {
            if (c == '\\') {
                renamed = 1;
            }
            if (in_segment) {
                /* Windows drops trailing dots and spaces; this also removes "." and "..". */
                const size_t before = at;
                while (at > segment && (out[at - 1] == '.' || out[at - 1] == ' ')) at--;
                if (at != before) {
                    renamed = 1;
                }
                if (at == segment) {
                    at = segment == 0 ? 0 : segment - 1;
                } else if (reserved(out + segment, at - segment)) {
                    if (capacity - at < 1) return 0;
                    memmove(out + segment + 1, out + segment, at - segment);
                    out[segment] = '_';
                    at++;
                    renamed = 1;
                }
                in_segment = false;
            }
            if (end) {
                break;
            }
            continue;
        }
        if (unsafe(c)) {
            c = '_';
            renamed = 1;
        }
        if (capacity - at < 5) {
            return 0;
        }
        if (!in_segment) {
            if (at != 0) {
                out[at++] = '/';
            }
            segment = at;
            in_segment = true;
        }
        at += put_utf8(out + at, c);
    }

    if (at == 0) {
        const bool folder = (*status & ALLOO_ENTRY_DIRECTORY) != 0;
        at = folder ? 6 : 4;
        memcpy(out, folder ? "folder" : "file", at);
        renamed = 1;
    }
    if (renamed) {
        *status |= ALLOO_ENTRY_RENAMED;
    }
    return at;
}
