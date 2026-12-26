/* Native tests for the archive engine. Built and run by `pnpm test:native`. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../src/alloo_archive.h"
#include "../src/zip_bytes.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

/* ---- A small in-memory ZIP writer built on the engine ---------------------------------- */

typedef struct {
    uint8_t *data;
    size_t length, capacity;
} buffer;

static void append(buffer *b, const void *data, size_t length) {
    if (b->length + length > b->capacity) {
        size_t capacity = b->capacity ? b->capacity : 1024;
        while (capacity < b->length + length) capacity *= 2;
        b->data = realloc(b->data, capacity);
        if (!b->data) { fputs("out of memory\n", stderr); exit(2); }
        b->capacity = capacity;
    }
    if (length) memcpy(b->data + b->length, data, length);
    b->length += length;
}

typedef struct {
    const char *name;
    const uint8_t *data;
    size_t length;
    int level; /* 0 = store */
} input_file;

typedef struct {
    char name[256];
    uint32_t crc, method;
    uint64_t compressed, size, offset;
} written;

static buffer deflate_all(const uint8_t *data, size_t length, int level, uint32_t *crc) {
    buffer out = { 0 };
    alloo_deflate *state = malloc(alloo_deflate_size());
    CHECK(alloo_deflate_init(state, level) == ALLOO_ZIP_OK);
    size_t at = 0;
    int status = ALLOO_ZIP_OK;
    while (status == ALLOO_ZIP_OK) {
        const size_t piece = length - at < 100000 ? length - at : 100000;
        const int last = at + piece == length;
        uint32_t result[2];
        status = alloo_deflate_run(state, data + at, piece, last, result);
        at += result[0];
        append(&out, alloo_deflate_output(state), result[1]);
        CHECK(status >= 0);
    }
    *crc = alloo_deflate_crc(state);
    free(state);
    return out;
}

static buffer build_zip(const input_file *files, size_t count) {
    buffer zip = { 0 }, central = { 0 };
    uint8_t header[400];
    for (size_t i = 0; i < count; i++) {
        const input_file *f = &files[i];
        uint32_t crc;
        buffer body = { 0 };
        if (f->level) {
            body = deflate_all(f->data, f->length, f->level, &crc);
        } else {
            crc = alloo_crc32(f->data, f->length, 0);
            append(&body, f->data, f->length);
        }
        const uint32_t method = f->level ? 8 : 0;
        const size_t name_length = strlen(f->name);
        const uint64_t offset = zip.length;
        const uint32_t when = (0x5a21u << 16) | 0x6000u;
        size_t n = alloo_zip_write_local(header, sizeof header, (const uint8_t *)f->name, name_length, method, crc, body.length, f->length, when);
        CHECK(n > 0);
        append(&zip, header, n);
        append(&zip, body.data, body.length);
        n = alloo_zip_write_central(header, sizeof header, (const uint8_t *)f->name, name_length, method, crc, body.length, f->length, when, offset);
        CHECK(n > 0);
        append(&central, header, n);
        free(body.data);
    }
    const uint64_t cd_offset = zip.length;
    append(&zip, central.data, central.length);
    const size_t n = alloo_zip_write_end(header, sizeof header, count, cd_offset, central.length);
    CHECK(n > 0);
    append(&zip, header, n);
    free(central.data);
    return zip;
}

/* ---- A reader that does what the browser does, all in memory ------------------------- */

typedef struct {
    int32_t entries;
    uint8_t *records;
    uint8_t *names;
    uint8_t info[ALLOO_ZIP_INFO_SIZE];
} listing;

static int list_zip(const uint8_t *zip, size_t length, listing *out) {
    memset(out, 0, sizeof *out);
    const size_t tail = length < ALLOO_ZIP_TAIL_SIZE ? length : ALLOO_ZIP_TAIL_SIZE;
    int status = alloo_zip_find_end(zip + length - tail, tail, length, out->info);
    if (status == ALLOO_ZIP_MORE) {
        const uint64_t at = read64(out->info + ALLOO_INFO_ZIP64_OFFSET);
        if (at > length) return ALLOO_ZIP_DAMAGED;
        status = alloo_zip_read_end64(zip + at, length - at < ALLOO_ZIP64_END_SIZE ? length - at : ALLOO_ZIP64_END_SIZE, length, out->info);
    }
    if (status != ALLOO_ZIP_OK) return status;
    const uint64_t cd_offset = read64(out->info + ALLOO_INFO_CD_OFFSET), cd_size = read64(out->info + ALLOO_INFO_CD_SIZE);
    const uint32_t entries = (uint32_t)read64(out->info + ALLOO_INFO_ENTRIES);
    const uint8_t *central = zip + cd_offset;
    const size_t names_size = alloo_zip_names_size(central, cd_size, out->info);
    if (names_size == 0) return ALLOO_ZIP_DAMAGED;
    out->records = malloc((size_t)entries * ALLOO_ZIP_RECORD_SIZE + 1);
    out->names = malloc(names_size);
    uint32_t *scratch = malloc(alloo_zip_scratch_size(entries));
    uint32_t used = 0;
    out->entries = alloo_zip_read_central(central, cd_size, out->info, out->records, out->names, names_size, scratch, &used);
    CHECK(out->entries < 0 || used <= names_size);
    free(scratch);
    return out->entries < 0 ? out->entries : ALLOO_ZIP_OK;
}

static void free_listing(listing *l) {
    free(l->records);
    free(l->names);
}

static const uint8_t *record_of(const listing *l, int32_t i) {
    return l->records + (size_t)i * ALLOO_ZIP_RECORD_SIZE;
}

static int name_is(const listing *l, int32_t i, const char *expected) {
    const uint8_t *r = record_of(l, i);
    const uint32_t length = read32(r + ALLOO_RECORD_NAME_LENGTH);
    return length == strlen(expected) && memcmp(l->names + read32(r + ALLOO_RECORD_NAME), expected, length) == 0;
}

