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
/* Sides of a blank page, in points (1/72 inch). */
#define ALLOO_PDFEDIT_MIN_PAGE_SIDE 3
#define ALLOO_PDFEDIT_MAX_PAGE_SIDE 14400
/* Most pictures listed in one PDF. */
#define ALLOO_PDFEDIT_MAX_PICTURES 100000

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
  /* The password given does not open the PDF. */
  ALLOO_PDFEDIT_WRONG_PASSWORD = -7,
  /* Nothing could be recovered from a damaged PDF (no pages). */
  ALLOO_PDFEDIT_UNREPAIRABLE = -8,
};

/* What alloo_pdfedit_lock_state finds. */
enum alloo_pdfedit_lock {
  /* No protection at all. */
  ALLOO_PDFEDIT_LOCK_NONE = 0,
  /* Opens without a password, but has limits (printing, copying) set by an owner password. */
  ALLOO_PDFEDIT_LOCK_LIMITS = 1,
  /* A password is needed to open it. */
  ALLOO_PDFEDIT_LOCK_PASSWORD = 2,
};

/* Permissions for alloo_pdfedit_protect (combine with |). */
#define ALLOO_PDFEDIT_ALLOW_PRINT 1
#define ALLOO_PDFEDIT_ALLOW_COPY 2

/* What alloo_pdfedit_repair fixed (bits of `fixed`). */
#define ALLOO_PDFEDIT_FIXED_INDEX 1
#define ALLOO_PDFEDIT_FIXED_OTHER 2

/* Longest password taken, in bytes (UTF-8). */
#define ALLOO_PDFEDIT_MAX_PASSWORD 1024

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

/*
 * Like alloo_pdfedit_open, for a PDF that needs a password (UTF-8 bytes) to open. The document
 * kept open is a copy without the password, made in engine memory, so it can be read again
 * for each write; the password itself is never kept and never appears in a message. A PDF
 * without a password opens with any password. Returns a document number or a negative status
 * (ALLOO_PDFEDIT_WRONG_PASSWORD when it does not open).
 */
ALLOO_EXPORT(alloo_pdfedit_open_password)
int alloo_pdfedit_open_password(uint8_t *data, size_t length, const char *password, size_t password_length);

/*
 * Opens a new document of one empty page, `width` x `height` points
 * (ALLOO_PDFEDIT_MIN_PAGE_SIDE to ALLOO_PDFEDIT_MAX_PAGE_SIDE), to write blank pages with.
 * Returns a document number or a negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_open_blank)
int alloo_pdfedit_open_blank(uint32_t width, uint32_t height);

/*
 * Fills size[0..1] with the width and height in points of page `page` (from 0) as it is shown:
 * its crop box, turned by its own rotation. Returns ALLOO_PDFEDIT_OK or a negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_page_size)
int alloo_pdfedit_page_size(int document, uint32_t page, uint32_t *size);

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

/*
 * The functions below read `data` (which stays the caller's) for one job and leave the result
 * in the output buffer (`data` may be the previous output). Passwords are UTF-8 bytes; they
 * are never kept, and never appear in a message.
 */

/* An alloo_pdfedit_lock value for the PDF, or a negative status. */
ALLOO_EXPORT(alloo_pdfedit_lock_state)
int alloo_pdfedit_lock_state(const uint8_t *data, size_t length);

/*
 * Writes a copy of a protected PDF with no password and no limits. `password` opens it (the
 * user or owner password); a PDF that opens without a password takes an empty one. Returns the
 * number of pages, or ALLOO_PDFEDIT_WRONG_PASSWORD, or another negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_unlock)
int alloo_pdfedit_unlock(const uint8_t *data, size_t length, const char *password, size_t password_length);

/*
 * Writes a copy encrypted with AES-256 that needs `password` (not empty) to open. The owner
 * password is random and thrown away. `allow` is ALLOO_PDFEDIT_ALLOW_* bits. Returns the
 * number of pages or a negative status (ALLOO_PDFEDIT_ENCRYPTED if it already has one).
 */
ALLOO_EXPORT(alloo_pdfedit_protect)
int alloo_pdfedit_protect(const uint8_t *data, size_t length, const char *password, size_t password_length, int allow);

