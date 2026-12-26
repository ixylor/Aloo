#include <stdbool.h>
#include <string.h>

#include "alloo_archive.h"
#include "zip_bytes.h"

enum { MAX32 = 0xffffffffu, VERSION = 20, VERSION_ZIP64 = 45 };

static bool ascii(const uint8_t *name, size_t length) {
    for (size_t i = 0; i < length; i++) {
        if (name[i] >= 0x80) return false;
    }
    return true;
}

size_t alloo_zip_write_local(uint8_t *out, size_t capacity, const uint8_t *name, size_t name_length,
    uint32_t method, uint32_t crc, uint64_t compressed, uint64_t size, uint32_t dos_time) {
    if (out == NULL || name == NULL || name_length == 0 || name_length > 65535u || (method != 0 && method != 8)) {
        return 0;
    }
    const bool zip64 = compressed >= MAX32 || size >= MAX32;
    const size_t extra = zip64 ? 20 : 0;
    const size_t total = 30 + name_length + extra;
    if (capacity < total) {
        return 0;
    }
    write32(out, 0x04034b50u);
    write16(out + 4, zip64 ? VERSION_ZIP64 : VERSION);
    write16(out + 6, ascii(name, name_length) ? 0 : 0x0800u);
    write16(out + 8, method);
    write32(out + 10, dos_time);
    write32(out + 14, crc);
    write32(out + 18, zip64 ? MAX32 : (uint32_t)compressed);
    write32(out + 22, zip64 ? MAX32 : (uint32_t)size);
    write16(out + 26, (uint32_t)name_length);
    write16(out + 28, (uint32_t)extra);
    memcpy(out + 30, name, name_length);
    if (zip64) {
        uint8_t *field = out + 30 + name_length;
        write16(field, 0x0001u);
        write16(field + 2, 16);
        write64(field + 4, size);
        write64(field + 12, compressed);
    }
    return total;
}

size_t alloo_zip_write_central(uint8_t *out, size_t capacity, const uint8_t *name, size_t name_length,
    uint32_t method, uint32_t crc, uint64_t compressed, uint64_t size, uint32_t dos_time, uint64_t local_offset) {
    if (out == NULL || name == NULL || name_length == 0 || name_length > 65535u || (method != 0 && method != 8)) {
        return 0;
    }
    const bool wide_size = size >= MAX32, wide_compressed = compressed >= MAX32, wide_offset = local_offset >= MAX32;
    const size_t fields = (wide_size ? 8u : 0u) + (wide_compressed ? 8u : 0u) + (wide_offset ? 8u : 0u);
    const size_t extra = fields ? 4 + fields : 0;
    const size_t total = 46 + name_length + extra;
    if (capacity < total) {
        return 0;
    }
    const uint32_t version = fields ? VERSION_ZIP64 : VERSION;
    write32(out, 0x02014b50u);
    write16(out + 4, VERSION_ZIP64);
    write16(out + 6, version);
    write16(out + 8, ascii(name, name_length) ? 0 : 0x0800u);
    write16(out + 10, method);
    write32(out + 12, dos_time);
    write32(out + 16, crc);
    write32(out + 20, wide_compressed ? MAX32 : (uint32_t)compressed);
    write32(out + 24, wide_size ? MAX32 : (uint32_t)size);
    write16(out + 28, (uint32_t)name_length);
    write16(out + 30, (uint32_t)extra);
    write16(out + 32, 0);
    write16(out + 34, 0);
    write16(out + 36, 0);
    write32(out + 38, 0);
    write32(out + 42, wide_offset ? MAX32 : (uint32_t)local_offset);
    memcpy(out + 46, name, name_length);
    if (fields) {
        uint8_t *field = out + 46 + name_length;
        write16(field, 0x0001u);
        write16(field + 2, (uint32_t)fields);
        field += 4;
        if (wide_size) {
            write64(field, size);
            field += 8;
        }
        if (wide_compressed) {
            write64(field, compressed);
            field += 8;
        }
        if (wide_offset) {
            write64(field, local_offset);
        }
    }
    return total;
}

size_t alloo_zip_write_end(uint8_t *out, size_t capacity, uint64_t entries, uint64_t central_offset, uint64_t central_size) {
    if (out == NULL) {
        return 0;
    }
    const bool zip64 = entries >= 0xffffu || central_offset >= MAX32 || central_size >= MAX32;
    const size_t total = zip64 ? 56 + 20 + 22 : 22;
    if (capacity < total) {
        return 0;
    }
    uint8_t *at = out;
    if (zip64) {
        const uint64_t record = central_offset + central_size;
        write32(at, 0x06064b50u);
        write64(at + 4, 44);
        write16(at + 12, VERSION_ZIP64);
        write16(at + 14, VERSION_ZIP64);
        write32(at + 16, 0);
        write32(at + 20, 0);
        write64(at + 24, entries);
        write64(at + 32, entries);
        write64(at + 40, central_size);
        write64(at + 48, central_offset);
        at += 56;
        write32(at, 0x07064b50u);
        write32(at + 4, 0);
        write64(at + 8, record);
        write32(at + 16, 1);
        at += 20;
    }
    const uint32_t count = entries >= 0xffffu ? 0xffffu : (uint32_t)entries;
    write32(at, 0x06054b50u);
    write16(at + 4, 0);
    write16(at + 6, 0);
    write16(at + 8, count);
    write16(at + 10, count);
    write32(at + 12, central_size >= MAX32 ? MAX32 : (uint32_t)central_size);
    write32(at + 16, central_offset >= MAX32 ? MAX32 : (uint32_t)central_offset);
    write16(at + 20, 0);
    return total;
}
