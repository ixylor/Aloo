// This engine only draws pages and never saves a PDF, so the font subsetter PDFium's writer
// calls (which needs HarfBuzz) is replaced by one that subsets nothing.
#include "core/fpdfapi/edit/cpdf_fontsubsetter.h"

#include "core/fpdfapi/parser/cpdf_dictionary.h"
#include "core/fpdfapi/parser/cpdf_document.h"
#include "core/fpdfapi/parser/cpdf_object.h"
#include "core/fpdfapi/parser/cpdf_stream.h"

CPDF_FontSubsetter::CPDF_FontSubsetter(CPDF_Document* doc) : doc_(doc) {}

CPDF_FontSubsetter::~CPDF_FontSubsetter() = default;

std::map<uint32_t, RetainPtr<const CPDF_Object>> CPDF_FontSubsetter::GenerateObjectOverrides(
    pdfium::span<const uint32_t> /*new_obj_nums*/) {
  return {};
}

CPDF_FontSubsetter::SubsetCandidate::SubsetCandidate() = default;

CPDF_FontSubsetter::SubsetCandidate::~SubsetCandidate() = default;