/* Extracts entry `i` in pieces of `piece` bytes. Returns the final status; output in *out. */
static int extract(const uint8_t *zip, size_t length, const listing *l, int32_t i, size_t piece, uint64_t budget, buffer *out) {
    const uint8_t *r = record_of(l, i);
    const uint64_t local = read64(r + ALLOO_RECORD_LOCAL_OFFSET);
    uint64_t value = 0;
    if (local > length) return ALLOO_ZIP_DAMAGED;
    int status = alloo_zip_check_local(zip + local, length - local < 30 ? length - local : 30, r, &value);
    if (status == ALLOO_ZIP_MORE) {
        if (value > length - local) return ALLOO_ZIP_DAMAGED;
        status = alloo_zip_check_local(zip + local, (size_t)value, r, &value);
    }
    if (status != ALLOO_ZIP_OK) return status;
    alloo_inflate *state = malloc(alloo_inflate_size());
    status = alloo_inflate_init(state, read16(r + ALLOO_RECORD_METHOD), read64(r + ALLOO_RECORD_COMPRESSED),
        read64(r + ALLOO_RECORD_SIZE), read32(r + ALLOO_RECORD_CRC), budget);
    uint64_t at = value;
    const uint64_t end = value + read64(r + ALLOO_RECORD_COMPRESSED);
    while (status == ALLOO_ZIP_OK) {
        /* Like the browser: hand over what the file has, up to `piece` bytes. */
        const uint64_t want = end - at < piece ? end - at : piece;
        const size_t available = at >= length ? 0 : (size_t)(length - at < want ? length - at : want);
        size_t used = 0;
        int guard = 0;
        do {
            uint32_t result[3];
            status = alloo_inflate_run(state, zip + at + used, available - used, result);
            used += result[0];
            if (result[2] && out) append(out, alloo_inflate_window(state) + result[1], result[2]);
            if (result[0] == 0 && result[2] == 0 && status == ALLOO_ZIP_OK && ++guard > 2) {
                status = ALLOO_ZIP_DAMAGED; /* The data ended before the entry did. */
            }
        } while (status == ALLOO_ZIP_OK && (used < available || available == 0));
        at += used;
    }
    free(state);
    return status;
}

/* ---- Hand-made archives ------------------------------------------------------------- */

typedef struct {
    const char *name;
    uint16_t flags, method;
    uint64_t offset;
    uint32_t external;
    uint16_t made_by;
    uint32_t compressed, size, crc;
} raw_central;

static void put_central(buffer *b, const raw_central *c) {
    uint8_t h[46] = { 0 };
    const size_t n = strlen(c->name);
    write32(h, 0x02014b50u);
    write16(h + 4, c->made_by);
    write16(h + 6, 20);
    write16(h + 8, c->flags);
    write16(h + 10, c->method);
    write32(h + 16, c->crc);
    write32(h + 20, c->compressed);
    write32(h + 24, c->size);
    write16(h + 28, (uint32_t)n);
    write32(h + 38, c->external);
    write32(h + 42, (uint32_t)c->offset);
    append(b, h, 46);
    append(b, c->name, n);
}

static void put_local(buffer *b, const char *name, uint16_t flags, uint16_t method, const void *data, uint32_t length) {
    uint8_t h[30] = { 0 };
    const size_t n = strlen(name);
    write32(h, 0x04034b50u);
    write16(h + 4, 20);
    write16(h + 6, flags);
    write16(h + 8, method);
    write32(h + 14, alloo_crc32(data, length, 0));
    write32(h + 18, length);
    write32(h + 22, length);
    write16(h + 26, (uint32_t)n);
    append(b, h, 30);
    append(b, name, n);
    append(b, data, length);
}

static void put_end(buffer *b, uint32_t entries, uint64_t cd_offset, uint64_t cd_size) {
    uint8_t h[22];
    CHECK(alloo_zip_write_end(h, sizeof h, entries, cd_offset, cd_size) == 22);
    append(b, h, 22);
}

static uint32_t rng = 12345;
static uint8_t next_byte(void) {
    rng ^= rng << 13;
    rng ^= rng >> 17;
    rng ^= rng << 5;
    return (uint8_t)rng;
}

/* ---- Tests ------------------------------------------------------------------------- */

static void test_round_trip(void) {
    const size_t big_length = 300000;
    uint8_t *big = malloc(big_length);
    for (size_t i = 0; i < big_length; i++) big[i] = (i / 1000) % 3 == 0 ? next_byte() : (uint8_t)("abcabcabd"[i % 9]);
    const char *text = "Hello, archive! Hello, archive! Hello, archive!";
    for (int level = 0; level <= 9; level += (level == 0 ? 1 : 8)) {
        const input_file files[] = {
            { "empty.txt", (const uint8_t *)"", 0, level },
            { "docs/hello.txt", (const uint8_t *)text, strlen(text), level },
            { "data/big.bin", big, big_length, level },
            { "नमस्ते.txt", (const uint8_t *)"namaste", 7, level },
        };
        buffer zip = build_zip(files, 4);
        listing l;
        CHECK(list_zip(zip.data, zip.length, &l) == ALLOO_ZIP_OK);
        CHECK(l.entries == 4);
        for (int32_t i = 0; i < l.entries && i < 4; i++) {
            CHECK(name_is(&l, i, files[i].name));
            const uint32_t status = read32(record_of(&l, i) + ALLOO_RECORD_STATUS);
            CHECK((status & (ALLOO_ENTRY_RENAMED | ALLOO_ENTRY_BAD_RANGE | ALLOO_ENTRY_ENCRYPTED)) == 0);
            for (size_t piece = 1; piece <= 1u << 20; piece *= (piece < 64 ? 7 : 1024)) {
                if (piece < 64 && files[i].length > 1000) continue;
                buffer out = { 0 };
                CHECK(extract(zip.data, zip.length, &l, i, piece, UINT64_MAX, &out) == ALLOO_ZIP_DONE);
                CHECK(out.length == files[i].length && (out.length == 0 || memcmp(out.data, files[i].data, out.length) == 0));
                free(out.data);
            }
        }
        CHECK((read32(record_of(&l, 3) + ALLOO_RECORD_FLAGS) & 0x0800u) != 0);
        if (level == 9) {
            /* Deflate shrinks text and repeats. */
            CHECK(read64(record_of(&l, 2) + ALLOO_RECORD_COMPRESSED) < big_length / 2);
        }
        free_listing(&l);
        free(zip.data);
    }
    free(big);
}

