#include "alloo_binary.h"

#include <stdbool.h>

static uint16_t read16(const uint8_t *p, bool little) {
    return little ? (uint16_t)(p[0] | (p[1] << 8)) : (uint16_t)((p[0] << 8) | p[1]);
}

static uint32_t read32(const uint8_t *p, bool little) {
    return little ? (uint32_t)read16(p, true) | (uint32_t)read16(p + 2, true) << 16
                  : (uint32_t)read16(p, false) << 16 | read16(p + 2, false);
}

static bool starts_with(const uint8_t *data, size_t length, const char *prefix, size_t count) {
    if (count > length) return false;
    for (size_t i = 0; i < count; ++i) {
        if (data[i] != (uint8_t)prefix[i]) return false;
    }
    return true;
}

static size_t ifd_entries(const uint8_t *tiff, size_t length, size_t offset, bool little) {
    if (offset < 8 || offset > length || length - offset < 2) return 0;
    size_t count = read16(tiff + offset, little);
    return count <= (length - offset - 2) / 12 ? count : 0;
}

static bool ascii_value(const uint8_t *entry, size_t length, bool little) {
    if (read16(entry + 2, little) != 2) return false;
    size_t count = read32(entry + 4, little);
    if (count <= 4) return count > 1;
    size_t offset = read32(entry + 8, little);
    return offset >= 8 && offset <= length && count <= length - offset;
}

/* Set by exif_details when the block holds nothing but the orientation. Never leaves this file:
 * the entry points turn it into ALLOO_PHOTO_EXIF or drop it. */
#define ROTATION_ONLY (UINT32_C(1) << 31)

/* True when IFD0 sits right after the header and holds at most a well-formed orientation
 * entry, followed by nothing or by a zero next-IFD pointer. Needs length >= 8. */
static bool rotation_only(const uint8_t *tiff, size_t length, bool little) {
    if (read32(tiff + 4, little) != 8 || length - 8 < 2) return false;
    size_t count = read16(tiff + 8, little);
    if (count > 1 || count > (length - 10) / 12) return false;
    if (count == 1) {
        const uint8_t *entry = tiff + 10;
        if (read16(entry, little) != 0x0112 || read16(entry + 2, little) != 3 ||
            read32(entry + 4, little) != 1 || read16(entry + 10, little) != 0) return false;
    }
    size_t end = 10 + 12 * count;
    size_t rest = length - end;
    return rest == 0 || (rest == 4 && read32(tiff + end, little) == 0);
}

/* Reads which details an Exif block holds. Every offset is checked against `length`.
 * When `orientation` is not NULL it receives the IFD0 orientation (1 when absent). */
static uint32_t exif_details(const uint8_t *tiff, size_t length, uint16_t *orientation) {
    uint32_t flags = ALLOO_PHOTO_EXIF;
    if (orientation) *orientation = 1;
    if (starts_with(tiff, length, "Exif\0\0", 6)) {
        tiff += 6;
        length -= 6;
    }
    if (length < 8) return flags;
    bool little = tiff[0] == 'I' && tiff[1] == 'I';
    if ((!little && (tiff[0] != 'M' || tiff[1] != 'M')) || read16(tiff + 2, little) != 42) {
        return flags;
    }

    size_t root = read32(tiff + 4, little);
    size_t exif = 0;
    size_t count = ifd_entries(tiff, length, root, little);
    for (size_t i = 0; i < count; ++i) {
        const uint8_t *entry = tiff + root + 2 + 12 * i;
        uint16_t tag = read16(entry, little);
        if (tag == 0x0110 && ascii_value(entry, length, little)) flags |= ALLOO_PHOTO_MODEL;
        if (tag == 0x9003 && ascii_value(entry, length, little)) flags |= ALLOO_PHOTO_DATE;
        if (tag == 0x0112 && orientation && read16(entry + 2, little) == 3 &&
            read32(entry + 4, little) == 1) {
            uint16_t value = read16(entry + 8, little);
            if (value >= 2 && value <= 8) *orientation = value;
        }
        if (read16(entry + 2, little) != 4 || read32(entry + 4, little) != 1) continue;
        size_t offset = read32(entry + 8, little);
        if (tag == 0x8825 && ifd_entries(tiff, length, offset, little)) flags |= ALLOO_PHOTO_GPS;
        if (tag == 0x8769) exif = offset;
    }
    count = ifd_entries(tiff, length, exif, little);
    for (size_t i = 0; i < count; ++i) {
        const uint8_t *entry = tiff + exif + 2 + 12 * i;
        if (read16(entry, little) == 0x9003 && ascii_value(entry, length, little)) {
            flags |= ALLOO_PHOTO_DATE;
            break;
        }
    }
    return flags == ALLOO_PHOTO_EXIF && rotation_only(tiff, length, little) ? ROTATION_ONLY : flags;
}

