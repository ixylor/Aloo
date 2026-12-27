// Draws PDF pages as RGBA pictures and reads their text with PDFium's public interface. See alloo_pdfrender.h.
#include "alloo_pdfrender.h"

#include <stdlib.h>
#include <string.h>

#include "core/fpdfapi/parser/cpdf_document.h"
#include "core/fpdfapi/parser/cpdf_parser.h"
#include "fpdfsdk/cpdfsdk_helpers.h"
#include "public/fpdf_edit.h"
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
float* g_pictures = nullptr;
int32_t g_picture_count = 0;

// Maps points on a page to points on the page as shown (after its own rotation and crop),
// measured from the top left corner. PDFium works in whole device units, so the page is laid
// out at 16 units to a point.
struct ShownPage {
  FPDF_PAGE page;
  int width;
  int height;

  explicit ShownPage(FPDF_PAGE loaded)
      : page(loaded), width(Units(FPDF_GetPageWidthF(loaded))), height(Units(FPDF_GetPageHeightF(loaded))) {}

  static int Units(float points) {
    if (!(points > 0)) {
      return 1;
    }
    return points > 100000.0f ? 1600000 : (int)(points * 16.0f + 0.5f);
  }

  // Writes left, top, right, bottom on the shown page for a box given in page space.
  bool Map(double left, double bottom, double right, double top, float* out) const {
    int x1 = 0, y1 = 0, x2 = 0, y2 = 0;
    if (!FPDF_PageToDevice(page, 0, 0, width, height, 0, left, top, &x1, &y1) ||
        !FPDF_PageToDevice(page, 0, 0, width, height, 0, right, bottom, &x2, &y2)) {
      return false;
    }
    out[0] = (float)(x1 < x2 ? x1 : x2) / 16.0f;
    out[1] = (float)(y1 < y2 ? y1 : y2) / 16.0f;
    out[2] = (float)(x1 < x2 ? x2 : x1) / 16.0f;
    out[3] = (float)(y1 < y2 ? y2 : y1) / 16.0f;
    return true;
  }
};

// Appends one character as UTF-16. Returns false (and appends nothing) for control characters
// and codes that are not characters.
bool AppendCode(uint16_t* units, size_t* used, unsigned int code) {
  if (code == 0 || (code < 0x20 && code != '\t') || code == 0xFFFE || code == 0xFFFF ||
      code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) {
    return false;
  }
  if (code > 0xFFFF) {
    code -= 0x10000;
    units[(*used)++] = (uint16_t)(0xD800 + (code >> 10));
    units[(*used)++] = (uint16_t)(0xDC00 + (code & 0x3FF));
  } else {
    units[(*used)++] = (uint16_t)code;
  }
  return true;
}

// True when the character's font looks bold: a heavy weight, the ForceBold flag or a bold
// style in its name.
bool IsBold(FPDF_TEXTPAGE text_page, int index) {
  if (FPDFText_GetFontWeight(text_page, index) >= 600) {
    return true;
  }
  char name[128];
  int flags = 0;
  const unsigned long length = FPDFText_GetFontInfo(text_page, index, name, sizeof name, &flags);
  if (length == 0 || length > sizeof name) {
    return false;
  }
  if (flags & (1 << 18)) {
    return true;
  }
  name[sizeof name - 1] = 0;
  for (char* at = name; *at; at++) {
    if (*at >= 'a' && *at <= 'z') {
      *at = (char)(*at - 'a' + 'A');
    }
  }
  return strstr(name, "BOLD") || strstr(name, "BLACK") || strstr(name, "HEAVY");
}

// Collects the boxes of the pictures on a page, looking inside form groups a few levels deep.
struct PictureList {
  const ShownPage* shown;
  float* boxes;
  int32_t count;
  int32_t capacity;