static void test_truncation_and_damage(void) {
    const char *text = "Some text that compresses well. Some text that compresses well. Some text.";
    const input_file files[] = {
        { "a.txt", (const uint8_t *)text, strlen(text), 6 },
        { "folder/b.txt", (const uint8_t *)text, strlen(text), 0 },
    };
    buffer zip = build_zip(files, 2);
    int succeeded = 0;
    for (size_t prefix = 0; prefix < zip.length; prefix++) {
        uint8_t *cut = malloc(prefix + 1);
        memcpy(cut, zip.data, prefix);
        listing l;
        if (list_zip(cut, prefix, &l) == ALLOO_ZIP_OK) {
            for (int32_t i = 0; i < l.entries; i++) {
                buffer out = { 0 };
                if (extract(cut, prefix, &l, i, 7, UINT64_MAX, &out) == ALLOO_ZIP_DONE) succeeded++;
                free(out.data);
            }
        }
        free_listing(&l);
        free(cut);
    }
    /* No cut-off archive has a readable end record, so nothing comes out. */
    CHECK(succeeded == 0);

    /* Every single changed byte either fails cleanly or still gives the right data. */
    for (size_t at = 0; at < zip.length; at++) {
        for (int flip = 1; flip < 256; flip <<= 3) {
            zip.data[at] ^= (uint8_t)flip;
            listing l;
            if (list_zip(zip.data, zip.length, &l) == ALLOO_ZIP_OK) {
                for (int32_t i = 0; i < l.entries; i++) {
                    buffer out = { 0 };
                    if (extract(zip.data, zip.length, &l, i, 13, UINT64_MAX, &out) == ALLOO_ZIP_DONE) {
                        CHECK(out.length == strlen(text) && memcmp(out.data, text, out.length) == 0);
                    }
                    free(out.data);
                }
            }
            free_listing(&l);
            zip.data[at] ^= (uint8_t)flip;
        }
    }

    /* A deflate stream cut short inside an otherwise valid archive. */
    uint32_t crc;
    buffer body = deflate_all((const uint8_t *)text, strlen(text), 9, &crc);
    for (size_t cut = 0; cut < body.length; cut++) {
        alloo_inflate *state = malloc(alloo_inflate_size());
        CHECK(alloo_inflate_init(state, 8, cut, strlen(text), crc, UINT64_MAX) == ALLOO_ZIP_OK);
        int status;
        uint32_t result[3];
        size_t used = 0;
        int rounds = 0;
        do {
            status = alloo_inflate_run(state, body.data + used, cut - used, result);
            used += result[0];
        } while (status == ALLOO_ZIP_OK && ++rounds < 100);
        CHECK(status < 0);
        free(state);
    }
    free(body.data);
    free(zip.data);
}

static void test_names(void) {
    static const struct { const char *raw; int utf8; const char *clean; uint32_t flags; } cases[] = {
        { "../../evil.txt", 0, "evil.txt", ALLOO_ENTRY_RENAMED },
        { "a/../../b.txt", 0, "a/b.txt", ALLOO_ENTRY_RENAMED },
        { "/etc/passwd", 0, "etc/passwd", ALLOO_ENTRY_RENAMED },
        { "C:\\Windows\\System32\\evil.dll", 0, "Windows/System32/evil.dll", ALLOO_ENTRY_RENAMED },
        { "c:evil.txt", 0, "evil.txt", ALLOO_ENTRY_RENAMED },
        { "..\\..\\x.txt", 0, "x.txt", ALLOO_ENTRY_RENAMED },
        { "\\\\server\\share\\x", 0, "server/share/x", ALLOO_ENTRY_RENAMED },
        { "docs/./notes.txt", 0, "docs/notes.txt", ALLOO_ENTRY_RENAMED },
        { "docs/notes.txt", 0, "docs/notes.txt", 0 },
        { "docs/", 0, "docs", ALLOO_ENTRY_DIRECTORY },
        { "con.txt", 0, "_con.txt", ALLOO_ENTRY_RENAMED },
        { "dir/LPT1", 0, "dir/_LPT1", ALLOO_ENTRY_RENAMED },
        { "COM10.txt", 0, "COM10.txt", 0 },
        { "bad\001name?.txt", 0, "bad_name_.txt", ALLOO_ENTRY_RENAMED },
        { "a:b|c", 0, "b_c", ALLOO_ENTRY_RENAMED },
        { "ab:c*", 0, "ab_c_", ALLOO_ENTRY_RENAMED },
        { "name. . ", 0, "name", ALLOO_ENTRY_RENAMED },
        { "...", 0, "file", ALLOO_ENTRY_RENAMED },
        { "", 0, "file", ALLOO_ENTRY_RENAMED },
        { "../", 0, "folder", ALLOO_ENTRY_RENAMED | ALLOO_ENTRY_DIRECTORY },
        { "\x82t\x82.txt", 0, "\xc3\xa9t\xc3\xa9.txt", 0 },
        { "\x8e\x99\x9a", 0, "\xc3\x84\xc3\x96\xc3\x9c", 0 },
        { "\xe6\x97\xa5\xe6\x9c\xac.txt", 1, "\xe6\x97\xa5\xe6\x9c\xac.txt", 0 },
        { "\xe6\x97\xa5\xe6\x9c\xac.txt", 0, "\xe6\x97\xa5\xe6\x9c\xac.txt", 0 },
        { "bad\xff.txt", 1, "bad_.txt", ALLOO_ENTRY_RENAMED },
        { "\xc0\xaf..\xc0\xaf" "x", 1, "__..__x", ALLOO_ENTRY_RENAMED },
        { "photo\xe2\x80\xaegpj.exe", 1, "photo_gpj.exe", ALLOO_ENTRY_RENAMED },
    };
    uint8_t out[512];
    for (size_t i = 0; i < sizeof cases / sizeof cases[0]; i++) {
        uint32_t status = 99;
        const size_t length = strlen(cases[i].raw);
        const size_t n = alloo_zip_clean_name((const uint8_t *)cases[i].raw, length, cases[i].utf8, out, sizeof out, &status);
        const int ok = n == strlen(cases[i].clean) && memcmp(out, cases[i].clean, n) == 0 && status == cases[i].flags;
        if (!ok) fprintf(stderr, "name case %zu: got \"%.*s\" flags %u\n", i, (int)n, (const char *)out, status);
        CHECK(ok);
    }
    uint32_t status;
    CHECK(alloo_zip_clean_name((const uint8_t *)"abc", 3, 0, out, 10, &status) == 0); /* too little room */
    CHECK(alloo_zip_clean_name(NULL, 0, 0, out, sizeof out, &status) == 4);
}