/* Retained bytes only move left, so forward copying also works when ranges overlap. */
static size_t keep(uint8_t *data, size_t to, size_t from, size_t end, bool clean) {
    if (clean && to != from) {
        for (size_t i = 0; i < end - from; ++i) data[to + i] = data[from + i];
    }
    return to + (end - from);
}

/* Skip stuffed FF bytes and restart markers inside the compressed scan. */
static size_t next_jpeg_marker(const uint8_t *data, size_t length, size_t pos) {
    while (pos < length) {
        if (data[pos++] != 0xff) continue;
        size_t marker = pos - 1;
        while (pos < length && data[pos] == 0xff) ++pos;
        if (pos == length) break;
        uint8_t code = data[pos++];
        if (code != 0 && (code < 0xd0 || code > 0xd7)) return marker;
    }
    return length;
}

/* A minimal Exif (TIFF) block that only says which way up the photo is: 26 bytes, or 22
 * without the optional next-IFD pointer when that is all the space there is. */
enum { ROTATION_TIFF = 26, ROTATION_TIFF_SHORT = 22 };

/* `room` is space already read and free to reuse; `header` is the block's own framing. */
static size_t rotation_size(size_t room, size_t header) {
    if (room >= header + ROTATION_TIFF) return ROTATION_TIFF;
    return room >= header + ROTATION_TIFF_SHORT ? ROTATION_TIFF_SHORT : 0;
}

static void put_rotation(uint8_t *out, uint16_t orientation, size_t size) {
    static const uint8_t tiff[ROTATION_TIFF] = {
        'M', 'M', 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
        0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00,
    };
    for (size_t i = 0; i < size; ++i) out[i] = tiff[i];
    out[18] = (uint8_t)(orientation >> 8);
    out[19] = (uint8_t)orientation;
}

/* The writers below fill exactly `header + size` bytes at `out`; callers get `size` from
 * rotation_size() with the space already read, so the writer never passes the reader. */
static size_t write_jpeg_rotation(uint8_t *data, size_t out, uint16_t orientation, size_t size,
                                  bool clean) {
    if (clean) {
        static const uint8_t header[10] = { 0xff, 0xe1, 0, 0, 'E', 'x', 'i', 'f', 0, 0 };
        for (size_t i = 0; i < 10; ++i) data[out + i] = header[i];
        data[out + 3] = (uint8_t)(size + 8);
        put_rotation(data + out + 10, orientation, size);
    }
    return out + 10 + size;
}

static size_t write_png_rotation(uint8_t *data, size_t out, uint16_t orientation, size_t size,
                                 bool clean) {
    if (clean) {
        static const uint8_t header[8] = { 0, 0, 0, 0, 'e', 'X', 'I', 'f' };
        for (size_t i = 0; i < 8; ++i) data[out + i] = header[i];
        data[out + 3] = (uint8_t)size;
        put_rotation(data + out + 8, orientation, size);
        uint32_t crc = alloo_crc32(data + out + 4, 4 + size, 0);
        for (size_t i = 0; i < 4; ++i) data[out + 8 + size + i] = (uint8_t)(crc >> (24 - 8 * i));
    }
    return out + 12 + size;
}

static size_t write_webp_rotation(uint8_t *data, size_t out, uint16_t orientation, size_t size,
                                  bool clean) {
    if (clean) {
        static const uint8_t header[8] = { 'E', 'X', 'I', 'F', 0, 0, 0, 0 };
        for (size_t i = 0; i < 8; ++i) data[out + i] = header[i];
        data[out + 4] = (uint8_t)size;
        put_rotation(data + out + 8, orientation, size);
    }
    return out + 8 + size;
}

/* APP blocks that change how the picture looks (JFIF, colour profile, Adobe colour info)
 * are kept; everything else in APP0 and APP2 to APP15 is removed. APP1 is handled apart. */
