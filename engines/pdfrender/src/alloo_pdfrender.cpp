// Draws PDF pages as RGBA pictures and reads their text with PDFium's public interface. See alloo_pdfrender.h.
#include "alloo_pdfrender.h"

#include <stdlib.h>
#include <string.h>

#include "core/fpdfapi/parser/cpdf_document.h"
#include "core/fpdfapi/parser/cpdf_parser.h"
#include "fpdfsdk/cpdfsdk_helpers.h"
#include "public/fpdf_text.h"
#include "public/fpdfview.h"

namespace {

bool g_initialized = false;
FPDF_DOCUMENT g_document = nullptr;
uint8_t* g_pixels = nullptr;
int32_t g_width = 0;
int32_t g_height = 0;
uint16_t* g_text = nullptr;
float* g_boxes = nullptr;
int32_t g_text_lines = 0;

void Initialize() {
  if (g_initialized) {
    return;
  }
  FPDF_LIBRARY_CONFIG config = {};
  config.version = 2;
  FPDF_InitLibraryWithConfig(&config);
  g_initialized = true;
}

// PDFium keeps the password it opened the file with for as long as the document is open; wipe
// those bytes before the memory is handed back.
void WipePassword(FPDF_DOCUMENT document) {
  CPDF_Document* doc = CPDFDocumentFromFPDFDocument(document);
  CPDF_Parser* parser = doc ? doc->GetParser() : nullptr;
  if (!parser) {
    return;
  }
  ByteString password = parser->GetPassword();  // shares the parser's buffer
  if (!password.IsEmpty()) {
    volatile char* bytes = const_cast<char*>(password.c_str());
    for (size_t i = 0; i < password.GetLength(); i++) {
      bytes[i] = 0;
    }
  }
}

int32_t OpenError(bool password_given) {
  switch (FPDF_GetLastError()) {
    case FPDF_ERR_PASSWORD:
      return password_given ? ALLOO_PDFRENDER_WRONG_PASSWORD : ALLOO_PDFRENDER_PASSWORD_NEEDED;
    case FPDF_ERR_SECURITY:
      return ALLOO_PDFRENDER_UNSUPPORTED;
    default:
      return ALLOO_PDFRENDER_DAMAGED;
  }
}

}  // namespace

extern "C" {

void* alloo_alloc(size_t size) {
  return malloc(size ? size : 1);
}

void alloo_free(void* pointer) {
  free(pointer);
}

void alloo_pdfrender_release(void) {
  free(g_pixels);
  g_pixels = nullptr;
  g_width = 0;
  g_height = 0;
}

void alloo_pdfrender_close(void) {
  alloo_pdfrender_release();
  alloo_pdfrender_text_release();
  if (g_document) {
    WipePassword(g_document);
    FPDF_CloseDocument(g_document);
    g_document = nullptr;
  }
}

int32_t alloo_pdfrender_open(const uint8_t* data, uint32_t length, const char* password) {
  alloo_pdfrender_close();
  if (!data || length == 0 || length > 0x7fffffffu) {
    return ALLOO_PDFRENDER_DAMAGED;
  }
  Initialize();
  const bool password_given = password && password[0];
  g_document = FPDF_LoadMemDocument64(data, length, password_given ? password : nullptr);
  if (!g_document) {
    return OpenError(password_given);
  }
  return FPDF_GetPageCount(g_document);
}

int32_t alloo_pdfrender_page_count(void) {
  return g_document ? FPDF_GetPageCount(g_document) : ALLOO_PDFRENDER_BAD_ARGUMENT;
}

int32_t alloo_pdfrender_page_size(int32_t page, float* size) {
  if (!g_document || !size || page < 0 || page >= FPDF_GetPageCount(g_document)) {
    return ALLOO_PDFRENDER_BAD_ARGUMENT;
  }
  FS_SIZEF page_size;
  if (!FPDF_GetPageSizeByIndexF(g_document, page, &page_size)) {
    return ALLOO_PDFRENDER_DAMAGED;
  }
  size[0] = page_size.width;
  size[1] = page_size.height;
  return ALLOO_PDFRENDER_OK;
}

int32_t alloo_pdfrender_render(int32_t page, int32_t width, int32_t height, int32_t quarter_turns) {
  alloo_pdfrender_release();
  if (!g_document || page < 0 || page >= FPDF_GetPageCount(g_document) || quarter_turns < 0 ||
      quarter_turns > 3 || width < 1 || height < 1) {
    return ALLOO_PDFRENDER_BAD_ARGUMENT;
  }
  if (width > ALLOO_PDFRENDER_MAX_SIDE || height > ALLOO_PDFRENDER_MAX_SIDE ||
      (uint64_t)width * (uint64_t)height > ALLOO_PDFRENDER_MAX_PIXELS) {
    return ALLOO_PDFRENDER_TOO_LARGE;
  }
  const size_t stride = (size_t)width * 4;
  uint8_t* pixels = static_cast<uint8_t*>(malloc(stride * (size_t)height));
  if (!pixels) {
    return ALLOO_PDFRENDER_NO_MEMORY;
  }
  FPDF_PAGE loaded = FPDF_LoadPage(g_document, page);
  if (!loaded) {
    free(pixels);
    return ALLOO_PDFRENDER_DAMAGED;
  }
  FPDF_BITMAP bitmap = FPDFBitmap_CreateEx(width, height, FPDFBitmap_BGRA, pixels, (int)stride);
  if (!bitmap) {
    FPDF_ClosePage(loaded);
    free(pixels);
    return ALLOO_PDFRENDER_NO_MEMORY;
  }
  FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xFFFFFFFF);
  // Annotations (stamps, filled-in form fields) are drawn as a printer would; the byte order
  // flag makes PDFium write R, G, B, A.
  FPDF_RenderPageBitmap(bitmap, loaded, 0, 0, width, height, quarter_turns,
                        FPDF_ANNOT | FPDF_REVERSE_BYTE_ORDER);
  FPDFBitmap_Destroy(bitmap);
  FPDF_ClosePage(loaded);
  g_pixels = pixels;
  g_width = width;
  g_height = height;
  return ALLOO_PDFRENDER_OK;
}

