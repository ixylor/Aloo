/* Draws PDF pages as pictures and reads their text with PDFium. One document is open at a time.

   Typical use: copy the file into memory from alloo_alloc, alloo_pdfrender_open it (with a
   password if it has one), alloo_pdfrender_render each wanted page and read the RGBA pixels,
   then alloo_pdfrender_close. The file's memory must stay untouched until the document is
   closed. Malformed files are reported with ALLOO_PDFRENDER_DAMAGED. */
#ifndef ALLOO_PDFRENDER_H
#define ALLOO_PDFRENDER_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum {
  ALLOO_PDFRENDER_OK = 0,
  ALLOO_PDFRENDER_DAMAGED = -1,          /* not a PDF, or too broken to read */
  ALLOO_PDFRENDER_PASSWORD_NEEDED = -2,  /* locked with a password and none was given */
  ALLOO_PDFRENDER_WRONG_PASSWORD = -3,   /* locked, and the password given does not open it */
  ALLOO_PDFRENDER_UNSUPPORTED = -4,      /* uses a lock (security handler) PDFium cannot open */
  ALLOO_PDFRENDER_TOO_LARGE = -5,        /* the picture asked for is over the size limit */
  ALLOO_PDFRENDER_NO_MEMORY = -6,
  ALLOO_PDFRENDER_BAD_ARGUMENT = -7,     /* no open document, page out of range, bad size */
};

/* Largest picture alloo_pdfrender_render makes: 64 million pixels, at most 32768 a side. */
#define ALLOO_PDFRENDER_MAX_PIXELS (64u * 1024u * 1024u)
#define ALLOO_PDFRENDER_MAX_SIDE 32768

void *alloo_alloc(size_t size);
void alloo_free(void *pointer);

/* Opens `length` bytes of PDF. `password` is a NUL-terminated string or NULL; it is used only
   to open the file and its bytes are wiped from the engine's copy when the document is closed.
   Closes any document already open. Returns the page count (0 or more) or an error. */
int32_t alloo_pdfrender_open(const uint8_t *data, uint32_t length, const char *password);

/* Number of pages of the open document, or an error. */
int32_t alloo_pdfrender_page_count(void);

/* Writes the page's width and height in points (1/72 inch), as shown (after its own
   rotation), to size[0] and size[1]. */
int32_t alloo_pdfrender_page_size(int32_t page, float *size);

/* Draws page `page` (from 0) to fit width x height pixels on white, turned clockwise by
   `quarter_turns` (0-3) on top of the page's own rotation. Pixels are RGBA, 4 bytes each,
   rows top to bottom with no padding. */
int32_t alloo_pdfrender_render(int32_t page, int32_t width, int32_t height, int32_t quarter_turns);

/* The last picture made by alloo_pdfrender_render (NULL when there is none). */
uint8_t *alloo_pdfrender_pixels(void);
int32_t alloo_pdfrender_width(void);
int32_t alloo_pdfrender_height(void);

/* Frees the last picture. */
void alloo_pdfrender_release(void);

/* Most characters alloo_pdfrender_text reads from one page. */
#define ALLOO_PDFRENDER_MAX_TEXT_CHARS (4 * 1024 * 1024)

/* Reads the words of page `page` (from 0) in the order PDFium finds them, as UTF-16 code units.
   Letters come out as the PDF's own Unicode mapping gives them, so Hindi and other scripts are
   ordinary Unicode text. Lines are separated by U+000A; a word broken with a hyphen at the end of
   a line ends its line with "-". For each line, four floats (left, top, right, bottom, in points
   from the page's bottom left corner) give the box around its characters; a line with no drawn
   characters has all four at 0. Returns the number of code units (0 for a page with no text,
   such as a scan) or an error. The text stays until the next call to this function,
   alloo_pdfrender_text_release or alloo_pdfrender_close. */
int32_t alloo_pdfrender_text(int32_t page);
/* The last text read (NULL when there is none), its line count and its line boxes. */
const uint16_t *alloo_pdfrender_text_units(void);
int32_t alloo_pdfrender_text_lines(void);
const float *alloo_pdfrender_text_boxes(void);
/* Frees the last text read. */
void alloo_pdfrender_text_release(void);

/* Floats per word given by alloo_pdfrender_words. */
#define ALLOO_PDFRENDER_WORD_FLOATS 7

/* Reads the words of page `page` (from 0), for laying the page out again. Each word is followed
   by U+000A in the text units; spaces are left out, and letters far apart with no space between
   them (such as table cells) are separate words. A word broken with a hyphen at the end of a
   line ends with "-". For each word, ALLOO_PDFRENDER_WORD_FLOATS floats give: left, top, right,
   bottom (in points from the top left corner of the page as shown, after its rotation), the
   height of its tallest letter as the font draws it (a measure of the font size), its line
   number (from 0, counted as alloo_pdfrender_text counts lines) and 1 when most of its letters
   are bold (else 0). A word with no drawn letters has a box of zeros. Returns the number of
   code units or an error. alloo_pdfrender_text_units and alloo_pdfrender_text_boxes then give
   the words and alloo_pdfrender_text_lines how many there are; they replace any text read
   before and are freed in the same way. */
int32_t alloo_pdfrender_words(int32_t page);

/* Most pictures alloo_pdfrender_pictures lists on one page. */
#define ALLOO_PDFRENDER_MAX_PICTURES 4096

/* Lists the pictures drawn on page `page` (from 0), including those inside form groups, in the
   order they are drawn. For each, four floats give left, top, right, bottom in points from the
   top left corner of the page as shown. Returns how many (0 or more) or an error. The list stays
   until the next call, alloo_pdfrender_pictures_release or alloo_pdfrender_close. */
int32_t alloo_pdfrender_pictures(int32_t page);
const float *alloo_pdfrender_picture_boxes(void);
void alloo_pdfrender_pictures_release(void);

/* Closes the open document (if any) and frees its picture and text. */
void alloo_pdfrender_close(void);

#ifdef __cplusplus
}
#endif

#endif
