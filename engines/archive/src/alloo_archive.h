#ifndef ALLOO_ARCHIVE_H
#define ALLOO_ARCHIVE_H

/*
 * ZIP reading and writing. Deflate and inflate come from miniz (third_party/miniz); the ZIP
 * structures, name cleaning and safety checks are here. Nothing in this engine reads a file:
 * the caller reads pieces of the archive and hands them over, so archives larger than memory
 * work as long as the central directory fits.
 */

#include <stddef.h>
#include <stdint.h>

#if defined(__wasm__)
#define ALLOO_EXPORT(name) __attribute__((export_name(#name)))
#else
#define ALLOO_EXPORT(name)
#endif

enum alloo_zip_status {
    ALLOO_ZIP_OK = 0,
    /* The stream or header is complete. */
    ALLOO_ZIP_DONE = 1,
    /* More bytes are needed: see each function. */
    ALLOO_ZIP_MORE = 2,
    ALLOO_ZIP_NOT_ZIP = -1,
    ALLOO_ZIP_DAMAGED = -2,
    ALLOO_ZIP_SPLIT = -3,
    ALLOO_ZIP_ENCRYPTED = -4,
    ALLOO_ZIP_METHOD = -5,
    ALLOO_ZIP_BOMB = -6,
    ALLOO_ZIP_TOO_MANY = -7,
    ALLOO_ZIP_CRC = -8,
    ALLOO_ZIP_ARGUMENT = -9,
    ALLOO_ZIP_TOO_BIG = -10,
};

/* Bits in an entry's status. */
enum alloo_zip_entry_flag {
    ALLOO_ENTRY_DIRECTORY = 1 << 0,
    ALLOO_ENTRY_ENCRYPTED = 1 << 1,
    ALLOO_ENTRY_UNSUPPORTED = 1 << 2,
    /* The stored name was changed to be safe (for example "../" or "C:\" removed). */
    ALLOO_ENTRY_RENAMED = 1 << 3,
    /* Another entry already had this name; " (2)" and so on was added. */
    ALLOO_ENTRY_DUPLICATE = 1 << 4,
    /* The entry's data overlaps another entry or lies outside the archive's data area. */
    ALLOO_ENTRY_BAD_RANGE = 1 << 5,
    ALLOO_ENTRY_UTF8 = 1 << 6,
    ALLOO_ENTRY_LINK = 1 << 7,
    ALLOO_ENTRY_ZIP64 = 1 << 8,
};

/* Most entries and the largest central directory read (bounded so the tables fit in memory). */
#define ALLOO_ZIP_MAX_ENTRIES 500000u
#define ALLOO_ZIP_MAX_CENTRAL (16u * 1024u * 1024u)
/* The end record and its comment are in the last 22 + 65535 bytes; a ZIP64 locator adds 20. */
#define ALLOO_ZIP_TAIL_SIZE (22u + 65535u + 20u)
#define ALLOO_ZIP64_END_SIZE 56u
/* Each entry is described by a fixed record; see ALLOO_RECORD_* offsets. */
#define ALLOO_ZIP_RECORD_SIZE 64u
/* Archive summary written by alloo_zip_find_end; see ALLOO_INFO_* offsets. */
#define ALLOO_ZIP_INFO_SIZE 48u

/* Little-endian fields of the info block. */
enum {
    ALLOO_INFO_CD_OFFSET = 0,     /* u64 */
    ALLOO_INFO_CD_SIZE = 8,       /* u64 */
    ALLOO_INFO_ENTRIES = 16,      /* u64 */
    ALLOO_INFO_ZIP64_OFFSET = 24, /* u64: where the ZIP64 end record is, when ALLOO_ZIP_MORE */
    ALLOO_INFO_END_OFFSET = 32,   /* u64: where the (first) end record starts */
    ALLOO_INFO_ZIP64 = 40,        /* u32: 1 for ZIP64 archives */
    /* u32: seed for the name table's hash, set by the caller (random per archive) before
     * alloo_zip_read_central, so names crafted to collide can't slow listing down. */
    ALLOO_INFO_SEED = 44,
};