static void test_zip_slip_archive(void) {
    buffer zip = { 0 }, central = { 0 };
    const char *names[] = { "../../../../tmp/evil.txt", "/abs.txt", "C:\\win.txt", "ok.txt" };
    uint64_t offsets[4];
    for (int i = 0; i < 4; i++) {
        offsets[i] = zip.length;
        put_local(&zip, names[i], 0, 0, "x", 1);
    }
    for (int i = 0; i < 4; i++) {
        put_central(&central, &(raw_central){ .name = names[i], .offset = offsets[i], .compressed = 1, .size = 1, .crc = alloo_crc32((const uint8_t *)"x", 1, 0) });
    }
    const uint64_t cd = zip.length;
    append(&zip, central.data, central.length);
    put_end(&zip, 4, cd, central.length);
    listing l;
    CHECK(list_zip(zip.data, zip.length, &l) == ALLOO_ZIP_OK && l.entries == 4);
    CHECK(name_is(&l, 0, "tmp/evil.txt"));
    CHECK(name_is(&l, 1, "abs.txt"));
    CHECK(name_is(&l, 2, "win.txt"));
    CHECK(name_is(&l, 3, "ok.txt"));
    for (int i = 0; i < 3; i++) CHECK(read32(record_of(&l, i) + ALLOO_RECORD_STATUS) & ALLOO_ENTRY_RENAMED);
    buffer out = { 0 };
    CHECK(extract(zip.data, zip.length, &l, 0, 64, UINT64_MAX, &out) == ALLOO_ZIP_DONE && out.length == 1);
    free(out.data);
    free_listing(&l);
    free(zip.data);
    free(central.data);
}

static void test_bombs(void) {
    const size_t length = 64u * 1024 * 1024;
    uint8_t *zeros = calloc(length, 1);
    uint32_t crc;
    buffer body = deflate_all(zeros, length, 1, &crc);
    CHECK(body.length < length / 500);
    /* Honest sizes: stopped by the ratio once past the floor. */
    for (int lie = 0; lie < 3; lie++) {
        alloo_inflate *state = malloc(alloo_inflate_size());
        const uint64_t declared = lie == 1 ? 1000 : length;
        const uint64_t budget = lie == 2 ? 1000000 : UINT64_MAX;
        int status = alloo_inflate_init(state, 8, body.length, declared, crc, budget);
        uint64_t produced = 0;
        size_t used = 0;
        while (status == ALLOO_ZIP_OK) {
            uint32_t result[3];
            status = alloo_inflate_run(state, body.data + used, body.length - used, result);
            used += result[0];
            produced += result[2];
        }
        if (lie == 0) {
            CHECK(status == ALLOO_ZIP_BOMB);
            CHECK(produced <= ALLOO_BOMB_FLOOR + ALLOO_INFLATE_WINDOW);
        } else if (lie == 1) {
            /* The directory says 1000 bytes: never more than that comes out. */
            CHECK(status == ALLOO_ZIP_DAMAGED);
            CHECK(produced <= 1000);
        } else {
            CHECK(status == ALLOO_ZIP_TOO_BIG);
            CHECK(produced == 0);
        }
        free(state);
    }
    /* Over the budget only while running (declared size within it). */
    alloo_inflate *state = malloc(alloo_inflate_size());
    CHECK(alloo_inflate_init(state, 0, 100, 100, 0, 50) == ALLOO_ZIP_TOO_BIG);
    free(state);
    free(body.data);
    free(zeros);
}

