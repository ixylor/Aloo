#include <stdbool.h>
#include <string.h>

#include "alloo_archive.h"
#include "zip_bytes.h"

enum {
    END_SIGNATURE = 0x06054b50u,
    END64_SIGNATURE = 0x06064b50u,
    LOCATOR_SIGNATURE = 0x07064b50u,
    CENTRAL_SIGNATURE = 0x02014b50u,
    LOCAL_SIGNATURE = 0x04034b50u,
    END_SIZE = 22,
    LOCATOR_SIZE = 20,
    CENTRAL_SIZE = 46,
    LOCAL_SIZE = 30,
};

/* ---- End of central directory -------------------------------------------------------- */

static int check_directory(uint64_t cd_offset, uint64_t cd_size, uint64_t entries, uint64_t end_offset) {
    if (cd_offset > end_offset || cd_size > end_offset - cd_offset) {
        return ALLOO_ZIP_DAMAGED;
    }
    if (entries > ALLOO_ZIP_MAX_ENTRIES || cd_size > ALLOO_ZIP_MAX_CENTRAL) {
        return ALLOO_ZIP_TOO_MANY;
    }
    /* Every entry takes at least 46 bytes of the directory. */
    if (entries * CENTRAL_SIZE > cd_size) {
        return ALLOO_ZIP_DAMAGED;
    }
    return ALLOO_ZIP_OK;
}

int alloo_zip_find_end(const uint8_t *tail, size_t tail_length, uint64_t file_size, uint8_t *info) {
    if (tail == NULL || info == NULL || tail_length > file_size) {
        return ALLOO_ZIP_ARGUMENT;
    }
    memset(info, 0, ALLOO_ZIP_INFO_SIZE);
    if (tail_length < END_SIZE) {
        return ALLOO_ZIP_NOT_ZIP;
    }
    const uint64_t tail_start = file_size - tail_length;
    /* Search backwards: the comment after the record is at most 65535 bytes. */
    size_t position = tail_length - END_SIZE;
    const size_t lowest = tail_length - END_SIZE > 65535u ? tail_length - END_SIZE - 65535u : 0;
    int found_error = ALLOO_ZIP_NOT_ZIP;
    for (;;) {
        const uint8_t *end = tail + position;
        if (read32(end) == END_SIGNATURE && read16(end + 20) <= tail_length - position - END_SIZE) {
            const uint64_t end_offset = tail_start + position;
            const uint32_t disk = read16(end + 4), cd_disk = read16(end + 6);
            const uint32_t disk_entries = read16(end + 8), entries = read16(end + 10);
            const uint32_t cd_size = read32(end + 12), cd_offset = read32(end + 16);
            const bool wide = entries == 0xffffu || disk_entries == 0xffffu || cd_size == 0xffffffffu || cd_offset == 0xffffffffu;
            const bool has_locator = position >= LOCATOR_SIZE && read32(end - LOCATOR_SIZE) == LOCATOR_SIGNATURE;
            write64(info + ALLOO_INFO_END_OFFSET, end_offset);
            if (has_locator) {
                const uint8_t *locator = end - LOCATOR_SIZE;
                const uint64_t record = read64(locator + 8);
                if (read32(locator + 4) != 0 || read32(locator + 16) > 1) {
                    return ALLOO_ZIP_SPLIT;
                }
                if (record > end_offset - LOCATOR_SIZE || end_offset - LOCATOR_SIZE - record < ALLOO_ZIP64_END_SIZE) {
                    return ALLOO_ZIP_DAMAGED;
                }
                write64(info + ALLOO_INFO_ZIP64_OFFSET, record);
                write32(info + ALLOO_INFO_ZIP64, 1);
                return ALLOO_ZIP_MORE;
            }
            if (wide && entries == 0xffffu && cd_offset != 0xffffffffu && cd_size != 0xffffffffu) {
                /* Exactly 65535 entries is allowed without ZIP64. */
            } else if (wide) {
                found_error = ALLOO_ZIP_DAMAGED;
                goto next;
            }
            if ((disk != 0 || cd_disk != 0) || disk_entries != entries) {
                return ALLOO_ZIP_SPLIT;
            }
            const int status = check_directory(cd_offset, cd_size, entries, end_offset);
            if (status == ALLOO_ZIP_OK) {
                write64(info + ALLOO_INFO_CD_OFFSET, cd_offset);
                write64(info + ALLOO_INFO_CD_SIZE, cd_size);
                write64(info + ALLOO_INFO_ENTRIES, entries);
                return ALLOO_ZIP_OK;
            }
            found_error = status;
        }
    next:
        if (position == lowest) {
            break;
        }
        position--;
    }
    return found_error;
}

