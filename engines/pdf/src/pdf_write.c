/*
 * A small PDF 1.7 writer for documents made of whole-page pictures. Each picture is a JPEG
 * embedded as it is (DCTDecode), so nothing is re-compressed. The caller supplies the JPEG
 * bytes between alloo_pdf_page_start and alloo_pdf_page_end; this file only writes the PDF
 * structure around them and keeps the byte offsets for the cross-reference table.
 */
#include <stdbool.h>

#include "alloo_pdf.h"

/* Objects: 1 catalog, 2 page tree, then 3 per page (page, drawing commands, image), then info. */
#define FIRST_PAGE_OBJECT 3u
#define OBJECTS_MAX (FIRST_PAGE_OBJECT + 3u * ALLOO_PDF_MAX_PAGES + 1u)
/* Room kept for the page tree, info and cross-reference table when checking the file size. */
#define FINISH_MAX ((uint64_t)OBJECTS_MAX * 32u + 1024u)

enum doc_state { DOC_NONE, DOC_OPEN, DOC_PAGE, DOC_DONE };

static uint8_t output[ALLOO_PDF_OUTPUT_SIZE];
static struct alloo_pdf_jpeg info_slot;
static struct {
  enum doc_state state;
  uint32_t pages;
  /* Bytes of the document written before the current call's output. */
  uint64_t position;
  uint64_t offsets[OBJECTS_MAX];
} doc;

struct writer {
  uint8_t *data;
  size_t capacity;
  size_t used;
  bool overflow;
};

const uint8_t *alloo_pdf_output(void) {
  return output;
}

struct alloo_pdf_jpeg *alloo_pdf_info(void) {
  return &info_slot;
}

static void put_bytes(struct writer *w, const char *text, size_t length) {
  if (w->overflow || length > w->capacity - w->used) {
    w->overflow = true;
    return;
  }
  for (size_t i = 0; i < length; i++) {
    w->data[w->used + i] = (uint8_t)text[i];
  }
  w->used += length;
}

static void put(struct writer *w, const char *text) {
  size_t length = 0;
  while (text[length] != 0) {
    length++;
  }
  put_bytes(w, text, length);
}

static void put_uint(struct writer *w, uint64_t value, int width) {
  char digits[20];
  int count = 0;
  do {
    digits[count++] = (char)('0' + value % 10u);
    value /= 10u;
  } while (value != 0 && count < 20);
  char text[20];
  int length = 0;
  for (int pad = width - count; pad > 0 && length < 20; pad--) {
    text[length++] = '0';
  }
  while (count > 0 && length < 20) {
    text[length++] = digits[--count];
  }
  put_bytes(w, text, (size_t)length);
}

/* Writes hundredths as a decimal number: 12345 → "123.45", -50 → "-0.5", 700 → "7". */
static void put_fixed(struct writer *w, int64_t hundredths) {
  uint64_t magnitude;
  if (hundredths < 0) {
    put(w, "-");
    magnitude = (uint64_t)(-(hundredths + 1)) + 1u;
  } else {
    magnitude = (uint64_t)hundredths;
  }
  put_uint(w, magnitude / 100u, 0);
  const unsigned fraction = (unsigned)(magnitude % 100u);
  if (fraction != 0) {
    char text[3] = { '.', (char)('0' + fraction / 10u), (char)('0' + fraction % 10u) };
    put_bytes(w, text, fraction % 10u ? 3 : 2);
  }
}

static struct writer start_output(void) {
  return (struct writer){ .data = output, .capacity = sizeof output, .used = 0, .overflow = false };
}

static void mark(const struct writer *w, uint32_t object) {
  if (object < OBJECTS_MAX) {
    doc.offsets[object] = doc.position + w->used;
  }
}

static void open_object(struct writer *w, uint32_t object) {
  mark(w, object);
  put_uint(w, object, 0);
  put(w, " 0 obj\n");
}

/* Ends a call: counts its bytes into the document, or drops the document if they didn't fit. */
static int end_output(const struct writer *w, uint64_t extra) {
  if (w->overflow || w->used > (size_t)INT32_MAX) {
    doc.state = DOC_NONE;
    return ALLOO_PDF_LIMIT;
  }
  doc.position += w->used + extra;
  return (int)w->used;
}

int alloo_pdf_begin(void) {
  doc.state = DOC_OPEN;
  doc.pages = 0;
  doc.position = 0;
  struct writer w = start_output();
  /* The second line marks the file as binary for tools that guess. */
  put(&w, "%PDF-1.7\n%\xE2\xE3\xCF\xD3\n");
  open_object(&w, 1);
  put(&w, "<</Type/Catalog/Pages 2 0 R>>\nendobj\n");
  return end_output(&w, 0);
}