uint8_t* alloo_pdfrender_pixels(void) {
  return g_pixels;
}

int32_t alloo_pdfrender_width(void) {
  return g_width;
}

int32_t alloo_pdfrender_height(void) {
  return g_height;
}


void alloo_pdfrender_text_release(void) {
  free(g_text);
  free(g_boxes);
  g_text = nullptr;
  g_boxes = nullptr;
  g_text_lines = 0;
}

int32_t alloo_pdfrender_text(int32_t page) {
  alloo_pdfrender_text_release();
  if (!g_document || page < 0 || page >= FPDF_GetPageCount(g_document)) {
    return ALLOO_PDFRENDER_BAD_ARGUMENT;
  }
  FPDF_PAGE loaded = FPDF_LoadPage(g_document, page);
  if (!loaded) {
    return ALLOO_PDFRENDER_DAMAGED;
  }
  FPDF_TEXTPAGE text_page = FPDFText_LoadPage(loaded);
  if (!text_page) {
    FPDF_ClosePage(loaded);
    return ALLOO_PDFRENDER_DAMAGED;
  }
  const int count = FPDFText_CountChars(text_page);
  int32_t result = ALLOO_PDFRENDER_OK;
  uint16_t* units = nullptr;
  float* boxes = nullptr;
  size_t used = 0;
  size_t line = 0;
  if (count < 0) {
    result = ALLOO_PDFRENDER_DAMAGED;
  } else if (count > ALLOO_PDFRENDER_MAX_TEXT_CHARS) {
    result = ALLOO_PDFRENDER_TOO_LARGE;
  } else {
    // Each character gives at most two code units, and starts at most one new line.
    const size_t unit_capacity = (size_t)count * 2 + 1;
    const size_t line_capacity = (size_t)count + 1;
    units = static_cast<uint16_t*>(malloc(unit_capacity * sizeof(uint16_t)));
    boxes = static_cast<float*>(calloc(line_capacity * 4, sizeof(float)));
    if (!units || !boxes) {
      result = ALLOO_PDFRENDER_NO_MEMORY;
    } else {
      bool boxed = false;
      for (int i = 0; i < count; i++) {
        unsigned int code = FPDFText_GetUnicode(text_page, i);
        const bool hyphen = code == 2;  // PDFium's mark for a word split at the end of a line
        if (code == '\r' || code == '\n' || hyphen) {
          if (hyphen) {
            units[used++] = '-';
          }
          if (code == '\r' && i + 1 < count && FPDFText_GetUnicode(text_page, i + 1) == '\n') {
            i++;
          }
          units[used++] = '\n';
          if (line + 1 < line_capacity) {
            line++;
          }
          boxed = false;
          continue;
        }
        if (code == 0 || (code < 0x20 && code != '\t') || code == 0xFFFE || code == 0xFFFF ||
            code > 0x10FFFF) {
          continue;
        }
        if (code > 0xFFFF) {
          code -= 0x10000;
          units[used++] = (uint16_t)(0xD800 + (code >> 10));
          units[used++] = (uint16_t)(0xDC00 + (code & 0x3FF));
        } else {
          units[used++] = (uint16_t)code;
        }
        double left = 0, right = 0, bottom = 0, top = 0;
        if (code != ' ' && !FPDFText_IsGenerated(text_page, i) &&
            FPDFText_GetCharBox(text_page, i, &left, &right, &bottom, &top)) {
          float* box = boxes + line * 4;
          if (!boxed || left < box[0]) box[0] = (float)left;
          if (!boxed || top > box[1]) box[1] = (float)top;
          if (!boxed || right > box[2]) box[2] = (float)right;
          if (!boxed || bottom < box[3]) box[3] = (float)bottom;
          boxed = true;
        }
      }
    }
  }
  FPDFText_ClosePage(text_page);
  FPDF_ClosePage(loaded);
  if (result != ALLOO_PDFRENDER_OK) {
    free(units);
    free(boxes);
    return result;
  }
  g_text = units;
  g_boxes = boxes;
  g_text_lines = (int32_t)(line + 1);
  return (int32_t)used;
}

const uint16_t* alloo_pdfrender_text_units(void) {
  return g_text;
}

int32_t alloo_pdfrender_text_lines(void) {
  return g_text_lines;
}

const float* alloo_pdfrender_text_boxes(void) {
  return g_boxes;
}
}  // extern "C"