int alloo_zip_read_end64(const uint8_t *record, size_t length, uint64_t file_size, uint8_t *info) {
    if (record == NULL || info == NULL) {
        return ALLOO_ZIP_ARGUMENT;
    }
    if (length < ALLOO_ZIP64_END_SIZE || read32(record) != END64_SIGNATURE) {
        return ALLOO_ZIP_DAMAGED;
    }
    const uint64_t record_size = read64(record + 4);
    const uint32_t disk = read32(record + 16), cd_disk = read32(record + 20);
    const uint64_t disk_entries = read64(record + 24), entries = read64(record + 32);
    const uint64_t cd_size = read64(record + 40), cd_offset = read64(record + 48);
    const uint64_t record_offset = read64(info + ALLOO_INFO_ZIP64_OFFSET);
    if (record_size < ALLOO_ZIP64_END_SIZE - 12 || record_offset >= file_size) {
        return ALLOO_ZIP_DAMAGED;
    }
    if (disk != 0 || cd_disk != 0 || disk_entries != entries) {
        return ALLOO_ZIP_SPLIT;
    }
    const int status = check_directory(cd_offset, cd_size, entries, record_offset);
    if (status != ALLOO_ZIP_OK) {
        return status;
    }
    write64(info + ALLOO_INFO_CD_OFFSET, cd_offset);
    write64(info + ALLOO_INFO_CD_SIZE, cd_size);
    write64(info + ALLOO_INFO_ENTRIES, entries);
    write32(info + ALLOO_INFO_ZIP64, 1);
    return ALLOO_ZIP_OK;
}

/* ---- Central directory --------------------------------------------------------------- */

typedef struct {
    uint64_t local_offset, compressed, size;
    uint32_t crc, status;
    uint16_t method, flags, time, date;
    const uint8_t *name;
    uint32_t name_length;
} central_entry;

