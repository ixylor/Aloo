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
    return flags;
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

/* A minimal Exif block that only says which way up the photo is. */
enum { ROTATION_SEGMENT = 36 };

static size_t write_rotation(uint8_t *data, size_t out, uint16_t orientation, bool clean) {
    static const uint8_t segment[ROTATION_SEGMENT] = {
        0xff, 0xe1, 0x00, 0x22, 'E', 'x', 'i', 'f', 0, 0,
        'M', 'M', 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
        0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00,
    };
    if (clean) {
        for (size_t i = 0; i < ROTATION_SEGMENT; ++i) data[out + i] = segment[i];
        data[out + 28] = (uint8_t)(orientation >> 8);
        data[out + 29] = (uint8_t)orientation;
    }
    return out + ROTATION_SEGMENT;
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
        uint32_t removed = 0;
        uint16_t orientation = 1;
        if (marker == 0xe1) {
            const uint8_t *payload = data + pos + 2;
            size_t size = segment - 2;
            removed = starts_with(payload, size, "Exif\0\0", 6)
                ? exif_details(payload, size, &orientation) : ALLOO_PHOTO_XMP;
        }
        if (marker == 0xed) removed = ALLOO_PHOTO_IPTC;
        if (marker == 0xfe) removed = ALLOO_PHOTO_TEXT;
        pos += segment;
        if (removed) {
            *details |= removed;
            /* Keep the photo the right way up. Bytes before `pos` are already read,
             * so the new block may only use the space the old one freed. */
            if (orientation != 1 && !kept_rotation && pos - out >= ROTATION_SEGMENT) {
                out = write_rotation(data, out, orientation, clean);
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
    bool saw_image = false;
    while (length - pos >= 12) {
        size_t size = read32(data + pos, false);
        if (size > length - pos - 12 || size > INT32_MAX) return 0;
        const uint8_t *type = data + pos + 4;
        size_t end = pos + size + 12;
        if (pos == 8 && (size != 13 || !starts_with(type, 4, "IHDR", 4))) return 0;
        uint32_t removed = 0;
        if (starts_with(type, 4, "eXIf", 4)) removed = exif_details(type + 4, size, NULL);
        if (starts_with(type, 4, "tIME", 4)) removed = ALLOO_PHOTO_TIME;
        if (starts_with(type, 4, "tEXt", 4) || starts_with(type, 4, "iTXt", 4) ||
            starts_with(type, 4, "zTXt", 4)) removed = ALLOO_PHOTO_TEXT;
        if (starts_with(type, 4, "IDAT", 4)) saw_image = true;
        if (starts_with(type, 4, "IEND", 4)) {
            if (end < length) *details |= ALLOO_PHOTO_TRAILING;
            return saw_image && size == 0 ? keep(data, out, pos, end, clean) : 0;
        }
        if (removed) *details |= removed;
        else out = keep(data, out, pos, end, clean);
        pos = end;
    }
    return 0;
}

static size_t webp(uint8_t *data, size_t length, uint32_t *details, bool clean) {
    size_t riff_size = read32(data + 4, true);
    if (riff_size < 4 || riff_size > length - 8) return 0;
    size_t limit = riff_size + 8, pos = 12, out = 12;
    bool saw_image = false;
    while (pos < limit) {
        if (limit - pos < 8) return 0;
        size_t size = read32(data + pos + 4, true);
        size_t padding = size & 1;
        if (size > limit - pos - 8 || padding > limit - pos - 8 - size) return 0;
        size_t end = pos + 8 + size + padding;
        const uint8_t *type = data + pos;
        if (starts_with(type, 4, "EXIF", 4)) *details |= exif_details(type + 8, size, NULL);
        else if (starts_with(type, 4, "XMP ", 4)) *details |= ALLOO_PHOTO_XMP;
        else {
            bool extended = starts_with(type, 4, "VP8X", 4);
            if (extended && size != 10) return 0;
            if (starts_with(type, 4, "VP8 ", 4) || starts_with(type, 4, "VP8L", 4) ||
                starts_with(type, 4, "ANMF", 4)) saw_image = true;
            size_t previous = out;
            out = keep(data, out, pos, end, clean);
            if (extended && clean) data[previous + 8] &= (uint8_t)~0x0c;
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

size_t alloo_photo_details(uint8_t *data, size_t length, uint32_t *details, int clean) {
    if (details == NULL) return 0;
    *details = 0;
    const char *ext = alloo_detect_ext(alloo_detect(data, length));
    if (ext == NULL) return 0;
    if (starts_with((const uint8_t *)ext, 4, "jpg", 4)) return jpeg(data, length, details, clean);
    if (starts_with((const uint8_t *)ext, 4, "png", 4)) return png(data, length, details, clean);
    if (starts_with((const uint8_t *)ext, 4, "webp", 4)) return webp(data, length, details, clean);
    return 0;
}