static uint32_t jpeg_app_details(uint8_t marker, const uint8_t *payload, size_t size) {
    if (marker == 0xe0) return starts_with(payload, size, "JFIF\0", 5) ? 0 : ALLOO_PHOTO_OTHER;
    if (marker == 0xe2) return starts_with(payload, size, "ICC_PROFILE\0", 12) ? 0 : ALLOO_PHOTO_OTHER;
    if (marker == 0xee) return starts_with(payload, size, "Adobe", 5) ? 0 : ALLOO_PHOTO_OTHER;
    if (marker == 0xeb && starts_with(payload, size, "JP", 2)) return ALLOO_PHOTO_C2PA;
    if (marker == 0xed) return ALLOO_PHOTO_IPTC;
    return marker >= 0xe3 && marker <= 0xef ? ALLOO_PHOTO_OTHER : 0;
}

static size_t jpeg(uint8_t *data, size_t length, uint32_t *details, bool clean) {
    size_t pos = 2, out = 2;
    bool in_scan = false, saw_scan = false, kept_rotation = false;
    while (pos < length) {
        if (in_scan) {
            size_t marker = next_jpeg_marker(data, length, pos);
            out = keep(data, out, pos, marker, clean);
            pos = marker;
            /* Image data that stops without an end marker is kept as it is. */
            if (pos == length) return out;
        }
        size_t start = pos;
        if (pos == length || data[pos++] != 0xff) return 0;
        while (pos < length && data[pos] == 0xff) ++pos;
        if (pos == length) return 0;
        uint8_t marker = data[pos++];
        if (marker == 0xd9) {
            if (pos < length) *details |= ALLOO_PHOTO_TRAILING;
            return saw_scan ? keep(data, out, start, pos, clean) : 0;
        }
        if (marker == 0x01) {
            out = keep(data, out, start, pos, clean);
            continue;
        }
        if (marker < 0xc0 || marker == 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) return 0;
        if (length - pos < 2) return 0;
        size_t segment = read16(data + pos, false);
        if (segment < 2 || segment > length - pos) return 0;
        uint16_t orientation = 1;
        const uint8_t *payload = data + pos + 2;
        size_t size = segment - 2;
        uint32_t removed = jpeg_app_details(marker, payload, size);
        if (marker == 0xe1) {
            removed = starts_with(payload, size, "Exif\0\0", 6)
                ? exif_details(payload, size, &orientation) : ALLOO_PHOTO_XMP;
        }
        if (marker == 0xfe) removed = ALLOO_PHOTO_TEXT;
        pos += segment;
        if (removed) {
            *details |= removed;
            /* Keep the photo the right way up. Bytes before `pos` are already read,
             * so the new block may only use the space the old one freed. */
            size_t rotation = rotation_size(pos - out, 10);
            if (orientation != 1 && !kept_rotation && rotation) {
                out = write_jpeg_rotation(data, out, orientation, rotation, clean);
                kept_rotation = true;
            }
        } else out = keep(data, out, start, pos, clean);
        in_scan = marker == 0xda || (in_scan && marker == 0xdc);
        if (marker == 0xda) saw_scan = true;
    }
    return 0;
}

static size_t png(uint8_t *data, size_t length, uint32_t *details, bool clean) {
    size_t pos = 8, out = 8;
    bool saw_image = false, kept_rotation = false;
    while (length - pos >= 12) {
        size_t size = read32(data + pos, false);
        if (size > length - pos - 12 || size > INT32_MAX) return 0;
        const uint8_t *type = data + pos + 4;
        size_t end = pos + size + 12;
        if (pos == 8 && (size != 13 || !starts_with(type, 4, "IHDR", 4))) return 0;
        uint32_t removed = 0;
        uint16_t orientation = 1;
        if (starts_with(type, 4, "eXIf", 4)) removed = exif_details(type + 4, size, &orientation);
        if (starts_with(type, 4, "caBX", 4)) removed = ALLOO_PHOTO_C2PA;
        if (starts_with(type, 4, "tIME", 4)) removed = ALLOO_PHOTO_TIME;
        if (starts_with(type, 4, "tEXt", 4) || starts_with(type, 4, "iTXt", 4) ||
            starts_with(type, 4, "zTXt", 4)) removed = ALLOO_PHOTO_TEXT;
        if (starts_with(type, 4, "IDAT", 4)) saw_image = true;
        if (starts_with(type, 4, "IEND", 4)) {
            if (end < length) *details |= ALLOO_PHOTO_TRAILING;
            return saw_image && size == 0 ? keep(data, out, pos, end, clean) : 0;
        }
        if (removed) {
            *details |= removed;
            /* As for JPG, the new chunk only reuses space that is already read. */
            size_t rotation = rotation_size(end - out, 12);
            if (orientation != 1 && !kept_rotation && rotation) {
                out = write_png_rotation(data, out, orientation, rotation, clean);
                kept_rotation = true;
            }
        } else out = keep(data, out, pos, end, clean);
        pos = end;
    }
    return 0;
}

