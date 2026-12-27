// The text reader's C interface over Tesseract (see alloo_ocr.h).
// Every entry point catches all exceptions and turns them into a status code and a message.
#include "alloo_ocr.h"

#include <cstdlib>
#include <cstring>
#include <exception>
#include <map>
#include <memory>
#include <new>
#include <string>
#include <vector>

#include <allheaders.h>
#include <tesseract/baseapi.h>
#include <tesseract/resultiterator.h>

namespace {

// Thrown by alloo_ocr_fail when Tesseract gives up on an internal check.
struct ReaderStopped {};

std::unique_ptr<tesseract::TessBaseAPI> g_api;
// Language files by name while alloo_ocr_init runs (Tesseract reads them through file_reader).
std::map<std::string, std::vector<char>>* g_models = nullptr;
bool g_have_result = false;
std::vector<int32_t> g_words;
std::string g_words_text;
std::string g_text;
std::string g_message;

constexpr const char* kDataPath = "/models/";
constexpr const char* kSuffix = ".traineddata";

bool file_reader(const char* filename, std::vector<char>* data) {
  if (g_models == nullptr || filename == nullptr || data == nullptr) return false;
  std::string path(filename);
  const size_t prefix = std::strlen(kDataPath), suffix = std::strlen(kSuffix);
  if (path.size() <= prefix + suffix || path.compare(0, prefix, kDataPath) != 0 ||
      path.compare(path.size() - suffix, suffix, kSuffix) != 0) {
    return false;
  }
  auto found = g_models->find(path.substr(prefix, path.size() - prefix - suffix));
  if (found == g_models->end()) return false;
  *data = found->second;
  return true;
}

bool valid_name(const char* name, size_t limit) {
  if (name == nullptr) return false;
  size_t length = 0;
  for (; length <= limit && name[length] != '\0'; length++) {
    char c = name[length];
    bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_';
    if (!ok) return false;
  }
  return length > 0 && length <= limit;
}

void clear_result() {
  g_have_result = false;
  std::vector<int32_t>().swap(g_words);
  std::string().swap(g_words_text);
  std::string().swap(g_text);
}

void close_reader() {
  clear_result();
  if (g_api) {
    try {
      g_api->End();
    } catch (...) {
    }
    g_api.reset();
  }
}

int32_t fail(int32_t code, const char* message) {
  g_message = message;
  return code;
}

// Runs `work`, turning exceptions into status codes. A failure inside Tesseract closes the
// reader, since its state can no longer be trusted.
template <typename Work>
int32_t guarded(Work work) {
  try {
    return work();
  } catch (std::bad_alloc const&) {
    close_reader();
    return fail(ALLOO_OCR_NO_MEMORY, "Out of memory.");
  } catch (std::exception const& error) {
    close_reader();
    return fail(ALLOO_OCR_FAILED, error.what());
  } catch (...) {
    close_reader();
    return fail(ALLOO_OCR_FAILED, "The text reader stopped on an internal error.");
  }
}

void put_word(tesseract::ResultIterator& it, int32_t line) {
  int left = 0, top = 0, right = 0, bottom = 0;
  if (!it.BoundingBox(tesseract::RIL_WORD, &left, &top, &right, &bottom)) return;
  std::unique_ptr<char[]> text(it.GetUTF8Text(tesseract::RIL_WORD));
  if (!text || text[0] == '\0') return;
  int x1 = left, y1 = bottom, x2 = right, y2 = bottom;
  if (!it.Baseline(tesseract::RIL_TEXTLINE, &x1, &y1, &x2, &y2)) {
    x1 = left, y1 = bottom, x2 = right, y2 = bottom;
  }
  float confidence = it.Confidence(tesseract::RIL_WORD);
  if (!(confidence >= 0)) confidence = 0;
  if (confidence > 100) confidence = 100;
  const size_t length = std::strlen(text.get());
  if (g_words_text.size() + length > INT32_MAX / 2) throw std::bad_alloc();
  const int32_t fields[ALLOO_OCR_WORD_FIELDS] = {
    left, top, right, bottom, static_cast<int32_t>(confidence + 0.5f), line,
    static_cast<int32_t>(g_words_text.size()), static_cast<int32_t>(length),
    x1, y1, x2, y2, it.IsAtBeginningOf(tesseract::RIL_PARA) ? 1 : 0,
  };
  g_words.insert(g_words.end(), fields, fields + ALLOO_OCR_WORD_FIELDS);
  g_words_text.append(text.get(), length);
}

}  // namespace

