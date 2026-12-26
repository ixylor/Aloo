#ifndef ALLOO_PDFEDIT_H
#define ALLOO_PDFEDIT_H

#include <stddef.h>
#include <stdint.h>

#if defined(__wasm__)
#define ALLOO_EXPORT(name) __attribute__((export_name(#name)))
#else
#define ALLOO_EXPORT(name)
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* Most documents open at once. */
#define ALLOO_PDFEDIT_MAX_DOCUMENTS 64
/* Most pages in one written document. */
#define ALLOO_PDFEDIT_MAX_PAGES 100000

enum alloo_pdfedit_status {
  ALLOO_PDFEDIT_OK = 0,
  /* The bytes are not a PDF that can be read. */
  ALLOO_PDFEDIT_DAMAGED = -1,
  /* The PDF is protected with a password. */
  ALLOO_PDFEDIT_ENCRYPTED = -2,
  /* A document number, page number or turn is out of range. */
  ALLOO_PDFEDIT_ARGUMENT = -3,
  ALLOO_PDFEDIT_MEMORY = -4,
  /* Too many documents open, or too many pages asked for. */
  ALLOO_PDFEDIT_LIMIT = -5,
  /* Anything else went wrong while writing. */
  ALLOO_PDFEDIT_FAILED = -6,
};

/* Memory for the buffers passed below (malloc and free). */
ALLOO_EXPORT(alloo_alloc)
void *alloo_alloc(size_t size);
ALLOO_EXPORT(alloo_free)
void alloo_free(void *pointer);

/*
 * Reads a PDF. Takes ownership of `data`, which must come from alloo_alloc, in every case: it
 * is freed by alloo_pdfedit_close, or straight away when opening fails. Returns a document
 * number (1 or more) or a negative status; a PDF with any kind of password gives
 * ALLOO_PDFEDIT_ENCRYPTED.
 */
ALLOO_EXPORT(alloo_pdfedit_open)
int alloo_pdfedit_open(uint8_t *data, size_t length);

/* Number of pages in an open document, or a negative status. */
ALLOO_EXPORT(alloo_pdfedit_pages)
int alloo_pdfedit_pages(int document);

/* Forgets an open document and frees its bytes. Unknown numbers are ignored. */
ALLOO_EXPORT(alloo_pdfedit_close)
void alloo_pdfedit_close(int document);

/*
 * Writes a new PDF made of `count` pages: page pages[i] (counted from 0) of document
 * documents[i], turned clockwise by turns[i] degrees (0, 90, 180 or 270; `turns` may be
 * NULL). The first document's catalog (bookmarks, forms, metadata) is kept; pages from the
 * others are copied in. A page may appear more than once. Returns ALLOO_PDFEDIT_OK and leaves
 * the file in the output buffer, or a negative status with a message.
 */
ALLOO_EXPORT(alloo_pdfedit_write)
int alloo_pdfedit_write(const int32_t *documents, const uint32_t *pages, const int32_t *turns, size_t count);

/* The last written file; valid until the next write or alloo_pdfedit_output_free. */
ALLOO_EXPORT(alloo_pdfedit_output)
const uint8_t *alloo_pdfedit_output(void);
ALLOO_EXPORT(alloo_pdfedit_output_size)
size_t alloo_pdfedit_output_size(void);
ALLOO_EXPORT(alloo_pdfedit_output_free)
void alloo_pdfedit_output_free(void);

/* A NUL-terminated description of the last failure ("" after success). */
ALLOO_EXPORT(alloo_pdfedit_message)
const char *alloo_pdfedit_message(void);

#ifdef __cplusplus
}
#endif

#endif