/* Parses the entry at `*position`; on success moves `*position` past it. */
static int parse_central(const uint8_t *central, size_t length, size_t *position, central_entry *entry) {
    const size_t at = *position;
    if (length - at < CENTRAL_SIZE || read32(central + at) != CENTRAL_SIGNATURE) {
        return ALLOO_ZIP_DAMAGED;
    }
    const uint8_t *p = central + at;
    const uint32_t name_length = read16(p + 28), extra_length = read16(p + 30), comment_length = read16(p + 32);
    const size_t total = (size_t)CENTRAL_SIZE + name_length + extra_length + comment_length;
    if (length - at < total) {
        return ALLOO_ZIP_DAMAGED;
    }
    if (read16(p + 34) != 0 && read16(p + 34) != 0xffffu) {
        return ALLOO_ZIP_SPLIT;
    }
    const uint32_t made_by = read16(p + 4);
    *entry = (central_entry){
        .flags = (uint16_t)read16(p + 8), .method = (uint16_t)read16(p + 10),
        .time = (uint16_t)read16(p + 12), .date = (uint16_t)read16(p + 14),
        .crc = read32(p + 16), .compressed = read32(p + 20), .size = read32(p + 24),
        .local_offset = read32(p + 42), .name = p + CENTRAL_SIZE, .name_length = name_length,
    };
    /* ZIP64 extra field: present values follow in a fixed order. */
    const bool need_size = entry->size == 0xffffffffu, need_compressed = entry->compressed == 0xffffffffu;
    const bool need_offset = entry->local_offset == 0xffffffffu;
    const bool need_disk = read16(p + 34) == 0xffffu;
    if (need_size || need_compressed || need_offset || need_disk) {
        const uint8_t *extra = p + CENTRAL_SIZE + name_length;
        size_t left = extra_length;
        bool found = false;
        while (left >= 4) {
            const uint32_t id = read16(extra), size = read16(extra + 2);
            if (size > left - 4) {
                return ALLOO_ZIP_DAMAGED;
            }
            if (id == 0x0001u) {
                const uint8_t *field = extra + 4;
                size_t field_left = size;
                if (need_size) {
                    if (field_left < 8) return ALLOO_ZIP_DAMAGED;
                    entry->size = read64(field);
                    field += 8;
                    field_left -= 8;
                }
                if (need_compressed) {
                    if (field_left < 8) return ALLOO_ZIP_DAMAGED;
                    entry->compressed = read64(field);
                    field += 8;
                    field_left -= 8;
                }
                if (need_offset) {
                    if (field_left < 8) return ALLOO_ZIP_DAMAGED;
                    entry->local_offset = read64(field);
                    field += 8;
                    field_left -= 8;
                }
                if (need_disk) {
                    if (field_left < 4) return ALLOO_ZIP_DAMAGED;
                    if (read32(field) != 0) return ALLOO_ZIP_SPLIT;
                }
                found = true;
                break;
            }
            extra += 4 + size;
            left -= 4 + size;
        }
        if (!found) {
            return ALLOO_ZIP_DAMAGED;
        }
        entry->status |= ALLOO_ENTRY_ZIP64;
    }
    if (entry->flags & 0x0001u || entry->method == 99u) {
        entry->status |= ALLOO_ENTRY_ENCRYPTED;
    }
    if (entry->method != 0 && entry->method != 8) {
        entry->status |= ALLOO_ENTRY_UNSUPPORTED;
    }
    if (entry->method == 0 && entry->compressed != entry->size && !(entry->status & ALLOO_ENTRY_ENCRYPTED)) {
        entry->status |= ALLOO_ENTRY_BAD_RANGE;
    }
    /* Unix symbolic links: saving one could point outside the folder, so they are skipped. */
    if ((made_by >> 8) == 3 && ((read32(p + 38) >> 16) & 0xf000u) == 0xa000u) {
        entry->status |= ALLOO_ENTRY_LINK;
    }
    *position = at + total;
    return ALLOO_ZIP_OK;
}

size_t alloo_zip_scratch_size(uint32_t entries) {
    if (entries > ALLOO_ZIP_MAX_ENTRIES) {
        return 0;
    }
    size_t slots = 16;
    while (slots < (size_t)entries * 2) {
        slots *= 2;
    }
    /* Hash slots for names, then entry order sorted by offset. */
    return (slots + entries + 1) * sizeof(uint32_t);
}

static size_t table_slots(uint32_t entries) {
    return alloo_zip_scratch_size(entries) / sizeof(uint32_t) - entries - 1;
}

/* 3 bytes per stored byte at most, plus room for "_" prefixes, "file" and " (1234567)". */
static size_t name_room(uint32_t length) {
    return (size_t)length * 3 + 32;
}

size_t alloo_zip_names_size(const uint8_t *central, size_t length, const uint8_t *info) {
    if (central == NULL || info == NULL || length != read64(info + ALLOO_INFO_CD_SIZE)) {
        return 0;
    }
    const uint64_t entries = read64(info + ALLOO_INFO_ENTRIES);
    size_t position = 0, total = 0;
    for (uint64_t i = 0; i < entries; i++) {
        central_entry entry;
        if (parse_central(central, length, &position, &entry) != ALLOO_ZIP_OK) {
            return 0;
        }
        total += name_room(entry.name_length);
    }
    return total + 16;
}

static uint32_t fold(uint8_t byte) {
    return byte >= 'A' && byte <= 'Z' ? (uint32_t)byte + 32u : byte;
}

/* FNV-1a over the case-folded name, started from a per-archive seed and mixed at the end
 * (MurmurHash3's finaliser), so which names share a slot can't be worked out in advance. */
static uint32_t name_hash(const uint8_t *name, size_t length, uint32_t seed) {
    uint32_t hash = 2166136261u ^ seed;
    for (size_t i = 0; i < length; i++) {
        hash = (hash ^ fold(name[i])) * 16777619u;
    }
    hash ^= seed;
    hash ^= hash >> 16;
    hash *= 0x85ebca6bu;
    hash ^= hash >> 13;
    hash *= 0xc2b2ae35u;
    hash ^= hash >> 16;
    return hash;
}