/* Little-endian fields of an entry record. */
enum {
    ALLOO_RECORD_LOCAL_OFFSET = 0, /* u64 */
    ALLOO_RECORD_COMPRESSED = 8,   /* u64 */
    ALLOO_RECORD_SIZE = 16,        /* u64 */
    ALLOO_RECORD_CRC = 24,         /* u32 */
    ALLOO_RECORD_NAME = 28,        /* u32: offset of the cleaned UTF-8 name in the names buffer */
    ALLOO_RECORD_NAME_LENGTH = 32, /* u32 */
    ALLOO_RECORD_METHOD = 36,      /* u16 */
    ALLOO_RECORD_FLAGS = 38,       /* u16: general purpose bits as stored */
    ALLOO_RECORD_TIME = 40,        /* u16: MS-DOS time */
    ALLOO_RECORD_DATE = 42,        /* u16: MS-DOS date */
    ALLOO_RECORD_STATUS = 44,      /* u32: enum alloo_zip_entry_flag */
    ALLOO_RECORD_RAW_CRC = 48,     /* u32: CRC-32 of the stored name, to match the local header */
    ALLOO_RECORD_RAW_LENGTH = 52,  /* u32: length of the stored name */
    ALLOO_RECORD_DATA_LIMIT = 56,  /* u64: the entry's data must end at or before this offset */
};

/*
 * Finds the end of central directory record in the last `tail_length` bytes of an archive of
 * `file_size` bytes and fills `info` (ALLOO_ZIP_INFO_SIZE bytes). Returns ALLOO_ZIP_OK, or
 * ALLOO_ZIP_MORE when the archive is ZIP64: read ALLOO_ZIP64_END_SIZE bytes at
 * ALLOO_INFO_ZIP64_OFFSET and pass them to alloo_zip_read_end64. Otherwise an error.
 */
ALLOO_EXPORT(alloo_zip_find_end)
int alloo_zip_find_end(const uint8_t *tail, size_t tail_length, uint64_t file_size, uint8_t *info);
ALLOO_EXPORT(alloo_zip_read_end64)
int alloo_zip_read_end64(const uint8_t *record, size_t length, uint64_t file_size, uint8_t *info);

/* Bytes of scratch space alloo_zip_read_central needs for `entries` entries. */
ALLOO_EXPORT(alloo_zip_scratch_size)
size_t alloo_zip_scratch_size(uint32_t entries);
/* Largest names buffer alloo_zip_read_central can need for this central directory, or 0 if
 * the directory is not readable. */
ALLOO_EXPORT(alloo_zip_names_size)
size_t alloo_zip_names_size(const uint8_t *central, size_t length, const uint8_t *info);
/*
 * Reads the whole central directory (`length` bytes, read from ALLOO_INFO_CD_OFFSET) into
 * one record per entry plus cleaned, unique UTF-8 names. Returns the number of entries,
 * or an error. `names_used` receives the bytes of `names` used.
 */
ALLOO_EXPORT(alloo_zip_read_central)
int32_t alloo_zip_read_central(const uint8_t *central, size_t length, const uint8_t *info,
    uint8_t *records, uint8_t *names, size_t names_capacity, uint32_t *scratch, uint32_t *names_used);

/*
 * Checks an entry's local header against its record. Call with at least 30 bytes read at
 * ALLOO_RECORD_LOCAL_OFFSET: returns ALLOO_ZIP_MORE with `*value` set to the full header
 * length when more is needed, or ALLOO_ZIP_OK with `*value` set to the file offset where the
 * entry's data starts. Errors when the header disagrees with the central directory.
 */
ALLOO_EXPORT(alloo_zip_check_local)
int alloo_zip_check_local(const uint8_t *local, size_t length, const uint8_t *record, uint64_t *value);

/*
 * Cleans one stored name for saving: turns it into UTF-8 (CP437 unless `utf8`), treats "\" as a
 * folder separator and drops drive letters, leading "/", "." and ".." parts, and replaces
 * characters Windows cannot save. Returns the length written, 0 if `capacity` (at least
 * 3 * length + 16) is too small. `status` receives ALLOO_ENTRY_RENAMED and ALLOO_ENTRY_DIRECTORY.
 */
ALLOO_EXPORT(alloo_zip_clean_name)
size_t alloo_zip_clean_name(const uint8_t *name, size_t length, int utf8, uint8_t *out, size_t capacity, uint32_t *status);

/* ---- Inflating one entry ------------------------------------------------------------- */

#define ALLOO_INFLATE_WINDOW 32768u
/* An entry stops as a "zip bomb" once it has made more than this much output... */
#define ALLOO_BOMB_FLOOR (16u * 1024u * 1024u)
/* ...at more than this many output bytes per input byte. */
#define ALLOO_BOMB_RATIO 200u
/* The same ratio across all files taken out in one task stops it once their total output is
 * past this (see alloo_inflate_carry). */
#define ALLOO_BOMB_TOTAL_FLOOR (64u * 1024u * 1024u)

typedef struct alloo_inflate alloo_inflate;

