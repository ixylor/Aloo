// Three small ICU functions whose own source files (putil.cpp, udataswp.cpp, unistr_cnv.cpp)
// would bring in ICU's data loading and code page converters, which this engine leaves out.
// They behave as ICU's own do for what is built here.
#include <stdarg.h>
#include <stdint.h>

#include "putilimp.h"
#include "udataswp.h"
#include "unicode/unistr.h"

U_CAPI UBool U_EXPORT2 uprv_add32_overflow(int32_t a, int32_t b, int32_t* res) {
  const int64_t sum = static_cast<int64_t>(a) + static_cast<int64_t>(b);
  *res = static_cast<int32_t>(sum);
  return sum != *res;
}

U_CAPI void U_EXPORT2 udata_printError(const UDataSwapper* ds, const char* fmt, ...) {
  if (ds->printError != nullptr) {
    va_list args;
    va_start(args, fmt);
    ds->printError(ds->printErrorContext, fmt, args);
    va_end(args);
  }
}

U_NAMESPACE_BEGIN

// Used only with plain ASCII text (ICU's bidi isolate markers), which reads the same in every
// code page, so the invariant-character constructor is exact.
UnicodeString::UnicodeString(const char* codepageData)
    : UnicodeString(codepageData, -1, UnicodeString::kInvariant) {}

U_NAMESPACE_END