static bool same_name(const uint8_t *a, size_t a_length, const uint8_t *b, size_t b_length) {
    if (a_length != b_length) {
        return false;
    }
    for (size_t i = 0; i < a_length; i++) {
        if (fold(a[i]) != fold(b[i])) {
            return false;
        }
    }
    return true;
}

typedef struct {
    uint32_t *slots;
    size_t mask;
    const uint8_t *records;
    const uint8_t *names;
    uint32_t seed;
} name_table;

/* Returns the slot holding this name, or the empty slot where it would go. */
static uint32_t *find_slot(const name_table *table, const uint8_t *name, size_t length) {
    size_t slot = name_hash(name, length, table->seed) & table->mask;
    for (;;) {
        uint32_t *value = &table->slots[slot];
        if (*value == 0) {
            return value;
        }
        const uint8_t *record = table->records + (size_t)(*value - 1) * ALLOO_ZIP_RECORD_SIZE;
        if (same_name(table->names + read32(record + ALLOO_RECORD_NAME), read32(record + ALLOO_RECORD_NAME_LENGTH), name, length)) {
            return value;
        }
        slot = (slot + 1) & table->mask;
    }
}

/* Writes " (n)" before the extension of the name at `name` (length `length`, room `capacity`). */
static size_t numbered_name(uint8_t *name, size_t length, size_t capacity, uint32_t number, uint8_t *out) {
    size_t stem = length;
    size_t slash = 0;
    for (size_t i = 0; i < length; i++) {
        if (name[i] == '/') slash = i + 1;
    }
    for (size_t i = length; i > slash + 1; i--) {
        if (name[i - 1] == '.') {
            stem = i - 1;
            break;
        }
    }
    char digits[12];
    size_t count = 0;
    do {
        digits[count++] = (char)('0' + number % 10);
        number /= 10;
    } while (number != 0);
    const size_t total = length + count + 3;
    if (total > capacity) {
        return 0;
    }
    memcpy(out, name, stem);
    size_t at = stem;
    out[at++] = ' ';
    out[at++] = '(';
    while (count != 0) out[at++] = (uint8_t)digits[--count];
    out[at++] = ')';
    memcpy(out + at, name + stem, length - stem);
    return total;
}

/* Heap sort of entry indexes by local header offset (no recursion, no allocation). */
static uint64_t offset_of(const uint8_t *records, uint32_t index) {
    return read64(records + (size_t)index * ALLOO_ZIP_RECORD_SIZE + ALLOO_RECORD_LOCAL_OFFSET);
}

static void sift_down(uint32_t *order, size_t start, size_t count, const uint8_t *records) {
    size_t root = start;
    while (root * 2 + 1 < count) {
        size_t child = root * 2 + 1;
        if (child + 1 < count && offset_of(records, order[child + 1]) > offset_of(records, order[child])) {
            child++;
        }
        if (offset_of(records, order[root]) >= offset_of(records, order[child])) {
            return;
        }
        const uint32_t swap = order[root];
        order[root] = order[child];
        order[child] = swap;
        root = child;
    }
}

static void sort_by_offset(uint32_t *order, size_t count, const uint8_t *records) {
    for (size_t i = count / 2; i-- > 0;) {
        sift_down(order, i, count, records);
    }
    for (size_t end = count; end > 1; end--) {
        const uint32_t swap = order[0];
        order[0] = order[end - 1];
        order[end - 1] = swap;
        sift_down(order, 0, end - 1, records);
    }
}