  void Add(FPDF_PAGEOBJECT object, const FS_MATRIX& outer, int depth) {
    if (count >= capacity || !object) {
      return;
    }
    const int type = FPDFPageObj_GetType(object);
    if (type == FPDF_PAGEOBJ_FORM && depth < 4) {
      FS_MATRIX own = {1, 0, 0, 1, 0, 0};
      if (!FPDFPageObj_GetMatrix(object, &own)) {
        return;
      }
      // Objects inside a form are placed by the form's matrix, then by the matrices around it.
      const FS_MATRIX joined = {own.a * outer.a + own.b * outer.c,         own.a * outer.b + own.b * outer.d,
                                own.c * outer.a + own.d * outer.c,         own.c * outer.b + own.d * outer.d,
                                own.e * outer.a + own.f * outer.c + outer.e, own.e * outer.b + own.f * outer.d + outer.f};
      const int inside = FPDFFormObj_CountObjects(object);
      for (int i = 0; i < inside && count < capacity; i++) {
        Add(FPDFFormObj_GetObject(object, (unsigned long)i), joined, depth + 1);
      }
      return;
    }
    if (type != FPDF_PAGEOBJ_IMAGE) {
      return;
    }
    float left = 0, bottom = 0, right = 0, top = 0;
    if (!FPDFPageObj_GetBounds(object, &left, &bottom, &right, &top)) {
      return;
    }
    // The four corners, through the matrices of the forms around the picture.
    const float xs[2] = {left, right};
    const float ys[2] = {bottom, top};
    double low_x = 0, low_y = 0, high_x = 0, high_y = 0;
    for (int corner = 0; corner < 4; corner++) {
      const double x = xs[corner & 1], y = ys[corner >> 1];
      const double px = x * outer.a + y * outer.c + outer.e;
      const double py = x * outer.b + y * outer.d + outer.f;
      if (corner == 0 || px < low_x) low_x = px;
      if (corner == 0 || py < low_y) low_y = py;
      if (corner == 0 || px > high_x) high_x = px;
      if (corner == 0 || py > high_y) high_y = py;
    }
    if (!(high_x > low_x) || !(high_y > low_y)) {
      return;
    }
    if (shown->Map(low_x, low_y, high_x, high_y, boxes + (size_t)count * 4)) {
      count++;
    }
  }
};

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
  alloo_pdfrender_pictures_release();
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