static void test_lying_headers(void) {
    const char *data = "hello";
    const uint32_t crc = alloo_crc32((const uint8_t *)data, 5, 0);
    /* Two central entries pointing at one local header ("overlapping files"). */
    {
        buffer zip = { 0 }, central = { 0 };
        put_local(&zip, "a.txt", 0, 0, data, 5);
        put_central(&central, &(raw_central){ .name = "a.txt", .offset = 0, .compressed = 5, .size = 5, .crc = crc });
        put_central(&central, &(raw_central){ .name = "b.txt", .offset = 0, .compressed = 5, .size = 5, .crc = crc });
        const uint64_t cd = zip.length;
        append(&zip, central.data, central.length);
        put_end(&zip, 2, cd, central.length);
        listing l;
        CHECK(list_zip(zip.data, zip.length, &l) == ALLOO_ZIP_OK && l.entries == 2);
        for (int32_t i = 0; i < 2; i++) {
            CHECK(read32(record_of(&l, i) + ALLOO_RECORD_STATUS) & ALLOO_ENTRY_BAD_RANGE);
            CHECK(extract(zip.data, zip.length, &l, i, 64, UINT64_MAX, NULL) == ALLOO_ZIP_DAMAGED);
        }
        free_listing(&l);
        free(zip.data);
        free(central.data);
    }
    /* Data running into the central directory; local name, method and encryption disagreeing. */
    struct { const char *local_name; uint16_t local_flags, local_method; uint32_t central_size; int expected; } cases[] = {
        { "a.txt", 0, 0, 5, ALLOO_ZIP_DONE },
        { "evil.txt", 0, 0, 5, ALLOO_ZIP_DAMAGED },
        { "a.txt", 0, 8, 5, ALLOO_ZIP_DAMAGED },
        { "a.txt", 1, 0, 5, ALLOO_ZIP_ENCRYPTED },
        { "a.txt", 0, 0, 500, ALLOO_ZIP_DAMAGED },
    };
    for (size_t k = 0; k < sizeof cases / sizeof cases[0]; k++) {
        buffer zip = { 0 }, central = { 0 };
        put_local(&zip, cases[k].local_name, cases[k].local_flags, cases[k].local_method, data, 5);
        put_central(&central, &(raw_central){ .name = "a.txt", .offset = 0, .compressed = cases[k].central_size, .size = cases[k].central_size, .crc = crc });
        const uint64_t cd = zip.length;
        append(&zip, central.data, central.length);
        put_end(&zip, 1, cd, central.length);
        listing l;
        CHECK(list_zip(zip.data, zip.length, &l) == ALLOO_ZIP_OK && l.entries == 1);
        CHECK(extract(zip.data, zip.length, &l, 0, 64, UINT64_MAX, NULL) == cases[k].expected);
        free_listing(&l);
        free(zip.data);
        free(central.data);
    }
    /* Wrong CRC in the directory. */
    {
        buffer zip = { 0 }, central = { 0 };
        put_local(&zip, "a.txt", 0, 0, data, 5);
        put_central(&central, &(raw_central){ .name = "a.txt", .compressed = 5, .size = 5, .crc = crc ^ 1 });
        const uint64_t cd = zip.length;
        append(&zip, central.data, central.length);
        put_end(&zip, 1, cd, central.length);
        listing l;
        CHECK(list_zip(zip.data, zip.length, &l) == ALLOO_ZIP_OK);
        CHECK(extract(zip.data, zip.length, &l, 0, 64, UINT64_MAX, NULL) == ALLOO_ZIP_CRC);
        free_listing(&l);
        free(zip.data);
        free(central.data);
    }
}

static void test_flags_and_duplicates(void) {
    buffer zip = { 0 }, central = { 0 };
    const char *names[] = { "a.txt", "A.TXT", "a.txt", "secret.txt", "packed.bin", "link", "dir/", "dir/" };
    const uint16_t flags[] = { 0, 0, 0, 1, 0, 0, 0, 0 };
    const uint16_t methods[] = { 0, 0, 0, 0, 12, 0, 0, 0 };
    uint64_t offsets[8];
    for (int i = 0; i < 8; i++) {
        offsets[i] = zip.length;
        put_local(&zip, names[i], flags[i], methods[i], i >= 6 ? "" : "x", i >= 6 ? 0 : 1);
    }
    for (int i = 0; i < 8; i++) {
        const uint32_t size = i >= 6 ? 0 : 1;
        put_central(&central, &(raw_central){ .name = names[i], .flags = flags[i], .method = methods[i], .offset = offsets[i],
            .compressed = size, .size = size, .crc = size ? alloo_crc32((const uint8_t *)"x", 1, 0) : 0,
            .made_by = i == 5 ? 0x031e : 0x0014, .external = i == 5 ? 0xa1ffu << 16 : 0 });
    }
    const uint64_t cd = zip.length;
    append(&zip, central.data, central.length);
    put_end(&zip, 8, cd, central.length);
    listing l;
    CHECK(list_zip(zip.data, zip.length, &l) == ALLOO_ZIP_OK && l.entries == 8);
    CHECK(name_is(&l, 0, "a.txt"));
    CHECK(name_is(&l, 1, "A (2).TXT"));
    CHECK(name_is(&l, 2, "a (3).txt"));
    CHECK(read32(record_of(&l, 1) + ALLOO_RECORD_STATUS) & ALLOO_ENTRY_DUPLICATE);
    CHECK(read32(record_of(&l, 2) + ALLOO_RECORD_STATUS) & ALLOO_ENTRY_DUPLICATE);
    CHECK(!(read32(record_of(&l, 0) + ALLOO_RECORD_STATUS) & ALLOO_ENTRY_DUPLICATE));
    CHECK(read32(record_of(&l, 3) + ALLOO_RECORD_STATUS) & ALLOO_ENTRY_ENCRYPTED);
    CHECK(extract(zip.data, zip.length, &l, 3, 64, UINT64_MAX, NULL) == ALLOO_ZIP_ENCRYPTED);
    CHECK(read32(record_of(&l, 4) + ALLOO_RECORD_STATUS) & ALLOO_ENTRY_UNSUPPORTED);
    CHECK(extract(zip.data, zip.length, &l, 4, 64, UINT64_MAX, NULL) == ALLOO_ZIP_METHOD);
    CHECK(read32(record_of(&l, 5) + ALLOO_RECORD_STATUS) & ALLOO_ENTRY_LINK);
    CHECK(read32(record_of(&l, 6) + ALLOO_RECORD_STATUS) & ALLOO_ENTRY_DIRECTORY);
    CHECK(name_is(&l, 6, "dir") && name_is(&l, 7, "dir"));
    CHECK(read32(record_of(&l, 7) + ALLOO_RECORD_STATUS) & ALLOO_ENTRY_DUPLICATE);
    for (int i = 0; i < 3; i++) CHECK(extract(zip.data, zip.length, &l, i, 64, UINT64_MAX, NULL) == ALLOO_ZIP_DONE);
    free_listing(&l);
    free(zip.data);
    free(central.data);
}

