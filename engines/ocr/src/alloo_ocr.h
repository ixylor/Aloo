/* Reads the text in a picture with Tesseract's line reader (LSTM models only).

   Typical use: copy each language file (for example eng.traineddata) into memory from
   alloo_alloc, call alloo_ocr_init with the languages wanted ("eng", "hin" or "eng+hin"), then
   free those copies: the reader keeps its own. For each picture, copy the pixels into memory,
   call alloo_ocr_recognize, read the words with alloo_ocr_result and the text with
   alloo_ocr_text. alloo_ocr_close frees everything.

   A failure inside the reader (an internal check, or running out of memory) is reported as
   ALLOO_OCR_FAILED or ALLOO_OCR_NO_MEMORY; the reader is then closed and must be set up again
   with alloo_ocr_init. */
#ifndef ALLOO_OCR_H
#define ALLOO_OCR_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum {
  ALLOO_OCR_OK = 0,
  ALLOO_OCR_BAD_MODEL = -1,     /* a language file is missing, damaged or of the wrong kind */
  ALLOO_OCR_NOT_READY = -2,     /* alloo_ocr_init has not succeeded since the last close */
  ALLOO_OCR_FAILED = -3,        /* the reader stopped on an internal error and was closed */
  ALLOO_OCR_TOO_LARGE = -5,     /* the picture is over the size limit */
  ALLOO_OCR_NO_MEMORY = -6,
  ALLOO_OCR_BAD_ARGUMENT = -7,
};

/* Largest picture alloo_ocr_recognize reads: 64 million pixels, at most 32768 a side. */
#define ALLOO_OCR_MAX_PIXELS (64u * 1024u * 1024u)
#define ALLOO_OCR_MAX_SIDE 32768
/* At most 8 language files, each at most 64 MiB. */
#define ALLOO_OCR_MAX_MODELS 8
#define ALLOO_OCR_MAX_MODEL_BYTES (64u * 1024u * 1024u)

void *alloo_alloc(size_t size);
void alloo_free(void *pointer);

/* Sets up the reader. `languages` is a NUL-terminated list such as "eng+hin" (letters, digits
   and '_' joined by '+', at most 63 bytes). `names[i]` (NUL-terminated, such as "hin") names the
   language whose file is `data[i]` (`lengths[i]` bytes), for i below `count`. Every language in
   `languages` must be among the names. The files are copied; the caller may free them after the
   call. Closes any reader already set up. */
int32_t alloo_ocr_init(const char *languages, const char *const *names, const uint8_t *const *data,
                       const uint32_t *lengths, int32_t count);

/* Page layouts accepted by alloo_ocr_recognize (Tesseract's page segmentation modes). */
enum {
  ALLOO_OCR_LAYOUT_AUTO = 3,        /* find columns and blocks of text */
  ALLOO_OCR_LAYOUT_COLUMN = 4,      /* one column of text */
  ALLOO_OCR_LAYOUT_BLOCK = 6,       /* one block of text */
  ALLOO_OCR_LAYOUT_LINE = 7,        /* one line */
  ALLOO_OCR_LAYOUT_SPARSE = 11,     /* scattered text, in no particular order */
};

/* Reads the text in a picture of `width` x `height` pixels, `bytes_per_pixel` 1 (gray) or 4
   (RGBA), rows `stride` bytes apart, top to bottom. `dpi` is the picture's resolution (70 to
   2400; 0 for unknown, taken as 300). `layout` is one of the ALLOO_OCR_LAYOUT values. Returns
   the number of words found (0 or more) or an error. */
int32_t alloo_ocr_recognize(const uint8_t *pixels, int32_t width, int32_t height, int32_t bytes_per_pixel,
                            int32_t stride, int32_t dpi, int32_t layout);

/* The words of the last picture read, ALLOO_OCR_WORD_FIELDS int32 values each, in reading
   order:
     0-3   left, top, right, bottom of the word's box, in pixels from the top left corner
     4     confidence, 0 to 100
     5     line number (from 0, in reading order); words with the same number share a line
     6-7   start and length in bytes of the word's UTF-8 text in alloo_ocr_words_text
     8-11  the line's baseline through the word: x1, y1, x2, y2 in pixels
     12    1 if the word is the first in its paragraph, else 0
   NULL when no picture has been read. */
#define ALLOO_OCR_WORD_FIELDS 13
const int32_t *alloo_ocr_result(void);
/* Number of words in alloo_ocr_result. */
int32_t alloo_ocr_result_size(void);
/* The words' UTF-8 text, one after another with nothing between them. */
const char *alloo_ocr_words_text(void);
int32_t alloo_ocr_words_text_size(void);

/* Makes the last picture's text: kind 0 is plain UTF-8 text (lines end with '\n', paragraphs
   are separated by a blank line), kind 1 is hOCR (HTML with the words' boxes). Returns its length
   in bytes or an error; read it with alloo_ocr_text_data until the next call. */
int32_t alloo_ocr_text(int32_t kind);
const char *alloo_ocr_text_data(void);

/* Frees the last picture's results (the reader stays set up). */
void alloo_ocr_release(void);

/* Closes the reader and frees everything. */
void alloo_ocr_close(void);

/* A short description of the last failure, in English, or "". */
const char *alloo_ocr_message(void);

#ifdef __cplusplus
}
#endif

#endif
