#ifndef ALLOO_PDF_H
#define ALLOO_PDF_H

#include <stddef.h>
#include <stdint.h>

#if defined(__wasm__)
#define ALLOO_EXPORT(name) __attribute__((export_name(#name)))
#else
#define ALLOO_EXPORT(name)
#endif

/* Most pages in one document. */
#define ALLOO_PDF_MAX_PAGES 1000
/* Bytes the output buffer holds; every call writes less than this. */
#define ALLOO_PDF_OUTPUT_SIZE (128 * 1024)
/* Largest page side in hundredths of a point (200 inches, the PDF limit). */
#define ALLOO_PDF_PAGE_MAX 1440000
/* Smallest page side in hundredths of a point. */
#define ALLOO_PDF_PAGE_MIN 300
/* Largest file the 10-digit cross-reference offsets can describe. */
#define ALLOO_PDF_FILE_MAX 9999999999ULL

enum alloo_pdf_status {
  ALLOO_PDF_OK = 1,
  /* The JPEG header goes on past the bytes given: read more of the file. */
  ALLOO_PDF_MORE = 0,
  ALLOO_PDF_NOT_JPEG = -1,
  ALLOO_PDF_DAMAGED = -2,
  /* A JPEG PDF readers can't show as it is (12-bit, lossless, arithmetic coding, 2 colours). */
  ALLOO_PDF_UNSUPPORTED = -3,
  /* Calls made in the wrong order. */
  ALLOO_PDF_STATE = -4,
  /* Too many pages, or the file would be too large. */
  ALLOO_PDF_LIMIT = -5,
  ALLOO_PDF_ARGUMENT = -6,
};

/* What alloo_pdf_jpeg_info finds; all fields are 32-bit so the JS side reads them as a Uint32Array. */
struct alloo_pdf_jpeg {
  uint32_t width;
  uint32_t height;
  /* 1 (grey), 3 (colour) or 4 (CMYK). */
  uint32_t components;
  /* 1 when an Adobe APP14 segment is present: CMYK samples are stored inverted. */
  uint32_t adobe;
  /* Exif orientation, 1 to 8 (1 when absent or invalid). */
  uint32_t orientation;
  /* Bytes read up to and including the start-of-scan header. */
  uint32_t header;
};

/*
 * Reads the header of a JPEG (start of image up to the start of scan): its size, colour
 * components, Adobe marker and Exif orientation. `length` may be a prefix of the file;
 * ALLOO_PDF_MORE means the header continues past it. Never reads past `length`.
 */
ALLOO_EXPORT(alloo_pdf_jpeg_info)
int alloo_pdf_jpeg_info(const uint8_t *data, size_t length, struct alloo_pdf_jpeg *info);

/* The output buffer (ALLOO_PDF_OUTPUT_SIZE bytes) that the calls below write into. */
ALLOO_EXPORT(alloo_pdf_output)
const uint8_t *alloo_pdf_output(void);

/* The struct the wasm build's alloo_pdf_jpeg_info results can be kept in. */
ALLOO_EXPORT(alloo_pdf_info)
struct alloo_pdf_jpeg *alloo_pdf_info(void);

/*
 * Starts a new document (dropping any unfinished one). Writes the header and catalog to the
 * output buffer and returns how many bytes, or a negative status.
 */
ALLOO_EXPORT(alloo_pdf_begin)
int alloo_pdf_begin(void);

/*
 * Starts a page holding one JPEG of `jpeg_length` bytes described by `info` (from
 * alloo_pdf_jpeg_info). Sizes are in hundredths of a point: the page is page_w × page_h and
 * the picture, as it should be seen (after Exif orientation), fills the box at (x, y) of
 * box_w × box_h measured from the bottom-left corner. Writes the page, its drawing commands
 * and the image's dictionary up to "stream\n"; the caller then appends exactly `jpeg_length`
 * bytes of the JPEG and calls alloo_pdf_page_end. Returns bytes written or a negative status.
 */
ALLOO_EXPORT(alloo_pdf_page_start)
int alloo_pdf_page_start(const struct alloo_pdf_jpeg *info, uint32_t jpeg_length, int32_t page_w, int32_t page_h,
  int32_t x, int32_t y, int32_t box_w, int32_t box_h);

/* Ends the image stream of the current page. Returns bytes written or a negative status. */
ALLOO_EXPORT(alloo_pdf_page_end)
int alloo_pdf_page_end(void);

/*
 * Writes the page tree, document info, cross-reference table and trailer, and closes the
 * document. Returns bytes written or a negative status.
 */
ALLOO_EXPORT(alloo_pdf_finish)
int alloo_pdf_finish(void);

#endif