static bool valid_info(const struct alloo_pdf_jpeg *info, uint32_t jpeg_length) {
  return info != NULL && info->width >= 1 && info->width <= 65535 && info->height >= 1 && info->height <= 65535
    && (info->components == 1 || info->components == 3 || info->components == 4) && info->adobe <= 1
    && info->orientation >= 1 && info->orientation <= 8 && info->header >= 4 && info->header <= jpeg_length;
}

int alloo_pdf_page_start(const struct alloo_pdf_jpeg *info, uint32_t jpeg_length, int32_t page_w, int32_t page_h,
    int32_t x, int32_t y, int32_t box_w, int32_t box_h) {
  if (doc.state != DOC_OPEN) {
    return ALLOO_PDF_STATE;
  }
  if (doc.pages >= ALLOO_PDF_MAX_PAGES) {
    return ALLOO_PDF_LIMIT;
  }
  if (!valid_info(info, jpeg_length)
      || page_w < ALLOO_PDF_PAGE_MIN || page_w > ALLOO_PDF_PAGE_MAX
      || page_h < ALLOO_PDF_PAGE_MIN || page_h > ALLOO_PDF_PAGE_MAX
      || x < 0 || y < 0 || box_w < 1 || box_h < 1 || box_w > page_w - x || box_h > page_h - y) {
    return ALLOO_PDF_ARGUMENT;
  }
  if (doc.position + jpeg_length + 4096u + FINISH_MAX > ALLOO_PDF_FILE_MAX) {
    return ALLOO_PDF_LIMIT;
  }

  /* Drawing commands: map the image's unit square onto the box, turned per its Exif orientation. */
  const int64_t W = box_w, H = box_h, X = x, Y = y;
  int64_t m[6];
  switch (info->orientation) {
    case 2: m[0] = -W; m[1] = 0; m[2] = 0; m[3] = H; m[4] = X + W; m[5] = Y; break;
    case 3: m[0] = -W; m[1] = 0; m[2] = 0; m[3] = -H; m[4] = X + W; m[5] = Y + H; break;
    case 4: m[0] = W; m[1] = 0; m[2] = 0; m[3] = -H; m[4] = X; m[5] = Y + H; break;
    case 5: m[0] = 0; m[1] = -H; m[2] = -W; m[3] = 0; m[4] = X + W; m[5] = Y + H; break;
    case 6: m[0] = 0; m[1] = -H; m[2] = W; m[3] = 0; m[4] = X; m[5] = Y + H; break;
    case 7: m[0] = 0; m[1] = H; m[2] = W; m[3] = 0; m[4] = X; m[5] = Y; break;
    case 8: m[0] = 0; m[1] = H; m[2] = -W; m[3] = 0; m[4] = X + W; m[5] = Y; break;
    default: m[0] = W; m[1] = 0; m[2] = 0; m[3] = H; m[4] = X; m[5] = Y; break;
  }
  uint8_t commands[256];
  struct writer c = { .data = commands, .capacity = sizeof commands, .used = 0, .overflow = false };
  put(&c, "q\n");
  for (int i = 0; i < 6; i++) {
    put_fixed(&c, m[i]);
    put(&c, " ");
  }
  put(&c, "cm\n/Im0 Do\nQ");
  if (c.overflow) {
    return ALLOO_PDF_ARGUMENT;
  }

  const uint32_t page = FIRST_PAGE_OBJECT + 3u * doc.pages;
  struct writer w = start_output();
  open_object(&w, page);
  put(&w, "<</Type/Page/Parent 2 0 R/MediaBox[0 0 ");
  put_fixed(&w, page_w);
  put(&w, " ");
  put_fixed(&w, page_h);
  put(&w, "]/Resources<</XObject<</Im0 ");
  put_uint(&w, page + 2u, 0);
  put(&w, " 0 R>>>>/Contents ");
  put_uint(&w, page + 1u, 0);
  put(&w, " 0 R>>\nendobj\n");

  open_object(&w, page + 1u);
  put(&w, "<</Length ");
  put_uint(&w, c.used, 0);
  put(&w, ">>\nstream\n");
  put_bytes(&w, (const char *)commands, c.used);
  put(&w, "\nendstream\nendobj\n");

  open_object(&w, page + 2u);
  put(&w, "<</Type/XObject/Subtype/Image/Width ");
  put_uint(&w, info->width, 0);
  put(&w, "/Height ");
  put_uint(&w, info->height, 0);
  put(&w, info->components == 1 ? "/ColorSpace/DeviceGray" : info->components == 3 ? "/ColorSpace/DeviceRGB" : "/ColorSpace/DeviceCMYK");
  /* Adobe's CMYK JPEGs store each ink inverted. */
  if (info->components == 4 && info->adobe) {
    put(&w, "/Decode[1 0 1 0 1 0 1 0]");
  }
  put(&w, "/BitsPerComponent 8/Filter/DCTDecode/Length ");
  put_uint(&w, jpeg_length, 0);
  put(&w, ">>\nstream\n");

  const int written = end_output(&w, jpeg_length);
  if (written >= 0) {
    doc.state = DOC_PAGE;
    doc.pages++;
  }
  return written;
}

