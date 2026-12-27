/* Included before Tesseract's error reporter: a failed internal check throws a C++ exception
   (caught by src/alloo_ocr.cpp, which then starts the reader afresh) instead of ending the
   program. */
#ifndef ALLOO_OCR_NO_ABORT_H
#define ALLOO_OCR_NO_ABORT_H
#include <cstdlib>
[[noreturn]] void alloo_ocr_fail(void);
#define abort() alloo_ocr_fail()
#endif