int32_t alloo_zip_read_central(const uint8_t *central, size_t length, const uint8_t *info,
    uint8_t *records, uint8_t *names, size_t names_capacity, uint32_t *scratch, uint32_t *names_used) {
    if (central == NULL || info == NULL || records == NULL || names == NULL || scratch == NULL || names_used == NULL) {
        return ALLOO_ZIP_ARGUMENT;
    }
    *names_used = 0;
    const uint64_t entries64 = read64(info + ALLOO_INFO_ENTRIES);
    const uint64_t cd_offset = read64(info + ALLOO_INFO_CD_OFFSET);
    if (length != read64(info + ALLOO_INFO_CD_SIZE)) {
        return ALLOO_ZIP_ARGUMENT;
    }
    if (entries64 > ALLOO_ZIP_MAX_ENTRIES || length > ALLOO_ZIP_MAX_CENTRAL) {
        return ALLOO_ZIP_TOO_MANY;
    }
    const uint32_t entries = (uint32_t)entries64;
    if (names_capacity > UINT32_MAX) {
        names_capacity = UINT32_MAX;
    }
    const size_t slots = table_slots(entries);
    memset(scratch, 0, alloo_zip_scratch_size(entries));
    name_table table = { scratch, slots - 1, records, names, read32(info + ALLOO_INFO_SEED) };
    uint32_t *order = scratch + slots;

    size_t position = 0, used = 0;
    for (uint32_t i = 0; i < entries; i++) {
        central_entry entry;
        const int status = parse_central(central, length, &position, &entry);
        if (status != ALLOO_ZIP_OK) {
            return status;
        }
        uint8_t *record = records + (size_t)i * ALLOO_ZIP_RECORD_SIZE;
        memset(record, 0, ALLOO_ZIP_RECORD_SIZE);
        const size_t room = names_capacity - used;
        if (room < name_room(entry.name_length)) {
            return ALLOO_ZIP_ARGUMENT;
        }
        uint32_t name_status = 0;
        size_t name_length = alloo_zip_clean_name(entry.name, entry.name_length, (entry.flags & 0x0800u) != 0,
            names + used, room, &name_status);
        if (name_length == 0) {
            return ALLOO_ZIP_ARGUMENT;
        }
        entry.status |= name_status;
        if (entry.flags & 0x0800u) {
            entry.status |= ALLOO_ENTRY_UTF8;
        }
        /* A folder entry with data is not a folder. */
        if ((entry.status & ALLOO_ENTRY_DIRECTORY) && entry.size != 0) {
            entry.status &= ~(uint32_t)ALLOO_ENTRY_DIRECTORY;
        }
        write64(record + ALLOO_RECORD_LOCAL_OFFSET, entry.local_offset);
        write64(record + ALLOO_RECORD_COMPRESSED, entry.compressed);
        write64(record + ALLOO_RECORD_SIZE, entry.size);
        write32(record + ALLOO_RECORD_CRC, entry.crc);
        write32(record + ALLOO_RECORD_NAME, (uint32_t)used);
        write32(record + ALLOO_RECORD_NAME_LENGTH, (uint32_t)name_length);
        write16(record + ALLOO_RECORD_METHOD, entry.method);
        write16(record + ALLOO_RECORD_FLAGS, entry.flags);
        write16(record + ALLOO_RECORD_TIME, entry.time);
        write16(record + ALLOO_RECORD_DATE, entry.date);
        write32(record + ALLOO_RECORD_RAW_CRC, alloo_crc32(entry.name, entry.name_length, 0));
        write32(record + ALLOO_RECORD_RAW_LENGTH, entry.name_length);

        /* Unique names (ignoring letter case, as Windows and macOS do). */
        uint32_t *slot = find_slot(&table, names + used, name_length);
        if (*slot != 0) {
            if (entry.status & ALLOO_ENTRY_DIRECTORY) {
                entry.status |= ALLOO_ENTRY_DUPLICATE;
            } else {
                /* Build "name (n).ext" after the current name, then move it into place. */
                uint8_t *candidate = names + used + name_length;
                const size_t candidate_room = room - name_length;
                size_t candidate_length = 0;
                /* Try (2) to (33), then numbers based on the entry's position, which are almost
                 * always free; a bounded number of tries keeps hostile archives fast. */
                for (uint32_t attempt = 0; attempt < 128; attempt++) {
                    const uint32_t number = attempt < 32 ? attempt + 2 : i + attempt + 2;
                    candidate_length = numbered_name(names + used, name_length, candidate_room, number, candidate);
                    if (candidate_length == 0) {
                        return ALLOO_ZIP_ARGUMENT;
                    }
                    slot = find_slot(&table, candidate, candidate_length);
                    if (*slot == 0) {
                        break;
                    }
                }
                if (*slot != 0) {
                    return ALLOO_ZIP_DAMAGED;
                }
                memmove(names + used, candidate, candidate_length);
                name_length = candidate_length;
                write32(record + ALLOO_RECORD_NAME_LENGTH, (uint32_t)name_length);
                entry.status |= ALLOO_ENTRY_DUPLICATE;
                *slot = i + 1;
            }
        } else {
            *slot = i + 1;
        }
        write32(record + ALLOO_RECORD_STATUS, entry.status);
        used += name_length;
        order[i] = i;
    }

    /* Each entry's data must lie before the directory and not overlap the next entry. Only the
     * smallest possible size is known here; alloo_zip_check_local checks the exact end. */
    sort_by_offset(order, entries, records);
    for (uint32_t k = 0; k < entries; k++) {
        uint8_t *record = records + (size_t)order[k] * ALLOO_ZIP_RECORD_SIZE;
        const uint64_t start = read64(record + ALLOO_RECORD_LOCAL_OFFSET);
        const uint64_t limit = k + 1 < entries ? offset_of(records, order[k + 1]) : cd_offset;
        const uint64_t compressed = read64(record + ALLOO_RECORD_COMPRESSED);
        const uint64_t header = (uint64_t)LOCAL_SIZE + read32(record + ALLOO_RECORD_RAW_LENGTH);
        uint32_t status = read32(record + ALLOO_RECORD_STATUS);
        /* Two entries sharing one header are both suspect. */
        const bool shared = k > 0 && offset_of(records, order[k - 1]) == start;
        if (shared || start > limit || limit - start < header || limit - start - header < compressed) {
            status |= ALLOO_ENTRY_BAD_RANGE;
        }
        write32(record + ALLOO_RECORD_STATUS, status);
        write64(record + ALLOO_RECORD_DATA_LIMIT, limit);
    }
    *names_used = (uint32_t)used;
    return (int32_t)entries;
}

