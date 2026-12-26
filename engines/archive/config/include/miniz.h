/*
 * Stand-in for miniz.h. Only the deflate and inflate parts of miniz are vendored
 * (third_party/miniz), so this header sets them up without the ZIP, zlib or stdio parts.
 */
#ifndef ALLOO_MINIZ_H
#define ALLOO_MINIZ_H

#define MINIZ_NO_STDIO
#define MINIZ_NO_TIME
#define MINIZ_NO_MALLOC
#define MINIZ_NO_ARCHIVE_APIS
#define MINIZ_NO_ZLIB_APIS
/* Byte-by-byte loads only: unaligned word loads would be undefined behaviour in C. */
#define MINIZ_USE_UNALIGNED_LOADS_AND_STORES 0
#define MINIZ_LITTLE_ENDIAN 1
#if defined(__wasm__)
#define MINIZ_HAS_64BIT_REGISTERS 0
#else
#define MINIZ_HAS_64BIT_REGISTERS 1
#endif

#include <stddef.h>

typedef unsigned long mz_ulong;

#define MZ_ADLER32_INIT (1)
#define MZ_CRC32_INIT (0)

enum { MZ_DEFAULT_STRATEGY = 0, MZ_FILTERED = 1, MZ_HUFFMAN_ONLY = 2, MZ_RLE = 3, MZ_FIXED = 4 };
enum { MZ_NO_COMPRESSION = 0, MZ_BEST_SPEED = 1, MZ_BEST_COMPRESSION = 9, MZ_UBER_COMPRESSION = 10, MZ_DEFAULT_LEVEL = 6, MZ_DEFAULT_COMPRESSION = -1 };
enum { MZ_NO_FLUSH = 0, MZ_PARTIAL_FLUSH = 1, MZ_SYNC_FLUSH = 2, MZ_FULL_FLUSH = 3, MZ_FINISH = 4, MZ_BLOCK = 5 };

#include "miniz_common.h"

/* Provided by engines/archive/src/inflate.c. */
mz_ulong mz_adler32(mz_ulong adler, const unsigned char *ptr, size_t buf_len);
mz_ulong mz_crc32(mz_ulong crc, const unsigned char *ptr, size_t buf_len);
void mz_free(void *p);

#include "miniz_tdef.h"
#include "miniz_tinfl.h"

#endif