ALLOO_EXPORT(alloo_inflate_size)
size_t alloo_inflate_size(void);
/*
 * Starts an entry: method 0 (stored) or 8 (deflate), sizes and CRC from the central directory,
 * and `budget`, the most output allowed. Never trusts the sizes for memory: output is made
 * ALLOO_INFLATE_WINDOW bytes at a time.
 */
ALLOO_EXPORT(alloo_inflate_init)
int alloo_inflate_init(alloo_inflate *state, uint32_t method, uint64_t compressed, uint64_t size, uint32_t crc, uint64_t budget);
/*
 * Counts `input` compressed bytes and `output` bytes already taken out in the same task (from
 * other files of the archive), so the zip bomb check also covers the task as a whole. Call after
 * alloo_inflate_init and before the first alloo_inflate_run.
 */
ALLOO_EXPORT(alloo_inflate_carry)
int alloo_inflate_carry(alloo_inflate *state, uint64_t input, uint64_t output);
/*
 * Feeds compressed bytes. result[0] = bytes used, result[1] = offset of new output inside
 * alloo_inflate_window(state), result[2] = its length. Call again with the unused bytes until
 * all are used and no output is made. Returns ALLOO_ZIP_OK (more to do), ALLOO_ZIP_DONE (the
 * entry is complete and its size and CRC match) or an error.
 */
ALLOO_EXPORT(alloo_inflate_run)
int alloo_inflate_run(alloo_inflate *state, const uint8_t *input, size_t length, uint32_t *result);
ALLOO_EXPORT(alloo_inflate_window)
const uint8_t *alloo_inflate_window(const alloo_inflate *state);

/* ---- Writing ------------------------------------------------------------------------- */

typedef struct alloo_deflate alloo_deflate;
#define ALLOO_DEFLATE_OUTPUT 65536u

ALLOO_EXPORT(alloo_deflate_size)
size_t alloo_deflate_size(void);
/* Level 1 (fastest) to 9 (smallest). */
ALLOO_EXPORT(alloo_deflate_init)
int alloo_deflate_init(alloo_deflate *state, int level);
/*
 * Compresses `length` bytes; `last` = 1 for the final piece (may be empty). result[0] = bytes
 * used, result[1] = bytes of output in alloo_deflate_output(state). Call again until all input
 * is used and, for the last piece, until ALLOO_ZIP_DONE.
 */
ALLOO_EXPORT(alloo_deflate_run)
int alloo_deflate_run(alloo_deflate *state, const uint8_t *input, size_t length, int last, uint32_t *result);
ALLOO_EXPORT(alloo_deflate_output)
const uint8_t *alloo_deflate_output(const alloo_deflate *state);
/* CRC-32 of all input so far. */
ALLOO_EXPORT(alloo_deflate_crc)
uint32_t alloo_deflate_crc(const alloo_deflate *state);

/* Header sizes for a name of `name_length` bytes, including room for ZIP64 fields. */
#define ALLOO_ZIP_LOCAL_MAX(name_length) (30u + (name_length) + 20u)
#define ALLOO_ZIP_CENTRAL_MAX(name_length) (46u + (name_length) + 28u)
#define ALLOO_ZIP_END_MAX (56u + 20u + 22u)

/* Writes a local header (sizes known, no data descriptor). Returns its length, or 0 if it does
 * not fit or the name is empty or longer than 65535 bytes. */
ALLOO_EXPORT(alloo_zip_write_local)
size_t alloo_zip_write_local(uint8_t *out, size_t capacity, const uint8_t *name, size_t name_length,
    uint32_t method, uint32_t crc, uint64_t compressed, uint64_t size, uint32_t dos_time);
ALLOO_EXPORT(alloo_zip_write_central)
size_t alloo_zip_write_central(uint8_t *out, size_t capacity, const uint8_t *name, size_t name_length,
    uint32_t method, uint32_t crc, uint64_t compressed, uint64_t size, uint32_t dos_time, uint64_t local_offset);
/* Writes the end records, with ZIP64 ones when the counts or offsets need them. */
ALLOO_EXPORT(alloo_zip_write_end)
size_t alloo_zip_write_end(uint8_t *out, size_t capacity, uint64_t entries, uint64_t central_offset, uint64_t central_size);

/* From engines/binary (shared source). */
ALLOO_EXPORT(alloo_crc32)
uint32_t alloo_crc32(const uint8_t *data, size_t length, uint32_t previous);
#if defined(__wasm__)
ALLOO_EXPORT(alloo_alloc)
void *alloo_alloc(size_t size);
ALLOO_EXPORT(alloo_free)
void alloo_free(void *ptr);
#endif

#endif