static void test_end_records(void) {
    uint8_t info[ALLOO_ZIP_INFO_SIZE];
    uint8_t small[10] = { 0 };
    CHECK(alloo_zip_find_end(small, sizeof small, sizeof small, info) == ALLOO_ZIP_NOT_ZIP);
    CHECK(alloo_zip_find_end(small, 20, 10, info) == ALLOO_ZIP_ARGUMENT);
    /* Empty archive. */
    uint8_t end[22];
    CHECK(alloo_zip_write_end(end, sizeof end, 0, 0, 0) == 22);
    CHECK(alloo_zip_find_end(end, 22, 22, info) == ALLOO_ZIP_OK && read64(info + ALLOO_INFO_ENTRIES) == 0);
    /* Split archives. */
    write16(end + 4, 1);
    CHECK(alloo_zip_find_end(end, 22, 22, info) == ALLOO_ZIP_SPLIT);
    write16(end + 4, 0);
    /* Directory said to start past the end. */
    write32(end + 16, 5);
    CHECK(alloo_zip_find_end(end, 22, 22, info) < 0);
    write32(end + 16, 0);
    /* More entries than a directory of this size can hold. */
    write16(end + 8, 3);
    write16(end + 10, 3);
    CHECK(alloo_zip_find_end(end, 22, 22, info) == ALLOO_ZIP_DAMAGED);
    /* A comment longer than what follows is not an end record. */
    uint8_t commented[30];
    CHECK(alloo_zip_write_end(commented, sizeof commented, 0, 0, 0) == 22);
    write16(commented + 20, 9);
    memset(commented + 22, 'c', 8);
    CHECK(alloo_zip_find_end(commented, 30, 30, info) == ALLOO_ZIP_NOT_ZIP);
    write16(commented + 20, 8);
    CHECK(alloo_zip_find_end(commented, 30, 30, info) == ALLOO_ZIP_OK);
}

static void test_zip64(void) {
    /* More than 65535 entries forces ZIP64 end records. */
    const size_t count = 70000;
    input_file *files = calloc(count, sizeof *files);
    char (*names)[16] = calloc(count, 16);
    for (size_t i = 0; i < count; i++) {
        snprintf(names[i], 16, "f%zu.txt", i);
        files[i] = (input_file){ names[i], (const uint8_t *)"z", 1, 0 };
    }
    buffer zip = build_zip(files, count);
    listing l;
    CHECK(list_zip(zip.data, zip.length, &l) == ALLOO_ZIP_OK);
    CHECK(l.entries == (int32_t)count);
    CHECK(read32(l.info + ALLOO_INFO_ZIP64) == 1);
    CHECK(name_is(&l, 69999, "f69999.txt"));
    buffer out = { 0 };
    CHECK(extract(zip.data, zip.length, &l, 69999, 64, UINT64_MAX, &out) == ALLOO_ZIP_DONE && out.length == 1);
    free(out.data);
    free_listing(&l);
    free(zip.data);
    free(files);
    free(names);

    /* Sizes and offsets past 4 GB, described without the data: an 8 GB "archive" whose last
     * bytes are the directory and end records. */
    const uint64_t file_size = 8ull << 30;
    uint8_t central[200], tail[200];
    const uint64_t local = 5ull << 30, size = 6ull << 30, compressed = (5ull << 29);
    const size_t cd_size = alloo_zip_write_central(central, sizeof central, (const uint8_t *)"huge.bin", 8, 8, 0, compressed, size, 0, local);
    CHECK(cd_size == 46 + 8 + 20); /* size and offset need ZIP64 fields; the compressed size does not */
    const uint64_t cd_offset = file_size - cd_size - ALLOO_ZIP_END_MAX;
    const size_t end_size = alloo_zip_write_end(tail, sizeof tail, 1, cd_offset, cd_size);
    CHECK(end_size == ALLOO_ZIP_END_MAX);
    uint8_t info[ALLOO_ZIP_INFO_SIZE];
    CHECK(alloo_zip_find_end(tail, end_size, file_size, info) == ALLOO_ZIP_MORE);
    CHECK(read64(info + ALLOO_INFO_ZIP64_OFFSET) == file_size - end_size);
    CHECK(alloo_zip_read_end64(tail, end_size, file_size, info) == ALLOO_ZIP_OK);
    CHECK(read64(info + ALLOO_INFO_CD_OFFSET) == cd_offset && read64(info + ALLOO_INFO_CD_SIZE) == cd_size);
    uint8_t records[ALLOO_ZIP_RECORD_SIZE], name_buffer[256];
    uint32_t scratch[64], used;
    CHECK(alloo_zip_scratch_size(1) <= sizeof scratch);
    CHECK(alloo_zip_read_central(central, cd_size, info, records, name_buffer, sizeof name_buffer, scratch, &used) == 1);
    CHECK(read64(records + ALLOO_RECORD_SIZE) == size);
    CHECK(read64(records + ALLOO_RECORD_COMPRESSED) == compressed);
    CHECK(read64(records + ALLOO_RECORD_LOCAL_OFFSET) == local);
    CHECK(read32(records + ALLOO_RECORD_STATUS) & ALLOO_ENTRY_ZIP64);
    CHECK(!(read32(records + ALLOO_RECORD_STATUS) & ALLOO_ENTRY_BAD_RANGE));
    /* A ZIP64 field that is too short. */
    write16(central + 46 + 8 + 2, 8);
    CHECK(alloo_zip_read_central(central, cd_size, info, records, name_buffer, sizeof name_buffer, scratch, &used) == ALLOO_ZIP_DAMAGED);

    /* Local header with ZIP64 sizes. */
    uint8_t header[100];
    CHECK(alloo_zip_write_local(header, sizeof header, (const uint8_t *)"x", 1, 8, 0, compressed, size, 0) == 30 + 1 + 20);
    CHECK(read32(header + 18) == 0xffffffffu && read64(header + 31 + 4) == size);
    CHECK(alloo_zip_write_local(header, 10, (const uint8_t *)"x", 1, 8, 0, 1, 1, 0) == 0);
    CHECK(alloo_zip_write_local(header, sizeof header, (const uint8_t *)"x", 0, 8, 0, 1, 1, 0) == 0);
    CHECK(alloo_zip_write_local(header, sizeof header, (const uint8_t *)"x", 1, 12, 0, 1, 1, 0) == 0);
}