/* ---- Local header -------------------------------------------------------------------- */

int alloo_zip_check_local(const uint8_t *local, size_t length, const uint8_t *record, uint64_t *value) {
    if (local == NULL || record == NULL || value == NULL) {
        return ALLOO_ZIP_ARGUMENT;
    }
    *value = 0;
    const uint32_t status = read32(record + ALLOO_RECORD_STATUS);
    if (status & ALLOO_ENTRY_ENCRYPTED) {
        return ALLOO_ZIP_ENCRYPTED;
    }
    if (status & ALLOO_ENTRY_UNSUPPORTED) {
        return ALLOO_ZIP_METHOD;
    }
    if (status & ALLOO_ENTRY_BAD_RANGE) {
        return ALLOO_ZIP_DAMAGED;
    }
    if (length < LOCAL_SIZE) {
        *value = LOCAL_SIZE;
        return ALLOO_ZIP_MORE;
    }
    if (read32(local) != LOCAL_SIGNATURE) {
        return ALLOO_ZIP_DAMAGED;
    }
    const uint32_t name_length = read16(local + 26), extra_length = read16(local + 28);
    const uint64_t header = (uint64_t)LOCAL_SIZE + name_length + extra_length;
    if (length < header) {
        *value = header;
        return ALLOO_ZIP_MORE;
    }
    if (read16(local + 6) & 0x0001u) {
        return ALLOO_ZIP_ENCRYPTED;
    }
    /* The local header must describe the same file as the central directory. */
    if (read16(local + 8) != read16(record + ALLOO_RECORD_METHOD) ||
        name_length != read32(record + ALLOO_RECORD_RAW_LENGTH) ||
        alloo_crc32(local + LOCAL_SIZE, name_length, 0) != read32(record + ALLOO_RECORD_RAW_CRC)) {
        return ALLOO_ZIP_DAMAGED;
    }
    const uint64_t start = read64(record + ALLOO_RECORD_LOCAL_OFFSET);
    const uint64_t limit = read64(record + ALLOO_RECORD_DATA_LIMIT);
    const uint64_t compressed = read64(record + ALLOO_RECORD_COMPRESSED);
    if (start > limit || limit - start < header || limit - start - header < compressed) {
        return ALLOO_ZIP_DAMAGED;
    }
    *value = start + header;
    return ALLOO_ZIP_OK;
}