[[noreturn]] void alloo_ocr_fail(void) {
  throw ReaderStopped{};
}

extern "C" {

__attribute__((weak)) void* alloo_alloc(size_t size) {
  return malloc(size ? size : 1);
}

__attribute__((weak)) void alloo_free(void* pointer) {
  free(pointer);
}

int32_t alloo_ocr_init(const char* languages, const char* const* names, const uint8_t* const* data,
                       const uint32_t* lengths, int32_t count) {
  g_message.clear();
  close_reader();
  if (!languages || !names || !data || !lengths || count < 1 || count > ALLOO_OCR_MAX_MODELS) {
    return fail(ALLOO_OCR_BAD_ARGUMENT, "Bad arguments.");
  }
  // "eng+hin": names joined by '+'.
  std::vector<std::string> wanted;
  {
    size_t length = strnlen(languages, 64);
    if (length == 0 || length >= 64) return fail(ALLOO_OCR_BAD_ARGUMENT, "Bad language list.");
    std::string list(languages, length);
    size_t start = 0;
    while (start <= list.size()) {
      size_t end = list.find('+', start);
      if (end == std::string::npos) end = list.size();
      std::string name = list.substr(start, end - start);
      if (!valid_name(name.c_str(), 31)) return fail(ALLOO_OCR_BAD_ARGUMENT, "Bad language list.");
      wanted.push_back(name);
      start = end + 1;
    }
  }
  // Leptonica reports problems on stderr; the status codes here say all the caller needs.
  setMsgSeverity(L_SEVERITY_NONE);
  return guarded([&]() -> int32_t {
    std::map<std::string, std::vector<char>> models;
    for (int32_t i = 0; i < count; i++) {
      if (!valid_name(names[i], 31) || !data[i] || lengths[i] == 0 || lengths[i] > ALLOO_OCR_MAX_MODEL_BYTES) {
        return fail(ALLOO_OCR_BAD_ARGUMENT, "Bad language file.");
      }
      const char* bytes = reinterpret_cast<const char*>(data[i]);
      models[names[i]] = std::vector<char>(bytes, bytes + lengths[i]);
    }
    for (const auto& name : wanted) {
      if (models.find(name) == models.end()) return fail(ALLOO_OCR_BAD_MODEL, "A language file is missing.");
    }
    std::string list = wanted[0];
    for (size_t i = 1; i < wanted.size(); i++) list += "+" + wanted[i];

    g_models = &models;
    struct Forget {
      ~Forget() { g_models = nullptr; }
    } forget;
    auto api = std::make_unique<tesseract::TessBaseAPI>();
    // Keep Tesseract's notes out of the output.
    std::vector<std::string> keys = {"debug_file"}, values = {"/dev/null"};
    int status = api->Init(kDataPath, 0, list.c_str(), tesseract::OEM_LSTM_ONLY, nullptr, 0, &keys, &values,
                           false, file_reader);
    if (status != 0) return fail(ALLOO_OCR_BAD_MODEL, "A language file could not be read.");
    std::vector<std::string> loaded;
    api->GetLoadedLanguagesAsVector(&loaded);
    for (const auto& name : wanted) {
      bool found = false;
      for (const auto& have : loaded) found = found || have == name;
      if (!found) return fail(ALLOO_OCR_BAD_MODEL, "A language file could not be read.");
    }
    g_api = std::move(api);
    return ALLOO_OCR_OK;
  });
}

int32_t alloo_ocr_recognize(const uint8_t* pixels, int32_t width, int32_t height, int32_t bytes_per_pixel,
                            int32_t stride, int32_t dpi, int32_t layout) {
  g_message.clear();
  clear_result();
  if (!g_api) return fail(ALLOO_OCR_NOT_READY, "The reader is not set up.");
  if (!pixels || width < 1 || height < 1 || (bytes_per_pixel != 1 && bytes_per_pixel != 4)) {
    return fail(ALLOO_OCR_BAD_ARGUMENT, "Bad picture.");
  }
  if (width > ALLOO_OCR_MAX_SIDE || height > ALLOO_OCR_MAX_SIDE ||
      static_cast<uint64_t>(width) * static_cast<uint64_t>(height) > ALLOO_OCR_MAX_PIXELS) {
    return fail(ALLOO_OCR_TOO_LARGE, "The picture is too large.");
  }
  if (stride < width * bytes_per_pixel) return fail(ALLOO_OCR_BAD_ARGUMENT, "Bad row length.");
  if (dpi == 0) dpi = 300;
  if (dpi < 70 || dpi > 2400) return fail(ALLOO_OCR_BAD_ARGUMENT, "Bad resolution.");
  tesseract::PageSegMode mode;
  switch (layout) {
    case ALLOO_OCR_LAYOUT_AUTO: mode = tesseract::PSM_AUTO; break;
    case ALLOO_OCR_LAYOUT_COLUMN: mode = tesseract::PSM_SINGLE_COLUMN; break;
    case ALLOO_OCR_LAYOUT_BLOCK: mode = tesseract::PSM_SINGLE_BLOCK; break;
    case ALLOO_OCR_LAYOUT_LINE: mode = tesseract::PSM_SINGLE_LINE; break;
    case ALLOO_OCR_LAYOUT_SPARSE: mode = tesseract::PSM_SPARSE_TEXT; break;
    default: return fail(ALLOO_OCR_BAD_ARGUMENT, "Bad layout.");
  }
  return guarded([&]() -> int32_t {
    g_api->SetPageSegMode(mode);
    g_api->SetImage(pixels, width, height, bytes_per_pixel, stride);
    g_api->SetSourceResolution(dpi);
    if (g_api->Recognize(nullptr) != 0) {
      g_api->Clear();
      return fail(ALLOO_OCR_FAILED, "The picture could not be read.");
    }
    std::unique_ptr<tesseract::ResultIterator> it(g_api->GetIterator());
    int32_t line = -1;
    if (it) {
      do {
        if (it->Empty(tesseract::RIL_WORD)) continue;
        if (line < 0 || it->IsAtBeginningOf(tesseract::RIL_TEXTLINE)) line++;
        put_word(*it, line);
      } while (it->Next(tesseract::RIL_WORD));
    }
    g_have_result = true;
    return static_cast<int32_t>(g_words.size() / ALLOO_OCR_WORD_FIELDS);
  });
}

const int32_t* alloo_ocr_result(void) {
  return g_have_result ? g_words.data() : nullptr;
}

int32_t alloo_ocr_result_size(void) {
  return g_have_result ? static_cast<int32_t>(g_words.size() / ALLOO_OCR_WORD_FIELDS) : 0;
}

const char* alloo_ocr_words_text(void) {
  return g_have_result ? g_words_text.data() : nullptr;
}

int32_t alloo_ocr_words_text_size(void) {
  return g_have_result ? static_cast<int32_t>(g_words_text.size()) : 0;
}

int32_t alloo_ocr_text(int32_t kind) {
  g_message.clear();
  std::string().swap(g_text);
  if (!g_api || !g_have_result) return fail(ALLOO_OCR_NOT_READY, "No picture has been read.");
  if (kind != 0 && kind != 1) return fail(ALLOO_OCR_BAD_ARGUMENT, "Bad text kind.");
  return guarded([&]() -> int32_t {
    std::unique_ptr<char[]> text(kind == 0 ? g_api->GetUTF8Text() : g_api->GetHOCRText(0));
    if (!text) return fail(ALLOO_OCR_FAILED, "The text could not be made.");
    g_text.assign(text.get());
    if (g_text.size() > INT32_MAX / 2) throw std::bad_alloc();
    return static_cast<int32_t>(g_text.size());
  });
}

const char* alloo_ocr_text_data(void) {
  return g_text.c_str();
}

void alloo_ocr_release(void) {
  clear_result();
  if (g_api) {
    try {
      g_api->Clear();
    } catch (...) {
      close_reader();
    }
  }
}

void alloo_ocr_close(void) {
  close_reader();
}

const char* alloo_ocr_message(void) {
  return g_message.c_str();
}

}  // extern "C"