/* Like extract(), but the zip bomb check also counts `input` and `output` bytes from files
 * already taken out in the same task. `*made` receives the bytes this file produced. */
static int extract_carried(const uint8_t *zip, size_t length, const listing *l, int32_t i, uint64_t input, uint64_t output, uint64_t *made) {
    const uint8_t *r = record_of(l, i);
    const uint64_t local = read64(r + ALLOO_RECORD_LOCAL_OFFSET);
    uint64_t value = 0;
    *made = 0;
    if (local > length) return ALLOO_ZIP_DAMAGED;
    int status = alloo_zip_check_local(zip + local, length - local < 30 ? length - local : 30, r, &value);
    if (status == ALLOO_ZIP_MORE) {
        if (value > length - local) return ALLOO_ZIP_DAMAGED;
        status = alloo_zip_check_local(zip + local, (size_t)value, r, &value);
    }
    if (status != ALLOO_ZIP_OK) return status;
    alloo_inflate *state = malloc(alloo_inflate_size());
    status = alloo_inflate_init(state, read16(r + ALLOO_RECORD_METHOD), read64(r + ALLOO_RECORD_COMPRESSED),
        read64(r + ALLOO_RECORD_SIZE), read32(r + ALLOO_RECORD_CRC), UINT64_MAX);
    if (status == ALLOO_ZIP_OK) status = alloo_inflate_carry(state, input, output);
    const uint64_t end = value + read64(r + ALLOO_RECORD_COMPRESSED);
    size_t used = (size_t)value;
    int guard = 0;
    while (status == ALLOO_ZIP_OK && guard < 3) {
        uint32_t result[3];
        status = alloo_inflate_run(state, zip + used, (size_t)(end - used), result);
        used += result[0];
        *made += result[2];
        guard = result[0] == 0 && result[2] == 0 ? guard + 1 : 0;
    }
    free(state);
    return status;
}

static void test_archive_bombs(void) {
    /* 100 files of 1 MB of zeros: each one alone is fine (far below the per-file floor), but
     * together they unpack to about 1000 times the archive's size. */
    enum { FILES = 100 };
    const size_t length = 1024u * 1024u;
    uint8_t *zeros = calloc(length, 1);
    input_file files[FILES];
    char names[FILES][16];
    for (int i = 0; i < FILES; i++) {
        snprintf(names[i], sizeof names[i], "part%03d.bin", i);
        files[i] = (input_file){ names[i], zeros, length, 9 };
    }
    buffer zip = build_zip(files, FILES);
    CHECK(zip.length < FILES * length / 500);
    listing l;
    CHECK(list_zip(zip.data, zip.length, &l) == ALLOO_ZIP_OK && l.entries == FILES);
    uint64_t input = 0, output = 0, made = 0;
    int status = ALLOO_ZIP_DONE;
    int32_t taken = 0;
    while (taken < FILES) {
        status = extract_carried(zip.data, zip.length, &l, taken, input, output, &made);
        if (status != ALLOO_ZIP_DONE) break;
        input += read64(record_of(&l, taken) + ALLOO_RECORD_COMPRESSED);
        output += made;
        taken++;
    }
    /* Stopped once past 64 MB in total, long before the 100 MB the archive holds. */
    CHECK(status == ALLOO_ZIP_BOMB);
    CHECK(output <= ALLOO_BOMB_TOTAL_FLOOR);
    CHECK(output + made <= ALLOO_BOMB_TOTAL_FLOOR + length);
    CHECK(taken >= 60 && taken <= 64);
    /* The same file alone is fine, and so is a total that is large but not out of proportion. */
    CHECK(extract_carried(zip.data, zip.length, &l, taken, 0, 0, &made) == ALLOO_ZIP_DONE && made == length);
    CHECK(extract_carried(zip.data, zip.length, &l, taken, 10u * 1024 * 1024, 1024u * 1024 * 1024, &made) == ALLOO_ZIP_DONE);
    /* Stored files count too: input equal to output never trips it. */
    alloo_inflate *state = malloc(alloo_inflate_size());
    CHECK(alloo_inflate_init(state, 0, 4, 4, alloo_crc32((const uint8_t *)"abcd", 4, 0), UINT64_MAX) == ALLOO_ZIP_OK);
    CHECK(alloo_inflate_carry(state, 3ull << 30, 3ull << 30) == ALLOO_ZIP_OK);
    uint32_t result[3];
    CHECK(alloo_inflate_run(state, (const uint8_t *)"abcd", 4, result) == ALLOO_ZIP_DONE);
    /* Totals that could overflow are refused. */
    CHECK(alloo_inflate_init(state, 0, 4, 4, 0, UINT64_MAX) == ALLOO_ZIP_OK);
    CHECK(alloo_inflate_carry(state, UINT64_MAX, 0) == ALLOO_ZIP_ARGUMENT);
    CHECK(alloo_inflate_carry(NULL, 0, 0) == ALLOO_ZIP_ARGUMENT);
    free(state);
    free_listing(&l);
    free(zip.data);
    free(zeros);
}