int alloo_pdf_page_end(void) {
  if (doc.state != DOC_PAGE) {
    return ALLOO_PDF_STATE;
  }
  struct writer w = start_output();
  put(&w, "\nendstream\nendobj\n");
  const int written = end_output(&w, 0);
  if (written >= 0) {
    doc.state = DOC_OPEN;
  }
  return written;
}

int alloo_pdf_finish(void) {
  if (doc.state != DOC_OPEN || doc.pages == 0) {
    return ALLOO_PDF_STATE;
  }
  const uint32_t info = FIRST_PAGE_OBJECT + 3u * doc.pages;
  const uint32_t size = info + 1u;
  struct writer w = start_output();
  open_object(&w, 2);
  put(&w, "<</Type/Pages/Count ");
  put_uint(&w, doc.pages, 0);
  put(&w, "/Kids[");
  for (uint32_t i = 0; i < doc.pages; i++) {
    if (i) {
      put(&w, " ");
    }
    put_uint(&w, FIRST_PAGE_OBJECT + 3u * i, 0);
    put(&w, " 0 R");
  }
  put(&w, "]>>\nendobj\n");
  open_object(&w, info);
  put(&w, "<</Producer(Alloo)>>\nendobj\n");

  const uint64_t xref = doc.position + w.used;
  put(&w, "xref\n0 ");
  put_uint(&w, size, 0);
  put(&w, "\n0000000000 65535 f \n");
  for (uint32_t object = 1; object < size; object++) {
    put_uint(&w, doc.offsets[object], 10);
    put(&w, " 00000 n \n");
  }
  put(&w, "trailer\n<</Size ");
  put_uint(&w, size, 0);
  put(&w, "/Root 1 0 R/Info ");
  put_uint(&w, info, 0);
  put(&w, " 0 R>>\nstartxref\n");
  put_uint(&w, xref, 0);
  put(&w, "\n%%EOF\n");
  const int written = end_output(&w, 0);
  if (written >= 0) {
    doc.state = DOC_DONE;
  }
  return written;
}

/* ---- JPEG header ---- */

static uint32_t be16(const uint8_t *p) {
  return (uint32_t)p[0] << 8 | p[1];
}

static uint32_t read16(const uint8_t *p, bool big) {
  return big ? be16(p) : ((uint32_t)p[1] << 8 | p[0]);
}