/*
 * Reads a damaged PDF as well as it can and writes it again cleanly. `fixed` (may be NULL)
 * gets ALLOO_PDFEDIT_FIXED_* bits. Returns the number of pages (1 or more), or
 * ALLOO_PDFEDIT_UNREPAIRABLE when no pages could be found, or another negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_repair)
int alloo_pdfedit_repair(const uint8_t *data, size_t length, uint32_t *fixed);

/*
 * Lists the document details in the output buffer as UTF-8 lines of tab-separated fields:
 * "info <key> <value>" for each document information entry, "xmp <bytes>" for XMP metadata,
 * "pieceinfo" for private application data and "thumbnails <count>" for page thumbnails.
 * Values are shortened and have no tabs or line breaks. Returns the number of lines.
 */
ALLOO_EXPORT(alloo_pdfedit_details)
int alloo_pdfedit_details(const uint8_t *data, size_t length);

/*
 * Writes a copy without the document information, XMP metadata and private application data
 * (and page thumbnails when `thumbnails` is not 0). Pages are unchanged. Returns the number of
 * pages or a negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_remove_details)
int alloo_pdfedit_remove_details(const uint8_t *data, size_t length, int thumbnails);

/*
 * Writes a copy with filled form fields and comments drawn into the pages, so they can no longer
 * be changed: fields without their own appearance get one drawn first, annotations that are not
 * printed are dropped, and the form is removed. `flattened` (may be NULL) gets the number of
 * annotations drawn in or dropped. Returns the number of pages or a negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_flatten)
int alloo_pdfedit_flatten(const uint8_t *data, size_t length, uint32_t *flattened);

/*
 * Making a PDF smaller. alloo_pdfedit_compress_open reads one PDF and lists the pictures whose
 * data can be made smaller; the caller reads each one (alloo_pdfedit_image_read), saves a
 * smaller JPEG of it if it likes (alloo_pdfedit_image_replace) and then writes the whole file
 * (alloo_pdfedit_compress_write) with packed objects and the strongest lossless compression.
 * Text, drawings, fonts, masks and pictures in other formats are never changed. One such
 * document is open at a time.
 */

/* What alloo_pdfedit_image_read gives for a picture. */
enum alloo_pdfedit_image_kind {
  /* JPEG data as it is stored. */
  ALLOO_PDFEDIT_IMAGE_JPEG = 1,
  /* Unpacked 8-bit pixels: `components` bytes per pixel (1 gray, 3 RGB), rows top to bottom. */
  ALLOO_PDFEDIT_IMAGE_PIXELS = 2,
};

/* Largest picture side and pixel count offered for making smaller; bigger ones are kept. */
#define ALLOO_PDFEDIT_MAX_IMAGE_SIDE 16384
#define ALLOO_PDFEDIT_MAX_IMAGE_PIXELS 50000000u
/* Number of values alloo_pdfedit_image_info fills in. */
#define ALLOO_PDFEDIT_IMAGE_INFO 7

/*
 * Reads a PDF to make it smaller. Takes ownership of `data` (from alloo_alloc) in every case,
 * like alloo_pdfedit_open, and closes any document opened here before. Returns the number of
 * pictures that can be made smaller (0 or more) or a negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_compress_open)
int alloo_pdfedit_compress_open(uint8_t *data, size_t length);

/*
 * Fills info[0..6] for picture `index`: kind, width, height, components (1 or 3), stored bytes
 * (at most 0xFFFFFFFF), and the width and height in points (1/72 inch) of the largest page that
 * shows it. Returns ALLOO_PDFEDIT_OK or a negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_image_info)
int alloo_pdfedit_image_info(uint32_t index, uint32_t *info);

/* Leaves the picture's data (see enum alloo_pdfedit_image_kind) in the output buffer. Returns its length or a negative status. */
ALLOO_EXPORT(alloo_pdfedit_image_read)
int alloo_pdfedit_image_read(uint32_t index);

/*
 * Replaces picture `index` with a colour (3 component) JPEG of `width` x `height` pixels. The
 * bytes are copied; `jpeg` stays the caller's. Its transparency mask, if any, is kept as it is.
 */
ALLOO_EXPORT(alloo_pdfedit_image_replace)
int alloo_pdfedit_image_replace(uint32_t index, const uint8_t *jpeg, size_t length, uint32_t width, uint32_t height);

/* Forgets every replacement: the document is read again from its original bytes. Returns the number of pictures. */
ALLOO_EXPORT(alloo_pdfedit_compress_reset)
int alloo_pdfedit_compress_reset(void);