static void test_more_device_names(void) {
    static const struct { const char *raw; int utf8; const char *clean; uint32_t flags; } cases[] = {
        { "CON .txt", 0, "_CON .txt", ALLOO_ENTRY_RENAMED },
        { "nul   .tar.gz", 0, "_nul   .tar.gz", ALLOO_ENTRY_RENAMED },
        { "com\xc2\xb9.log", 1, "_com\xc2\xb9.log", ALLOO_ENTRY_RENAMED },
        { "dir/LPT\xc2\xb3", 1, "dir/_LPT\xc2\xb3", ALLOO_ENTRY_RENAMED },
        { "COM\xc2\xb2 .txt", 1, "_COM\xc2\xb2 .txt", ALLOO_ENTRY_RENAMED },
        { "COM\xfd.txt", 0, "_COM\xc2\xb2.txt", ALLOO_ENTRY_RENAMED }, /* CP437 0xFD is "²" */
        { "COM\xc2\xb9" "0.txt", 1, "COM\xc2\xb9" "0.txt", 0 },
        { "COM\xc2\xb4.txt", 1, "COM\xc2\xb4.txt", 0 },
        { "con x.txt", 0, "con x.txt", 0 },
        { "CONSOLE .txt", 0, "CONSOLE .txt", 0 },
        { " CON.txt", 0, " CON.txt", 0 },
    };
    uint8_t out[512];
    for (size_t i = 0; i < sizeof cases / sizeof cases[0]; i++) {
        uint32_t status = 99;
        const size_t length = strlen(cases[i].raw);
        const size_t n = alloo_zip_clean_name((const uint8_t *)cases[i].raw, length, cases[i].utf8, out, sizeof out, &status);
        const int ok = n == strlen(cases[i].clean) && memcmp(out, cases[i].clean, n) == 0 && status == cases[i].flags;
        if (!ok) fprintf(stderr, "device name case %zu: got \"%.*s\" flags %u\n", i, (int)n, (const char *)out, status);
        CHECK(ok);
    }
}

/* Lists `zip` with the name table seeded by `seed`. */
static int list_seeded(const uint8_t *zip, size_t length, uint32_t seed, listing *out) {
    memset(out, 0, sizeof *out);
    const size_t tail = length < ALLOO_ZIP_TAIL_SIZE ? length : ALLOO_ZIP_TAIL_SIZE;
    const int status = alloo_zip_find_end(zip + length - tail, tail, length, out->info);
    if (status != ALLOO_ZIP_OK) return status;
    write32(out->info + ALLOO_INFO_SEED, seed);
    const uint64_t cd_offset = read64(out->info + ALLOO_INFO_CD_OFFSET), cd_size = read64(out->info + ALLOO_INFO_CD_SIZE);
    const uint32_t entries = (uint32_t)read64(out->info + ALLOO_INFO_ENTRIES);
    const size_t names_size = alloo_zip_names_size(zip + cd_offset, cd_size, out->info);
    if (names_size == 0) return ALLOO_ZIP_DAMAGED;
    out->records = malloc((size_t)entries * ALLOO_ZIP_RECORD_SIZE + 1);
    out->names = malloc(names_size);
    uint32_t *scratch = malloc(alloo_zip_scratch_size(entries));
    uint32_t used = 0;
    out->entries = alloo_zip_read_central(zip + cd_offset, cd_size, out->info, out->records, out->names, names_size, scratch, &used);
    free(scratch);
    return out->entries < 0 ? out->entries : ALLOO_ZIP_OK;
}

static void test_name_seed(void) {
    /* The name table's hash is seeded per archive, so crafted names can't all land in one slot.
     * Whatever the seed, the names and duplicates come out the same. */
    enum { FILES = 300 };
    input_file files[FILES];
    char names[FILES][24];
    for (int i = 0; i < FILES; i++) {
        snprintf(names[i], sizeof names[i], i % 3 == 0 ? "Same.txt" : "dir%d/file%d.txt", i % 7, i);
        files[i] = (input_file){ names[i], (const uint8_t *)"x", 1, 0 };
    }
    buffer zip = build_zip(files, FILES);
    listing first, other;
    CHECK(list_seeded(zip.data, zip.length, 0, &first) == ALLOO_ZIP_OK && first.entries == FILES);
    const uint32_t seeds[] = { 1, 0x9e3779b9u, 0xffffffffu };
    for (size_t s = 0; s < sizeof seeds / sizeof seeds[0]; s++) {
        CHECK(list_seeded(zip.data, zip.length, seeds[s], &other) == ALLOO_ZIP_OK && other.entries == FILES);
        for (int32_t i = 0; i < FILES && other.entries == FILES; i++) {
            const uint8_t *a = record_of(&first, i), *b = record_of(&other, i);
            const uint32_t length = read32(a + ALLOO_RECORD_NAME_LENGTH);
            CHECK(length == read32(b + ALLOO_RECORD_NAME_LENGTH));
            CHECK(memcmp(first.names + read32(a + ALLOO_RECORD_NAME), other.names + read32(b + ALLOO_RECORD_NAME), length) == 0);
            CHECK(read32(a + ALLOO_RECORD_STATUS) == read32(b + ALLOO_RECORD_STATUS));
        }
        free_listing(&other);
    }
    CHECK(name_is(&first, 0, "Same.txt") && name_is(&first, 3, "Same (2).txt"));
    free_listing(&first);
    free(zip.data);
}

int main(void) {
    test_archive_bombs();
    test_more_device_names();
    test_name_seed();
    test_round_trip();
    test_truncation_and_damage();
    test_names();
    test_zip_slip_archive();
    test_bombs();
    test_lying_headers();
    test_flags_and_duplicates();
    test_end_records();
    test_zip64();
    if (failures) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    puts("native archive engine: all tests passed");
    return 0;
}