int32_t alloo_pdfrender_words(int32_t page) {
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
  const ShownPage shown(loaded);
  const int count = FPDFText_CountChars(text_page);
  int32_t result = ALLOO_PDFRENDER_OK;
  uint16_t* units = nullptr;
  float* boxes = nullptr;
  size_t used = 0;
  size_t words = 0;
  if (count < 0) {
    result = ALLOO_PDFRENDER_DAMAGED;
  } else if (count > ALLOO_PDFRENDER_MAX_TEXT_CHARS) {
    result = ALLOO_PDFRENDER_TOO_LARGE;
  } else {
    // Each character gives at most two code units plus a "-" and a word end, and ends at most
    // one word.
    const size_t unit_capacity = (size_t)count * 4 + 1;
    const size_t word_capacity = (size_t)count + 1;
    units = static_cast<uint16_t*>(malloc(unit_capacity * sizeof(uint16_t)));
    boxes = static_cast<float*>(calloc(word_capacity * ALLOO_PDFRENDER_WORD_FLOATS, sizeof(float)));
    if (!units || !boxes) {
      result = ALLOO_PDFRENDER_NO_MEMORY;
    } else {
      size_t line = 0;
      size_t word_start = 0;  // the first code unit of the word being read
      bool boxed = false;     // the word has a drawn letter
      int bold = 0, letters = 0;
      float size = 0;
      double last_right = 0;
      auto finish = [&]() {
        if (used > word_start && words < word_capacity) {
          float* box = boxes + words * ALLOO_PDFRENDER_WORD_FLOATS;
          box[4] = size;
          box[5] = (float)line;
          box[6] = (letters && bold * 2 > letters) ? 1.0f : 0.0f;
          units[used++] = '\n';
          words++;
        }
        word_start = used;
        boxed = false;
        bold = letters = 0;
        size = 0;
      };
      for (int i = 0; i < count; i++) {
        const unsigned int code = FPDFText_GetUnicode(text_page, i);
        const bool hyphen = code == 2;  // PDFium's mark for a word split at the end of a line
        if (code == '\r' || code == '\n' || hyphen) {
          if (hyphen) {
            units[used++] = '-';
          }
          if (code == '\r' && i + 1 < count && FPDFText_GetUnicode(text_page, i + 1) == '\n') {
            i++;
          }
          finish();
          line++;
          continue;
        }
        if (code == ' ' || code == '\t' || code == 0xA0 || code == 0x3000) {
          finish();
          continue;
        }
        double left = 0, right = 0, bottom = 0, top = 0;
        const bool drawn = !FPDFText_IsGenerated(text_page, i) &&
                           FPDFText_GetCharBox(text_page, i, &left, &right, &bottom, &top);
        FS_RECTF loose = {0, 0, 0, 0};
        float height = 0;
        if (drawn && FPDFText_GetLooseCharBox(text_page, i, &loose)) {
          height = loose.top > loose.bottom ? loose.top - loose.bottom : loose.bottom - loose.top;
        }
        // Letters far apart with no space between them (table cells drawn one after another)
        // are separate words.
        if (drawn && boxed && left > last_right + (height > 0 ? height * 0.6 : 4.0)) {
          finish();
        }
        if (!AppendCode(units, &used, code)) {
          continue;
        }
        if (drawn) {
          float mapped[4];
          float* box = boxes + words * ALLOO_PDFRENDER_WORD_FLOATS;
          if (shown.Map(left, bottom, right, top, mapped)) {
            if (!boxed || mapped[0] < box[0]) box[0] = mapped[0];
            if (!boxed || mapped[1] < box[1]) box[1] = mapped[1];
            if (!boxed || mapped[2] > box[2]) box[2] = mapped[2];
            if (!boxed || mapped[3] > box[3]) box[3] = mapped[3];
            boxed = true;
          }
          last_right = right;
          if (height > size) size = height;
          letters++;
          if (IsBold(text_page, i)) bold++;
        }
      }
      finish();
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
  g_text_lines = (int32_t)words;
  return (int32_t)used;
}

void alloo_pdfrender_pictures_release(void) {
  free(g_pictures);
  g_pictures = nullptr;
  g_picture_count = 0;
}

int32_t alloo_pdfrender_pictures(int32_t page) {
  alloo_pdfrender_pictures_release();
  if (!g_document || page < 0 || page >= FPDF_GetPageCount(g_document)) {
    return ALLOO_PDFRENDER_BAD_ARGUMENT;
  }
  FPDF_PAGE loaded = FPDF_LoadPage(g_document, page);
  if (!loaded) {
    return ALLOO_PDFRENDER_DAMAGED;
  }
  float* boxes = static_cast<float*>(calloc((size_t)ALLOO_PDFRENDER_MAX_PICTURES * 4, sizeof(float)));
  if (!boxes) {
    FPDF_ClosePage(loaded);
    return ALLOO_PDFRENDER_NO_MEMORY;
  }
  const ShownPage shown(loaded);
  PictureList list = {&shown, boxes, 0, ALLOO_PDFRENDER_MAX_PICTURES};
  const FS_MATRIX identity = {1, 0, 0, 1, 0, 0};
  const int objects = FPDFPage_CountObjects(loaded);
  for (int i = 0; i < objects && list.count < list.capacity; i++) {
    list.Add(FPDFPage_GetObject(loaded, i), identity, 0);
  }
  FPDF_ClosePage(loaded);
  g_pictures = boxes;
  g_picture_count = list.count;
  return list.count;
}

const float* alloo_pdfrender_picture_boxes(void) {
  return g_pictures;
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
