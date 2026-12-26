// Page editing (merge, select, rotate) on top of qpdf. Every entry point catches all
// exceptions and turns them into a status code and a message.
#include "alloo_pdfedit.h"

#include <qpdf/Pipeline.hh>
#include <qpdf/QPDF.hh>
#include <qpdf/QPDFExc.hh>
#include <qpdf/QPDFObjGen.hh>
#include <qpdf/QPDFObjectHandle.hh>
#include <qpdf/QPDFPageObjectHelper.hh>
#include <qpdf/QPDFWriter.hh>

#include <cstdlib>
#include <map>
#include <memory>
#include <new>
#include <set>
#include <string>
#include <utility>
#include <vector>

namespace
{
struct Document
{
    uint8_t* data = nullptr;
    size_t length = 0;
    std::unique_ptr<QPDF> pdf;
    std::vector<QPDFObjectHandle> pages;

    Document() = default;
    Document(Document const&) = delete;
    Document& operator=(Document const&) = delete;
    ~Document()
    {
        pdf.reset();
        std::free(data);
    }
};

std::map<int, std::unique_ptr<Document>> documents;
int next_number = 1;
std::string output;
std::string message;

// Collects the written file in `output`.
class OutputPipeline final: public Pipeline
{
  public:
    OutputPipeline() :
        Pipeline("output", nullptr)
    {
    }
    void
    write(unsigned char const* data, size_t length) override
    {
        output.append(reinterpret_cast<char const*>(data), length);
    }
    void
    finish() override
    {
    }
};

std::unique_ptr<QPDF>
read_pdf(uint8_t const* data, size_t length)
{
    auto pdf = std::make_unique<QPDF>();
    pdf->setSuppressWarnings(true);
    pdf->processMemoryFile("input.pdf", reinterpret_cast<char const*>(data), length, "");
    return pdf;
}

int
fail(int status, std::string const& text)
{
    try {
        message = text;
    } catch (...) {
        message.clear();
    }
    return status;
}

// Runs `work`, mapping exceptions to statuses.
template <typename Work>
int
guarded(Work work)
{
    try {
        message.clear();
        return work();
    } catch (QPDFExc const& error) {
        if (error.getErrorCode() == qpdf_e_password) {
            return fail(ALLOO_PDFEDIT_ENCRYPTED, "The PDF is protected with a password.");
        }
        return fail(ALLOO_PDFEDIT_DAMAGED, error.what());
    } catch (std::bad_alloc const&) {
        return fail(ALLOO_PDFEDIT_MEMORY, "Not enough memory.");
    } catch (std::exception const& error) {
        return fail(ALLOO_PDFEDIT_FAILED, error.what());
    } catch (...) {
        return fail(ALLOO_PDFEDIT_FAILED, "Unknown error.");
    }
}

Document*
find(int number)
{
    auto it = documents.find(number);
    return it == documents.end() ? nullptr : it->second.get();
}
} // namespace

extern "C" void*
alloo_alloc(size_t size)
{
    return std::malloc(size ? size : 1);
}

extern "C" void
alloo_free(void* pointer)
{
    std::free(pointer);
}

extern "C" int
alloo_pdfedit_open(uint8_t* data, size_t length)
{
    if (!data) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No data.");
    }
    if (documents.size() >= ALLOO_PDFEDIT_MAX_DOCUMENTS) {
        std::free(data);
        return fail(ALLOO_PDFEDIT_LIMIT, "Too many documents are open.");
    }
    std::unique_ptr<Document> document;
    int status = guarded([&]() {
        document = std::make_unique<Document>();
        document->data = data;
        document->length = length;
        data = nullptr;
        document->pdf = read_pdf(document->data, length);
        if (document->pdf->isEncrypted()) {
            return fail(ALLOO_PDFEDIT_ENCRYPTED, "The PDF is protected with a password.");
        }
        document->pdf->pushInheritedAttributesToPage();
        document->pages = document->pdf->getAllPages();
        if (document->pages.size() > ALLOO_PDFEDIT_MAX_PAGES) {
            return fail(ALLOO_PDFEDIT_LIMIT, "The PDF has too many pages.");
        }
        int number = next_number;
        documents.emplace(number, std::move(document));
        next_number = next_number == 0x7fffffff ? 1 : next_number + 1;
        return number;
    });
    std::free(data);
    return status;
}