/* Writes the document as it is now into the output buffer. Returns the number of pages or a negative status. */
ALLOO_EXPORT(alloo_pdfedit_compress_write)
int alloo_pdfedit_compress_write(void);

/* Closes the document and frees its bytes (also after alloo_pdfedit_pictures_open). */
ALLOO_EXPORT(alloo_pdfedit_compress_close)
void alloo_pdfedit_compress_close(void);

/*
 * Saving the pictures in a PDF. alloo_pdfedit_pictures_open reads a PDF (taking ownership of
 * `data` like alloo_pdfedit_compress_open, and using the same single slot) and lists every
 * picture drawn on its pages, each once; soft masks are read with their picture. For each one,
 * alloo_pdfedit_picture_info says how it can be read: JPEG pictures as the JPEG file they hold,
 * others as unpacked 8-bit pixels (alloo_pdfedit_image_read; gray, RGB, or indexed colours
 * looked up, 1 to 8 bits a sample) with an 8-bit gray transparency mask
 * (alloo_pdfedit_image_mask) when there is one. Pictures that cannot be read have kind 0 and
 * a reason. Returns the number of pictures or a negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_pictures_open)
int alloo_pdfedit_pictures_open(uint8_t *data, size_t length);

/* Why a picture cannot be saved (info[5] of alloo_pdfedit_picture_info). */
enum alloo_pdfedit_skip {
  ALLOO_PDFEDIT_SKIP_NONE = 0,
  /* JPEG 2000. */
  ALLOO_PDFEDIT_SKIP_JPX = 1,
  /* JBIG2 (black and white scans). */
  ALLOO_PDFEDIT_SKIP_JBIG2 = 2,
  /* CMYK colours (for printing presses). */
  ALLOO_PDFEDIT_SKIP_CMYK = 3,
  /* Another format or colour space. */
  ALLOO_PDFEDIT_SKIP_OTHER = 4,
  /* Larger than ALLOO_PDFEDIT_MAX_IMAGE_SIDE or ALLOO_PDFEDIT_MAX_IMAGE_PIXELS. */
  ALLOO_PDFEDIT_SKIP_TOO_LARGE = 5,
};

/* Number of values alloo_pdfedit_picture_info fills in. */
#define ALLOO_PDFEDIT_PICTURE_INFO 10

/*
 * Fills info[0..9] for picture `index`: kind (enum alloo_pdfedit_image_kind, or 0 when it
 * cannot be read), width, height, components of the pixels read (1 or 3), stored bytes, reason
 * (enum alloo_pdfedit_skip), 1 if it has a mask, the mask's width and height, and the first page
 * (from 1) that shows it. Returns ALLOO_PDFEDIT_OK or a negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_picture_info)
int alloo_pdfedit_picture_info(uint32_t index, uint32_t *info);

/* Leaves the picture's mask, width x height 8-bit values (255 = opaque), in the output buffer. Returns its length or a negative status. */
ALLOO_EXPORT(alloo_pdfedit_image_mask)
int alloo_pdfedit_image_mask(uint32_t index);

/* Largest text layer taken by alloo_pdfedit_text_layer, in bytes. */
#define ALLOO_PDFEDIT_MAX_LAYER (256u * 1024u * 1024u)

/*
 * Writes a copy with invisible text over some pages, so the words in scanned pages can be
 * found, selected and copied. The pages' own content is kept as it is (drawn first, in its own
 * graphics state). `password` opens a locked PDF (NULL or empty for none); the copy keeps the
 * original's lock.
 *
 * `layer` is a list of records, each made of four little-endian uint32 values: page (from 0),
 * picture width and height in pixels, and content length; then that many bytes of PDF page
 * content. The content is drawn in the page as it is shown (its crop box turned by its
 * rotation), scaled so that the picture's width x height pixels cover it, with the origin at
 * the bottom left corner. It may use the font /AllooText, a font whose glyphs are invisible,
 * 500/1000 em wide, with 2-byte codes that are the text's UTF-16 code units (copying the text
 * gives those letters back). Returns the number of pages or a negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_text_layer)
int alloo_pdfedit_text_layer(const uint8_t *data, size_t length, const char *password, size_t password_length,
                             const uint8_t *layer, size_t layer_length);

/*
 * Fills the output buffer with two doubles (in the machine's byte order; little-endian in
 * WebAssembly) for each page: its width and height in points as it is shown (its crop box,
 * turned by its rotation). Returns the number of pages or a negative status
 * (ALLOO_PDFEDIT_ENCRYPTED for any PDF with a password).
 */