static uint32_t read32(const uint8_t *p, bool big) {
  return big ? ((uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | p[3])
             : ((uint32_t)p[3] << 24 | (uint32_t)p[2] << 16 | (uint32_t)p[1] << 8 | p[0]);
}

static bool starts_with(const uint8_t *data, size_t length, const char *text, size_t text_length) {
  if (length < text_length) {
    return false;
  }
  for (size_t i = 0; i < text_length; i++) {
    if (data[i] != (uint8_t)text[i]) {
      return false;
    }
  }
  return true;
}

/* Finds the orientation tag in IFD0 of an Exif block; returns 1 when absent or unusable. */
static uint32_t exif_orientation(const uint8_t *tiff, size_t length) {
  if (length < 8) {
    return 1;
  }
  bool big;
  if (tiff[0] == 'M' && tiff[1] == 'M') {
    big = true;
  } else if (tiff[0] == 'I' && tiff[1] == 'I') {
    big = false;
  } else {
    return 1;
  }
  if (read16(tiff + 2, big) != 42) {
    return 1;
  }
  const uint32_t ifd = read32(tiff + 4, big);
  if (ifd < 8 || ifd > length || length - ifd < 2) {
    return 1;
  }
  const uint32_t count = read16(tiff + ifd, big);
  const size_t room = (length - ifd - 2) / 12;
  for (uint32_t i = 0; i < count && i < room; i++) {
    const uint8_t *entry = tiff + ifd + 2 + (size_t)i * 12;
    if (read16(entry, big) == 0x0112) {
      /* Type SHORT, one value, stored at the start of the value field. */
      const uint32_t value = read16(entry + 8, big);
      return read16(entry + 2, big) == 3 && read32(entry + 4, big) == 1 && value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

int alloo_pdf_jpeg_info(const uint8_t *data, size_t length, struct alloo_pdf_jpeg *info) {
  if (data == NULL || info == NULL) {
    return ALLOO_PDF_ARGUMENT;
  }
  *info = (struct alloo_pdf_jpeg){ .orientation = 1 };
  if ((length >= 1 && data[0] != 0xFF) || (length >= 2 && data[1] != 0xD8)) {
    return ALLOO_PDF_NOT_JPEG;
  }
  bool frame = false;
  bool exif = false;
  size_t at = 2;
  for (;;) {
    if (at >= length) {
      return ALLOO_PDF_MORE;
    }
    if (data[at] != 0xFF) {
      return ALLOO_PDF_DAMAGED;
    }
    /* Any number of 0xFF fill bytes may come before a marker. */
    while (at < length && data[at] == 0xFF) {
      at++;
    }
    if (at >= length) {
      return ALLOO_PDF_MORE;
    }
    const uint8_t marker = data[at++];
    if (marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
      continue; /* Markers without a length. */
    }
    if (marker == 0x00 || marker == 0xD8 || marker == 0xD9) {
      return ALLOO_PDF_DAMAGED;
    }
    if (length - at < 2) {
      return ALLOO_PDF_MORE;
    }
    const size_t segment = be16(data + at);
    if (segment < 2) {
      return ALLOO_PDF_DAMAGED;
    }
    if (length - at < segment) {
      return ALLOO_PDF_MORE;
    }
    const uint8_t *body = data + at + 2;
    const size_t size = segment - 2;

    if (marker == 0xC0 || marker == 0xC1 || marker == 0xC2) {
      if (frame || size < 6) {
        return ALLOO_PDF_DAMAGED;
      }
      const uint32_t components = body[5];
      if (size < 6 + 3 * (size_t)components) {
        return ALLOO_PDF_DAMAGED;
      }
      info->height = be16(body + 1);
      info->width = be16(body + 3);
      info->components = components;
      /* PDF readers decode 8-bit samples only; a height of 0 is set later in the file (DNL). */
      if (body[0] != 8 || info->width == 0 || info->height == 0
          || (components != 1 && components != 3 && components != 4)) {
        return ALLOO_PDF_UNSUPPORTED;
      }
      frame = true;
    } else if ((marker >= 0xC3 && marker <= 0xCF) && marker != 0xC4 && marker != 0xC8 && marker != 0xCC) {
      /* Lossless, hierarchical and arithmetic-coded pictures. */
      return ALLOO_PDF_UNSUPPORTED;
    } else if (marker == 0xEE && starts_with(body, size, "Adobe", 5) && size >= 12) {
      info->adobe = 1;
    } else if (marker == 0xE1 && !exif && starts_with(body, size, "Exif\0\0", 6)) {
      exif = true;
      info->orientation = exif_orientation(body + 6, size - 6);
    } else if (marker == 0xDA) {
      if (!frame) {
        return ALLOO_PDF_DAMAGED;
      }
      const size_t end = at + segment;
      if (end > UINT32_MAX) {
        return ALLOO_PDF_LIMIT;
      }
      info->header = (uint32_t)end;
      return ALLOO_PDF_OK;
    }
    at += segment;
  }
}

#if defined(__wasm__)
/*
 * Memory for the JS side: a stack. alloo_free releases a block and every block after it.
 * The engine itself allocates nothing.
 */
extern unsigned char __heap_base;
static uintptr_t heap_top;

ALLOO_EXPORT(alloo_alloc)
void *alloo_alloc(size_t size) {
  if (heap_top == 0) {
    heap_top = (uintptr_t)&__heap_base;
  }
  const uint64_t start = ((uint64_t)heap_top + 15u) & ~(uint64_t)15u;
  const uint64_t end = start + (uint64_t)size;
  if (size == 0 || end > UINT32_MAX) {
    return NULL;
  }
  const uint64_t have = (uint64_t)__builtin_wasm_memory_size(0) * 65536u;
  if (end > have) {
    const uint64_t pages = (end - have + 65535u) / 65536u;
    if (__builtin_wasm_memory_grow(0, (size_t)pages) == (size_t)-1) {
      return NULL;
    }
  }
  heap_top = (uintptr_t)end;
  return (void *)(uintptr_t)start;
}

ALLOO_EXPORT(alloo_free)
void alloo_free(void *pointer) {
  if (pointer != NULL && (uintptr_t)pointer >= (uintptr_t)&__heap_base && (uintptr_t)pointer < heap_top) {
    heap_top = (uintptr_t)pointer;
  }
}

/* The compiler may turn loops and struct copies into these calls. */
void *memset(void *destination, int value, size_t length);
void *memcpy(void *restrict destination, const void *restrict source, size_t length);

__attribute__((no_builtin)) void *memset(void *destination, int value, size_t length) {
  uint8_t *out = destination;
  for (size_t i = 0; i < length; i++) {
    out[i] = (uint8_t)value;
  }
  return destination;
}

__attribute__((no_builtin)) void *memcpy(void *restrict destination, const void *restrict source, size_t length) {
  uint8_t *out = destination;
  const uint8_t *in = source;
  for (size_t i = 0; i < length; i++) {
    out[i] = in[i];
  }
  return destination;
}
#endif