extern "C" int
alloo_pdfedit_pages(int number)
{
    Document* document = find(number);
    if (!document) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No such document.");
    }
    return static_cast<int>(document->pages.size());
}

extern "C" void
alloo_pdfedit_close(int number)
{
    try {
        documents.erase(number);
    } catch (...) {
    }
}

extern "C" int
alloo_pdfedit_write(
    int32_t const* numbers, uint32_t const* pages, int32_t const* turns, size_t count)
{
    output.clear();
    if (!numbers || !pages || count == 0) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No pages chosen.");
    }
    if (count > ALLOO_PDFEDIT_MAX_PAGES) {
        return fail(ALLOO_PDFEDIT_LIMIT, "Too many pages.");
    }
    for (size_t i = 0; i < count; ++i) {
        Document* document = find(numbers[i]);
        if (!document || pages[i] >= document->pages.size()) {
            return fail(ALLOO_PDFEDIT_ARGUMENT, "A page number is out of range.");
        }
        if (turns && turns[i] != 0 && turns[i] != 90 && turns[i] != 180 && turns[i] != 270) {
            return fail(ALLOO_PDFEDIT_ARGUMENT, "Pages turn by 90, 180 or 270 degrees.");
        }
    }

    int status = guarded([&]() {
        Document* base = find(numbers[0]);
        // The first document is read again so its own copy can be changed freely.
        auto pdf = read_pdf(base->data, base->length);
        pdf->pushInheritedAttributesToPage();
        std::vector<QPDFObjectHandle> const original = pdf->getAllPages();
        if (original.size() != base->pages.size()) {
            return fail(ALLOO_PDFEDIT_FAILED, "The PDF changed while it was read.");
        }
        for (auto const& page: original) {
            pdf->removePage(page);
        }

        std::set<QPDFObjGen> kept;
        std::set<std::pair<int, QPDFObjGen>> copied;
        for (size_t i = 0; i < count; ++i) {
            QPDFObjectHandle page;
            if (numbers[i] == numbers[0]) {
                page = original[pages[i]];
                if (!kept.insert(page.getObjGen()).second) {
                    page = QPDFPageObjectHelper(page).shallowCopyPage().getObjectHandle();
                }
            } else {
                page = find(numbers[i])->pages[pages[i]];
                if (!copied.insert({numbers[i], page.getObjGen()}).second) {
                    page = QPDFPageObjectHelper(page).shallowCopyPage().getObjectHandle();
                }
            }
            pdf->addPage(page, false);
            if (turns && turns[i]) {
                // addPage copies a page from another file; turn the copy, not the source.
                QPDFObjectHandle added = pdf->getAllPages().back();
                QPDFPageObjectHelper(added).rotatePage(turns[i], true);
            }
        }
        // Pages left out are replaced with null so bookmarks and links to them do not pull
        // them back into the file.
        for (auto const& page: original) {
            if (!kept.contains(page.getObjGen())) {
                pdf->replaceObject(page.getObjGen(), QPDFObjectHandle::newNull());
            }
        }

        OutputPipeline sink;
        QPDFWriter writer(*pdf);
        writer.setOutputPipeline(&sink);
        writer.setDeterministicID(true);
        writer.write();
        return static_cast<int>(ALLOO_PDFEDIT_OK);
    });
    if (status != ALLOO_PDFEDIT_OK) {
        output.clear();
        output.shrink_to_fit();
    }
    return status;
}

extern "C" uint8_t const*
alloo_pdfedit_output(void)
{
    return reinterpret_cast<uint8_t const*>(output.data());
}

extern "C" size_t
alloo_pdfedit_output_size(void)
{
    return output.size();
}

extern "C" void
alloo_pdfedit_output_free(void)
{
    output.clear();
    output.shrink_to_fit();
}

extern "C" char const*
alloo_pdfedit_message(void)
{
    return message.c_str();
}