static size_t webp(uint8_t *data, size_t length, uint32_t *details, bool clean) {
    size_t riff_size = read32(data + 4, true);
    if (riff_size < 4 || riff_size > length - 8) return 0;
    size_t limit = riff_size + 8, pos = 12, out = 12;
    bool saw_image = false, saw_extended = false, kept_rotation = false;
    size_t extended_at = 0;
    while (pos < limit) {
        if (limit - pos < 8) return 0;
        size_t size = read32(data + pos + 4, true);
        size_t padding = size & 1;
        if (size > limit - pos - 8 || padding > limit - pos - 8 - size) return 0;
        size_t end = pos + 8 + size + padding;
        const uint8_t *type = data + pos;
        if (starts_with(type, 4, "EXIF", 4)) {
            uint16_t orientation = 1;
            *details |= exif_details(type + 8, size, &orientation);
            /* Only an extended file can hold EXIF, and its flag must then say so. The new
             * chunk is even-sized and only reuses space that is already read. */
            size_t rotation = rotation_size(end - out, 8);
            if (orientation != 1 && !kept_rotation && saw_extended && rotation) {
                out = write_webp_rotation(data, out, orientation, rotation, clean);
                if (clean) data[extended_at + 8] |= 0x08;
                kept_rotation = true;
            }
        } else if (starts_with(type, 4, "XMP ", 4)) *details |= ALLOO_PHOTO_XMP;
        else if (starts_with(type, 4, "C2PA", 4)) *details |= ALLOO_PHOTO_C2PA;
        else {
            bool extended = starts_with(type, 4, "VP8X", 4);
            if (extended && size != 10) return 0;
            if (starts_with(type, 4, "VP8 ", 4) || starts_with(type, 4, "VP8L", 4) ||
                starts_with(type, 4, "ANMF", 4)) saw_image = true;
            size_t previous = out;
            out = keep(data, out, pos, end, clean);
            if (extended) {
                if (clean) data[previous + 8] &= (uint8_t)~0x0c;
                saw_extended = true;
                extended_at = previous;
            }
        }
        pos = end;
    }
    if (!saw_image) return 0;
    if (limit < length) *details |= ALLOO_PHOTO_TRAILING;
    if (clean) {
        uint32_t kept = (uint32_t)(out - 8);
        for (size_t i = 0; i < 4; ++i) data[4 + i] = (uint8_t)(kept >> (8 * i));
    }
    return out;
}

static size_t photo(uint8_t *data, size_t length, uint32_t *details, bool clean, bool any_exif) {
    if (details == NULL) return 0;
    *details = 0;
    const char *ext = alloo_detect_ext(alloo_detect(data, length));
    if (ext == NULL) return 0;
    size_t result = 0;
    if (starts_with((const uint8_t *)ext, 4, "jpg", 4)) result = jpeg(data, length, details, clean);
    else if (starts_with((const uint8_t *)ext, 4, "png", 4)) result = png(data, length, details, clean);
    else if (starts_with((const uint8_t *)ext, 4, "webp", 4)) result = webp(data, length, details, clean);
    if (*details & ROTATION_ONLY) {
        *details &= ~ROTATION_ONLY;
        if (any_exif) *details |= ALLOO_PHOTO_EXIF;
    }
    return result;
}

size_t alloo_photo_details(uint8_t *data, size_t length, uint32_t *details, int clean) {
    return photo(data, length, details, clean != 0, true);
}

size_t alloo_photo_report(uint8_t *data, size_t length, uint32_t *details, int clean) {
    return photo(data, length, details, clean != 0, false);
}