ALLOO_EXPORT(alloo_pdfedit_page_sizes)
int alloo_pdfedit_page_sizes(const uint8_t *data, size_t length);

/* Kinds of picture in a stamp. */
enum alloo_pdfedit_stamp_picture {
  /* A JPEG file, kept as it is; `components` is 1 (gray) or 3 (colour). */
  ALLOO_PDFEDIT_STAMP_JPEG = 1,
  /* width x height RGBA pixels, rows top to bottom; `components` is 4. See-through pixels become a soft mask. */
  ALLOO_PDFEDIT_STAMP_RGBA = 2,
};

/* Most see-through levels and pictures in one stamp. */
#define ALLOO_PDFEDIT_MAX_STAMP_ALPHAS 64
#define ALLOO_PDFEDIT_MAX_STAMP_PICTURES 16

/*
 * Writes a copy with marks (watermarks, page numbers) drawn over some pages. The pages' own
 * content is kept as it is, drawn first in its own graphics state; the marks are drawn after it
 * as a form XObject of their own, so their resource names never clash with the page's.
 *
 * `stamp` is made of little-endian uint32 values and bytes:
 *   - a count of see-through levels, then each level in thousandths (0 clear to 1000 solid):
 *     graphics states /AllooA0, /AllooA1 … setting both the fill (/ca) and stroke (/CA) levels;
 *   - a count of pictures, then for each: kind (enum alloo_pdfedit_stamp_picture), width,
 *     height, components, byte length and the bytes: images /AllooP0, /AllooP1 … (at most
 *     ALLOO_PDFEDIT_MAX_IMAGE_SIDE a side and ALLOO_PDFEDIT_MAX_IMAGE_PIXELS);
 *   - then records of page (from 0, each page at most once), content length and that many bytes
 *     of PDF page content. The content is drawn on the page as it is shown, in points from its
 *     bottom left corner, and may use the levels, the pictures and the font /AllooF
 *     (Helvetica, WinAnsiEncoding).
 * The levels and pictures are stored once for all pages. Returns the number of pages or a
 * negative status (ALLOO_PDFEDIT_ENCRYPTED for any PDF with a password).
 */
ALLOO_EXPORT(alloo_pdfedit_stamp)
int alloo_pdfedit_stamp(const uint8_t *data, size_t length, const uint8_t *stamp, size_t stamp_length);

/*
 * Writes a copy with some pages cropped: `boxes` holds `count` records of five doubles: page
 * (from 0, each page at most once), then left, bottom, right and top in points on the page as it
 * is shown (from its bottom left corner). The box is kept inside the page and must be at least
 * ALLOO_PDFEDIT_MIN_PAGE_SIDE a side. It becomes the page's crop box and trim box (and its bleed
 * and art boxes, if it has them), in the page's own space whatever its rotation. Nothing is
 * removed: the hidden parts stay in the file. Returns the number of pages or a negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_crop)
int alloo_pdfedit_crop(const uint8_t *data, size_t length, const double *boxes, size_t count);

/* Most pages placed by one alloo_pdfedit_n_up call. */
#define ALLOO_PDFEDIT_MAX_N_UP 1000000u

/*
 * Pages per sheet: writes a new PDF of `sheets` blank sheets of `sheet_width` x `sheet_height`
 * points with pages of the PDF drawn on them. For place i, slots[2i] is the sheet (from 0) and
 * slots[2i + 1] the page (from 0); boxes[4i..4i+3] is the box on the sheet (left, bottom,
 * width, height in points). Each page is drawn as it is shown (its trim box, turned by its
 * rotation), as large as fits in its box and centred in it, as a form XObject made from the
 * page, so its content is not copied. When `border` (0 to 20 points) is not 0, a black line of
 * that width is drawn around each page. Printed comments are drawn into the pages first; the
 * form, bookmarks and page labels are left out, as they belong to the old pages. Returns the
 * number of sheets or a negative status.
 */
ALLOO_EXPORT(alloo_pdfedit_n_up)
int alloo_pdfedit_n_up(const uint8_t *data, size_t length, double sheet_width, double sheet_height,
                       uint32_t sheets, const uint32_t *slots, const double *boxes, size_t count, double border);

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
