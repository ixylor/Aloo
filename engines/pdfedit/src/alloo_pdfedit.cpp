// Page editing (merge, select, rotate), passwords, repair, document details and making PDFs
// smaller on top of qpdf.
// Every entry point catches all exceptions and turns them into a status code and a message.
#include "alloo_pdfedit.h"

#include <qpdf/Buffer.hh>
#include <qpdf/Constants.h>
#include <qpdf/QPDFAcroFormDocumentHelper.hh>
#include <qpdf/QPDFAnnotationObjectHelper.hh>
#include <qpdf/QPDFFormFieldObjectHelper.hh>
#include <qpdf/QPDFPageDocumentHelper.hh>
#include <qpdf/Pipeline.hh>
#include <qpdf/Pl_Flate.hh>
#include <qpdf/QPDF.hh>
#include <qpdf/QPDFExc.hh>
#include <qpdf/QPDFObjGen.hh>
#include <qpdf/QPDFObjectHandle.hh>
#include <qpdf/QPDFPageObjectHelper.hh>
#include <qpdf/QPDFWriter.hh>
#include <qpdf/QUtil.hh>
#include <qpdf/RandomDataProvider.hh>

#include "glyphless_font.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <random>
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

// Random bytes for keys, salts and AES starting blocks come from the system (the browser's
// crypto.getRandomValues in WebAssembly), never from qpdf's fallback generator.
class SystemRandom final: public RandomDataProvider
{
  public:
    void
    provideRandomData(unsigned char* data, size_t length) override
    {
        std::random_device device;
        size_t at = 0;
        while (at < length) {
            unsigned int value = device();
            for (size_t byte = 0; byte < sizeof value && at < length; ++byte) {
                data[at++] = static_cast<unsigned char>(value >> (8 * byte));
            }
            value = 0;
        }
    }
};

SystemRandom system_random;

void
use_system_random()
{
    QUtil::setRandomDataProvider(&system_random);
}

// Overwrites a string that held a password before it is freed.
void
wipe(std::string& text)
{
    volatile char* bytes = text.data();
    for (size_t i = 0; i < text.size(); ++i) {
        bytes[i] = 0;
    }
    text.clear();
}

// Makes sure no message repeats the password, whatever qpdf put in it.
int
scrub(int status, std::string const& password)
{
    if (!password.empty() && message.find(password) != std::string::npos) {
        message = "The PDF could not be read.";
    }
    return status;
}

void
write_to_output(QPDFWriter& writer)
{
    output.clear();
    OutputPipeline sink;
    writer.setOutputPipeline(&sink);
    writer.write();
}

int
page_total(QPDF& pdf)
{
    size_t const count = pdf.getAllPages().size();
    if (count > ALLOO_PDFEDIT_MAX_PAGES) {
        return fail(ALLOO_PDFEDIT_LIMIT, "The PDF has too many pages.");
    }
    return static_cast<int>(count);
}

int
finish(int status)
{
    if (status < 0) {
        output.clear();
        output.shrink_to_fit();
    }
    return status;
}

// A value for one line of alloo_pdfedit_details: no tabs or line breaks, at most 300 bytes.
std::string
clean(std::string text)
{
    for (auto& c: text) {
        if (static_cast<unsigned char>(c) < 0x20) {
            c = ' ';
        }
    }
    if (text.size() > 300) {
        size_t end = 300;
        while (end > 0 && (static_cast<unsigned char>(text[end]) & 0xC0) == 0x80) {
            --end;
        }
        text.resize(end);
        text += "...";
    }
    return text;
}

std::string
value_text(QPDFObjectHandle value)
{
    if (value.isString()) {
        return value.getUTF8Value();
    }
    if (value.isName()) {
        return value.getName().substr(1);
    }
    if (value.isNumber() || value.isBool()) {
        return value.unparse();
    }
    return "(not text)";
}

double
side(double value)
{
    value = value < 0 ? -value : value;
    return value < 1 ? 1 : value > 1e6 ? 1e6 : value;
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

namespace
{
// Takes ownership of `data` (from malloc) in every case and adds it to the open documents.
// Must run inside guarded().
int
add_document(uint8_t*& data, size_t length)
{
    auto document = std::make_unique<Document>();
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
}

// Moves the last output into a malloc'd buffer for add_document. Must run inside guarded().
uint8_t*
take_output(size_t& length)
{
    length = output.size();
    auto* copy = static_cast<uint8_t*>(std::malloc(length ? length : 1));
    if (!copy) {
        throw std::bad_alloc();
    }
    if (length) {
        std::memcpy(copy, output.data(), length);
    }
    output.clear();
    output.shrink_to_fit();
    return copy;
}
} // namespace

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
    int status = guarded([&]() { return add_document(data, length); });
    std::free(data);
    return status;
}

extern "C" int
alloo_pdfedit_open_password(
    uint8_t* data, size_t length, char const* password, size_t password_length)
{
    if (!data || (!password && password_length)) {
        std::free(data);
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No data.");
    }
    if (documents.size() >= ALLOO_PDFEDIT_MAX_DOCUMENTS) {
        std::free(data);
        return fail(ALLOO_PDFEDIT_LIMIT, "Too many documents are open.");
    }
    if (password_length > ALLOO_PDFEDIT_MAX_PASSWORD) {
        std::free(data);
        return fail(ALLOO_PDFEDIT_WRONG_PASSWORD, "The password does not open this PDF.");
    }
    std::string key;
    uint8_t* plain = nullptr;
    int status = guarded([&]() {
        key.assign(password ? password : "", password_length);
        size_t plain_length = 0;
        {
            auto pdf = std::make_unique<QPDF>();
            pdf->setSuppressWarnings(true);
            try {
                pdf->processMemoryFile(
                    "input.pdf", reinterpret_cast<char const*>(data), length, key.c_str());
            } catch (QPDFExc const& error) {
                if (error.getErrorCode() == qpdf_e_password) {
                    return fail(
                        ALLOO_PDFEDIT_WRONG_PASSWORD, "The password does not open this PDF.");
                }
                throw;
            }
            int pages = page_total(*pdf);
            if (pages < 0) {
                return pages;
            }
            // The open copy has no password, so pages can be read again for each write.
            QPDFWriter writer(*pdf);
            writer.setPreserveEncryption(false);
            writer.setDeterministicID(true);
            write_to_output(writer);
            plain = take_output(plain_length);
        }
        std::free(data);
        data = nullptr;
        return add_document(plain, plain_length);
    });
    std::free(plain);
    std::free(data);
    status = scrub(status, key);
    wipe(key);
    return status;
}

extern "C" int
alloo_pdfedit_open_blank(uint32_t width, uint32_t height)
{
    if (width < ALLOO_PDFEDIT_MIN_PAGE_SIDE || height < ALLOO_PDFEDIT_MIN_PAGE_SIDE ||
        width > ALLOO_PDFEDIT_MAX_PAGE_SIDE || height > ALLOO_PDFEDIT_MAX_PAGE_SIDE) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "The page size is out of range.");
    }
    if (documents.size() >= ALLOO_PDFEDIT_MAX_DOCUMENTS) {
        return fail(ALLOO_PDFEDIT_LIMIT, "Too many documents are open.");
    }
    uint8_t* data = nullptr;
    int status = guarded([&]() {
        size_t length = 0;
        {
            QPDF pdf;
            pdf.emptyPDF();
            QPDFObjectHandle page = pdf.makeIndirectObject(QPDFObjectHandle::newDictionary());
            page.replaceKey("/Type", QPDFObjectHandle::newName("/Page"));
            page.replaceKey(
                "/MediaBox",
                QPDFObjectHandle::newArray(std::vector<QPDFObjectHandle>{
                    QPDFObjectHandle::newInteger(0),
                    QPDFObjectHandle::newInteger(0),
                    QPDFObjectHandle::newInteger(width),
                    QPDFObjectHandle::newInteger(height)}));
            page.replaceKey("/Resources", QPDFObjectHandle::newDictionary());
            page.replaceKey("/Contents", pdf.newStream(std::string()));
            pdf.addPage(page, false);
            QPDFWriter writer(pdf);
            writer.setDeterministicID(true);
            write_to_output(writer);
            data = take_output(length);
        }
        return add_document(data, length);
    });
    std::free(data);
    return status;
}

extern "C" int
alloo_pdfedit_page_size(int number, uint32_t page, uint32_t* size)
{
    Document* document = find(number);
    if (!document || page >= document->pages.size() || !size) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "A page number is out of range.");
    }
    return guarded([&]() {
        QPDFObjectHandle handle = document->pages[page];
        QPDFPageObjectHelper helper(handle);
        double width = 612;
        double height = 792;
        QPDFObjectHandle box = helper.getCropBox();
        if (box.isRectangle()) {
            auto const rectangle = box.getArrayAsRectangle();
            QPDFObjectHandle unit = handle.getKey("/UserUnit");
            double const scale =
                unit.isNumber() && unit.getNumericValue() > 0 ? unit.getNumericValue() : 1;
            width = side((rectangle.urx - rectangle.llx) * scale);
            height = side((rectangle.ury - rectangle.lly) * scale);
        }
        QPDFObjectHandle rotate = handle.getKey("/Rotate");
        if (rotate.isInteger() && ((rotate.getIntValue() % 180) + 180) % 180 == 90) {
            std::swap(width, height);
        }
        size[0] = static_cast<uint32_t>(width + 0.5);
        size[1] = static_cast<uint32_t>(height + 0.5);
        return static_cast<int>(ALLOO_PDFEDIT_OK);
    });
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

extern "C" int
alloo_pdfedit_lock_state(uint8_t const* data, size_t length)
{
    // `data` may be the last output: keep it alive until this call is done.
    std::string const previous = std::exchange(output, std::string());
    if (!data) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No data.");
    }
    return guarded([&]() {
        try {
            auto pdf = read_pdf(data, length);
            return static_cast<int>(
                pdf->isEncrypted() ? ALLOO_PDFEDIT_LOCK_LIMITS : ALLOO_PDFEDIT_LOCK_NONE);
        } catch (QPDFExc const& error) {
            if (error.getErrorCode() == qpdf_e_password) {
                return static_cast<int>(ALLOO_PDFEDIT_LOCK_PASSWORD);
            }
            throw;
        }
    });
}

extern "C" int
alloo_pdfedit_unlock(
    uint8_t const* data, size_t length, char const* password, size_t password_length)
{
    // `data` may be the last output: keep it alive until this call is done.
    std::string const previous = std::exchange(output, std::string());
    if (!data || (!password && password_length)) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No data.");
    }
    if (password_length > ALLOO_PDFEDIT_MAX_PASSWORD) {
        return fail(ALLOO_PDFEDIT_WRONG_PASSWORD, "The password does not open this PDF.");
    }
    std::string key;
    int status = guarded([&]() {
        key.assign(password ? password : "", password_length);
        auto pdf = std::make_unique<QPDF>();
        pdf->setSuppressWarnings(true);
        try {
            pdf->processMemoryFile(
                "input.pdf", reinterpret_cast<char const*>(data), length, key.c_str());
        } catch (QPDFExc const& error) {
            if (error.getErrorCode() == qpdf_e_password) {
                return fail(ALLOO_PDFEDIT_WRONG_PASSWORD, "The password does not open this PDF.");
            }
            throw;
        }
        int pages = page_total(*pdf);
        if (pages < 0) {
            return pages;
        }
        QPDFWriter writer(*pdf);
        writer.setPreserveEncryption(false);
        writer.setDeterministicID(true);
        write_to_output(writer);
        return pages;
    });
    status = scrub(status, key);
    wipe(key);
    return finish(status);
}

extern "C" int
alloo_pdfedit_protect(
    uint8_t const* data, size_t length, char const* password, size_t password_length, int allow)
{
    // `data` may be the last output: keep it alive until this call is done.
    std::string const previous = std::exchange(output, std::string());
    if (!data || !password || password_length == 0) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "A password is needed.");
    }
    if (password_length > ALLOO_PDFEDIT_MAX_PASSWORD) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "The password is too long.");
    }
    if (std::string(password, password_length).find('\0') != std::string::npos) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "The password has a character that cannot be used.");
    }
    std::string key;
    std::string owner;
    int status = guarded([&]() {
        key.assign(password, password_length);
        auto pdf = read_pdf(data, length);
        if (pdf->isEncrypted()) {
            return fail(ALLOO_PDFEDIT_ENCRYPTED, "The PDF is protected with a password.");
        }
        int pages = page_total(*pdf);
        if (pages < 0) {
            return pages;
        }
        use_system_random();
        // The owner password is random and never leaves this function, so nobody can lift the
        // limits without the open password.
        unsigned char random[32];
        QUtil::initializeWithRandomBytes(random, sizeof random);
        static char const digits[] = "0123456789abcdef";
        owner.reserve(sizeof random * 2);
        for (auto& byte: random) {
            owner += digits[byte >> 4];
            owner += digits[byte & 15];
            byte = 0;
        }
        QPDFWriter writer(*pdf);
        writer.setR6EncryptionParameters(
            key.c_str(),
            owner.c_str(),
            true,
            (allow & ALLOO_PDFEDIT_ALLOW_COPY) != 0,
            false,
            false,
            false,
            false,
            (allow & ALLOO_PDFEDIT_ALLOW_PRINT) ? qpdf_r3p_full : qpdf_r3p_none,
            true);
        write_to_output(writer);
        return pages;
    });
    status = scrub(status, key);
    wipe(key);
    wipe(owner);
    return finish(status);
}

extern "C" int
alloo_pdfedit_repair(uint8_t const* data, size_t length, uint32_t* fixed)
{
    // `data` may be the last output: keep it alive until this call is done.
    std::string const previous = std::exchange(output, std::string());
    if (fixed) {
        *fixed = 0;
    }
    if (!data) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No data.");
    }
    int status = guarded([&]() {
        auto pdf = std::make_unique<QPDF>();
        pdf->setSuppressWarnings(true);
        pdf->setAttemptRecovery(true);
        pdf->processMemoryFile("input.pdf", reinterpret_cast<char const*>(data), length, "");
        if (pdf->isEncrypted()) {
            return fail(ALLOO_PDFEDIT_ENCRYPTED, "The PDF is protected with a password.");
        }
        int pages = page_total(*pdf);
        if (pages < 0) {
            return pages;
        }
        if (pages == 0) {
            return fail(ALLOO_PDFEDIT_UNREPAIRABLE, "No pages could be found.");
        }
        QPDFWriter writer(*pdf);
        writer.setObjectStreamMode(qpdf_o_generate);
        writer.setDeterministicID(true);
        write_to_output(writer);

        uint32_t found = 0;
        for (auto const& warning: pdf->getWarnings()) {
            std::string const& text = warning.getMessageDetail();
            found |= text.find("reconstruct") != std::string::npos ||
                    text.find("xref") != std::string::npos
                ? ALLOO_PDFEDIT_FIXED_INDEX
                : ALLOO_PDFEDIT_FIXED_OTHER;
        }
        // The new file must open cleanly, without any recovery, with the same pages.
        QPDF check;
        check.setSuppressWarnings(true);
        check.setAttemptRecovery(false);
        check.processMemoryFile("repaired.pdf", output.data(), output.size(), "");
        if (check.getAllPages().size() != static_cast<size_t>(pages) || check.anyWarnings()) {
            return fail(ALLOO_PDFEDIT_UNREPAIRABLE, "The rewritten PDF did not check out.");
        }
        if (fixed) {
            *fixed = found;
        }
        return pages;
    });
    if (status == ALLOO_PDFEDIT_DAMAGED) {
        status = ALLOO_PDFEDIT_UNREPAIRABLE;
    }
    return finish(status);
}

extern "C" int
alloo_pdfedit_details(uint8_t const* data, size_t length)
{
    // `data` may be the last output: keep it alive until this call is done.
    std::string const previous = std::exchange(output, std::string());
    if (!data) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No data.");
    }
    int status = guarded([&]() {
        auto pdf = read_pdf(data, length);
        if (pdf->isEncrypted()) {
            return fail(ALLOO_PDFEDIT_ENCRYPTED, "The PDF is protected with a password.");
        }
        int lines = 0;
        QPDFObjectHandle info = pdf->getTrailer().getKey("/Info");
        if (info.isDictionary()) {
            for (auto const& [key, value]: info.getDictAsMap()) {
                if (value.isNull()) {
                    continue;
                }
                if (lines == 100) {
                    break;
                }
                output += "info\t" + clean(key.substr(1)) + "\t" + clean(value_text(value)) + "\n";
                ++lines;
            }
        }
        QPDFObjectHandle root = pdf->getRoot();
        QPDFObjectHandle metadata = root.getKey("/Metadata");
        if (metadata.isStream()) {
            QPDFObjectHandle size = metadata.getDict().getKey("/Length");
            long long bytes = size.isInteger() ? size.getIntValue() : 0;
            output += "xmp\t" + std::to_string(bytes < 0 ? 0 : bytes) + "\n";
            ++lines;
        }
        if (!root.getKey("/PieceInfo").isNull()) {
            output += "pieceinfo\n";
            ++lines;
        }
        size_t thumbnails = 0;
        for (auto const& page: pdf->getAllPages()) {
            if (page.hasKey("/Thumb")) {
                ++thumbnails;
            }
        }
        if (thumbnails) {
            output += "thumbnails\t" + std::to_string(thumbnails) + "\n";
            ++lines;
        }
        return lines;
    });
    return finish(status);
}

extern "C" int
alloo_pdfedit_remove_details(uint8_t const* data, size_t length, int thumbnails)
{
    // `data` may be the last output: keep it alive until this call is done.
    std::string const previous = std::exchange(output, std::string());
    if (!data) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No data.");
    }
    int status = guarded([&]() {
        auto pdf = read_pdf(data, length);
        if (pdf->isEncrypted()) {
            return fail(ALLOO_PDFEDIT_ENCRYPTED, "The PDF is protected with a password.");
        }
        int pages = page_total(*pdf);
        if (pages < 0) {
            return pages;
        }
        pdf->getTrailer().removeKey("/Info");
        QPDFObjectHandle root = pdf->getRoot();
        root.removeKey("/Metadata");
        root.removeKey("/PieceInfo");
        if (thumbnails) {
            for (QPDFObjectHandle page: pdf->getAllPages()) {
                page.removeKey("/Thumb");
            }
        }
        QPDFWriter writer(*pdf);
        writer.setDeterministicID(true);
        write_to_output(writer);
        return pages;
    });
    return finish(status);
}

extern "C" int
alloo_pdfedit_flatten(uint8_t const* data, size_t length, uint32_t* flattened)
{
    // `data` may be the last output: keep it alive until this call is done.
    std::string const previous = std::exchange(output, std::string());
    if (flattened) {
        *flattened = 0;
    }
    if (!data) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No data.");
    }
    int status = guarded([&]() {
        auto pdf = read_pdf(data, length);
        if (pdf->isEncrypted()) {
            return fail(ALLOO_PDFEDIT_ENCRYPTED, "The PDF is protected with a password.");
        }
        int pages = page_total(*pdf);
        if (pages < 0) {
            return pages;
        }
        pdf->pushInheritedAttributesToPage();
        auto& pages_helper = QPDFPageDocumentHelper::get(*pdf);
        auto& form = QPDFAcroFormDocumentHelper::get(*pdf);
        size_t before = 0;
        bool missing = false;
        for (auto& page: pages_helper.getAllPages()) {
            before += page.getAnnotations().size();
            if (!form.hasAcroForm()) {
                continue;
            }
            // A filled field without its own picture of the text: have one drawn first.
            for (auto& widget: form.getWidgetAnnotationsForPage(page)) {
                if (form.getFieldForAnnotation(widget).getFieldType() != "/Btn" &&
                    !widget.getAppearanceStream("/N").isStream()) {
                    missing = true;
                }
            }
        }
        if (missing) {
            form.setNeedAppearances(true);
        }
        form.generateAppearancesIfNeeded();
        pages_helper.flattenAnnotations(an_print, an_invisible | an_hidden);
        size_t after = 0;
        for (auto& page: pages_helper.getAllPages()) {
            after += page.getAnnotations().size();
        }
        if (flattened) {
            *flattened = static_cast<uint32_t>(before > after ? before - after : 0);
        }
        QPDFWriter writer(*pdf);
        writer.setDeterministicID(true);
        write_to_output(writer);
        return pages;
    });
    return finish(status);
}

namespace
{
// A picture that can be made smaller.
struct Picture
{
    QPDFObjGen id;
    int kind = 0;
    uint32_t width = 0;
    uint32_t height = 0;
    uint32_t components = 0;
    uint64_t stored = 0;
    double page_width = 0;
    double page_height = 0;
    // For saving pictures (see describe_for_saving).
    uint32_t reason = 0;
    uint32_t bits = 8;
    bool invert = false;
    // Indexed colours: the colour table (`components` bytes per entry) and its last index.
    std::string palette;
    int highest = -1;
    QPDFObjGen mask;
    uint32_t mask_width = 0;
    uint32_t mask_height = 0;
    uint32_t mask_bits = 8;
    bool mask_invert = false;
    uint32_t page = 0;
};

struct Squeeze
{
    uint8_t* data = nullptr;
    size_t length = 0;
    std::unique_ptr<QPDF> pdf;
    std::vector<Picture> pictures;
    // Listing every picture to save it, rather than the ones that can be made smaller.
    bool saving = false;

    Squeeze() = default;
    Squeeze(Squeeze const&) = delete;
    Squeeze& operator=(Squeeze const&) = delete;
    ~Squeeze()
    {
        pdf.reset();
        std::free(data);
    }
};

std::unique_ptr<Squeeze> squeeze;

// 1 or 3 for gray or RGB colour spaces, 0 for any other.
uint32_t
components_of(QPDFObjectHandle space)
{
    if (space.isName()) {
        std::string const name = space.getName();
        return name == "/DeviceRGB" ? 3 : name == "/DeviceGray" ? 1 : 0;
    }
    if (!space.isArray() || space.getArrayNItems() < 2 || !space.getArrayItem(0).isName()) {
        return 0;
    }
    std::string const family = space.getArrayItem(0).getName();
    if (family == "/CalRGB") {
        return 3;
    }
    if (family == "/CalGray") {
        return 1;
    }
    if (family == "/ICCBased") {
        QPDFObjectHandle profile = space.getArrayItem(1);
        if (profile.isStream()) {
            QPDFObjectHandle n = profile.getDict().getKey("/N");
            if (n.isInteger() && (n.getIntValue() == 1 || n.getIntValue() == 3)) {
                return static_cast<uint32_t>(n.getIntValue());
            }
        }
    }
    return 0;
}

// The filter names of a stream, or {"?"} when they are not plain names.
std::vector<std::string>
filters_of(QPDFObjectHandle dict)
{
    QPDFObjectHandle filter = dict.getKey("/Filter");
    std::vector<std::string> names;
    if (filter.isNull()) {
        return names;
    }
    if (filter.isName()) {
        names.push_back(filter.getName());
        return names;
    }
    if (filter.isArray()) {
        for (auto const& item: filter.getArrayAsVector()) {
            names.push_back(item.isName() ? item.getName() : "?");
        }
        return names;
    }
    return {"?"};
}

bool
empty_parameters(QPDFObjectHandle parameters)
{
    if (parameters.isNull()) {
        return true;
    }
    if (parameters.isDictionary()) {
        return parameters.getKeys().empty();
    }
    if (parameters.isArray()) {
        for (auto const& item: parameters.getArrayAsVector()) {
            if (!empty_parameters(item)) {
                return false;
            }
        }
        return true;
    }
    return false;
}

// Fills in kind, size and components when the picture can be made smaller; kind stays 0 if not.
void
describe(QPDFObjectHandle image, Picture& picture)
{
    QPDFObjectHandle dict = image.getDict();
    QPDFObjectHandle width = dict.getKey("/Width");
    QPDFObjectHandle height = dict.getKey("/Height");
    QPDFObjectHandle bits = dict.getKey("/BitsPerComponent");
    QPDFObjectHandle mask = dict.getKey("/ImageMask");
    if (!width.isInteger() || !height.isInteger() || !bits.isInteger() || bits.getIntValue() != 8 ||
        (mask.isBool() && mask.getBoolValue()) || dict.getKey("/Mask").isArray() ||
        !dict.getKey("/Decode").isNull()) {
        return;
    }
    long long const w = width.getIntValue();
    long long const h = height.getIntValue();
    if (w < 1 || h < 1 || w > ALLOO_PDFEDIT_MAX_IMAGE_SIDE || h > ALLOO_PDFEDIT_MAX_IMAGE_SIDE ||
        w * h > static_cast<long long>(ALLOO_PDFEDIT_MAX_IMAGE_PIXELS)) {
        return;
    }
    uint32_t const components = components_of(dict.getKey("/ColorSpace"));
    if (!components) {
        return;
    }
    std::vector<std::string> const filters = filters_of(dict);
    int kind = 0;
    if (filters.size() == 1 && filters[0] == "/DCTDecode") {
        if (empty_parameters(dict.getKey("/DecodeParms"))) {
            kind = ALLOO_PDFEDIT_IMAGE_JPEG;
        }
    } else {
        kind = ALLOO_PDFEDIT_IMAGE_PIXELS;
        for (auto const& name: filters) {
            if (name != "/FlateDecode" && name != "/LZWDecode" && name != "/ASCII85Decode" &&
                name != "/ASCIIHexDecode" && name != "/RunLengthDecode") {
                kind = 0;
            }
        }
    }
    if (!kind) {
        return;
    }
    QPDFObjectHandle size = dict.getKey("/Length");
    long long stored = size.isInteger() ? size.getIntValue() : 0;
    picture.kind = kind;
    picture.width = static_cast<uint32_t>(w);
    picture.height = static_cast<uint32_t>(h);
    picture.components = components;
    picture.stored = stored > 0 ? static_cast<uint64_t>(stored) : 0;
}

bool
plain_filters(std::vector<std::string> const& filters)
{
    for (auto const& name: filters) {
        if (name != "/FlateDecode" && name != "/LZWDecode" && name != "/ASCII85Decode" &&
            name != "/ASCIIHexDecode" && name != "/RunLengthDecode") {
            return false;
        }
    }
    return true;
}

bool
is_cmyk(QPDFObjectHandle space)
{
    if (space.isName()) {
        return space.getName() == "/DeviceCMYK";
    }
    if (!space.isArray() || space.getArrayNItems() < 1 || !space.getArrayItem(0).isName()) {
        return false;
    }
    std::string const family = space.getArrayItem(0).getName();
    if (family == "/CalCMYK") {
        return true;
    }
    if (family == "/ICCBased" && space.getArrayNItems() >= 2) {
        QPDFObjectHandle profile = space.getArrayItem(1);
        return profile.isStream() && profile.getDict().getKey("/N").isInteger() &&
            profile.getDict().getKey("/N").getIntValue() == 4;
    }
    return false;
}

bool
small_bits(long long bits)
{
    return bits == 1 || bits == 2 || bits == 4 || bits == 8;
}

// Reads a /Decode array of `count` pairs: 0 for the usual [0 1 ...], 1 for inverted
// [1 0 ...], -1 for anything else.
int
decode_kind(QPDFObjectHandle decode, uint32_t count)
{
    if (decode.isNull()) {
        return 0;
    }
    if (!decode.isArray() || decode.getArrayNItems() != static_cast<int>(count * 2)) {
        return -1;
    }
    int kind = -2;
    for (uint32_t i = 0; i < count; ++i) {
        QPDFObjectHandle low = decode.getArrayItem(static_cast<int>(i * 2));
        QPDFObjectHandle high = decode.getArrayItem(static_cast<int>(i * 2 + 1));
        if (!low.isNumber() || !high.isNumber()) {
            return -1;
        }
        double const a = low.getNumericValue();
        double const b = high.getNumericValue();
        int const pair = a == 0 && b == 1 ? 0 : a == 1 && b == 0 ? 1 : -1;
        if (pair < 0 || (kind != -2 && pair != kind)) {
            return -1;
        }
        kind = pair;
    }
    return kind < 0 ? 0 : kind;
}

// Notes the picture's soft mask (its transparency) when it is a gray picture that can be read.
void
describe_mask(QPDFObjectHandle mask, Picture& picture)
{
    if (!mask.isStream() || !mask.isIndirect()) {
        return;
    }
    QPDFObjectHandle dict = mask.getDict();
    QPDFObjectHandle width = dict.getKey("/Width");
    QPDFObjectHandle height = dict.getKey("/Height");
    QPDFObjectHandle bits = dict.getKey("/BitsPerComponent");
    QPDFObjectHandle space = dict.getKey("/ColorSpace");
    if (!width.isInteger() || !height.isInteger() || !bits.isInteger() || !small_bits(bits.getIntValue()) ||
        !plain_filters(filters_of(dict)) || !(space.isNull() || components_of(space) == 1)) {
        return;
    }
    long long const w = width.getIntValue();
    long long const h = height.getIntValue();
    int const decode = decode_kind(dict.getKey("/Decode"), 1);
    if (w < 1 || h < 1 || w > ALLOO_PDFEDIT_MAX_IMAGE_SIDE || h > ALLOO_PDFEDIT_MAX_IMAGE_SIDE ||
        w * h > static_cast<long long>(ALLOO_PDFEDIT_MAX_IMAGE_PIXELS) || decode < 0) {
        return;
    }
    picture.mask = mask.getObjGen();
    picture.mask_width = static_cast<uint32_t>(w);
    picture.mask_height = static_cast<uint32_t>(h);
    picture.mask_bits = static_cast<uint32_t>(bits.getIntValue());
    picture.mask_invert = decode == 1;
}

// Fills in how a picture can be saved: as the JPEG it holds, as pixels (with its soft mask if
// any), or the reason it is skipped.
void
describe_for_saving(QPDFObjectHandle image, Picture& picture)
{
    QPDFObjectHandle dict = image.getDict();
    QPDFObjectHandle width = dict.getKey("/Width");
    QPDFObjectHandle height = dict.getKey("/Height");
    QPDFObjectHandle size = dict.getKey("/Length");
    long long const stored = size.isInteger() ? size.getIntValue() : 0;
    picture.stored = stored > 0 ? static_cast<uint64_t>(stored) : 0;
    picture.reason = ALLOO_PDFEDIT_SKIP_OTHER;
    if (!width.isInteger() || !height.isInteger()) {
        return;
    }
    long long const w = width.getIntValue();
    long long const h = height.getIntValue();
    if (w < 1 || h < 1 || w > 0x7fffffff || h > 0x7fffffff) {
        return;
    }
    picture.width = static_cast<uint32_t>(w);
    picture.height = static_cast<uint32_t>(h);
    std::vector<std::string> const filters = filters_of(dict);
    for (auto const& name: filters) {
        if (name == "/JPXDecode") {
            picture.reason = ALLOO_PDFEDIT_SKIP_JPX;
            return;
        }
        if (name == "/JBIG2Decode") {
            picture.reason = ALLOO_PDFEDIT_SKIP_JBIG2;
            return;
        }
    }
    QPDFObjectHandle stencil = dict.getKey("/ImageMask");
    if (stencil.isBool() && stencil.getBoolValue()) {
        return;
    }
    QPDFObjectHandle space = dict.getKey("/ColorSpace");
    if (is_cmyk(space)) {
        picture.reason = ALLOO_PDFEDIT_SKIP_CMYK;
        return;
    }
    if (w > ALLOO_PDFEDIT_MAX_IMAGE_SIDE || h > ALLOO_PDFEDIT_MAX_IMAGE_SIDE ||
        w * h > static_cast<long long>(ALLOO_PDFEDIT_MAX_IMAGE_PIXELS)) {
        picture.reason = ALLOO_PDFEDIT_SKIP_TOO_LARGE;
        return;
    }
    if (!filters.empty() && filters.back() == "/DCTDecode") {
        uint32_t const components = components_of(space);
        if (filters.size() == 1 && empty_parameters(dict.getKey("/DecodeParms")) && components) {
            picture.kind = ALLOO_PDFEDIT_IMAGE_JPEG;
            picture.components = components;
            picture.reason = ALLOO_PDFEDIT_SKIP_NONE;
        }
        return;
    }
    QPDFObjectHandle bits = dict.getKey("/BitsPerComponent");
    if (!plain_filters(filters) || !bits.isInteger() || !small_bits(bits.getIntValue())) {
        return;
    }
    picture.bits = static_cast<uint32_t>(bits.getIntValue());
    if (space.isArray() && space.getArrayNItems() == 4 && space.getArrayItem(0).isName() &&
        (space.getArrayItem(0).getName() == "/Indexed" || space.getArrayItem(0).getName() == "/I")) {
        QPDFObjectHandle base = space.getArrayItem(1);
        QPDFObjectHandle highest = space.getArrayItem(2);
        QPDFObjectHandle table = space.getArrayItem(3);
        uint32_t const components = components_of(base);
        if (is_cmyk(base)) {
            picture.reason = ALLOO_PDFEDIT_SKIP_CMYK;
            return;
        }
        if (!components || !highest.isInteger() || highest.getIntValue() < 0 || highest.getIntValue() > 255 ||
            !dict.getKey("/Decode").isNull()) {
            return;
        }
        std::string colours;
        if (table.isString()) {
            colours = table.getStringValue();
        } else if (table.isStream()) {
            std::shared_ptr<Buffer> data = table.getStreamData(qpdf_dl_specialized);
            colours.assign(reinterpret_cast<char const*>(data->getBuffer()), data->getSize());
        } else {
            return;
        }
        size_t const needed = static_cast<size_t>(highest.getIntValue() + 1) * components;
        if (colours.size() < needed) {
            return;
        }
        colours.resize(needed);
        picture.palette = std::move(colours);
        picture.highest = static_cast<int>(highest.getIntValue());
        picture.components = components;
    } else {
        uint32_t const components = components_of(space);
        int const decode = decode_kind(dict.getKey("/Decode"), components);
        if (!components || (components == 3 && picture.bits != 8) || decode < 0) {
            return;
        }
        picture.components = components;
        picture.invert = decode == 1;
    }
    picture.kind = ALLOO_PDFEDIT_IMAGE_PIXELS;
    picture.reason = ALLOO_PDFEDIT_SKIP_NONE;
    describe_mask(dict.getKey("/SMask"), picture);
}

// Unpacks `height` rows of `width` samples-per-pixel values of `bits` each into 8-bit values,
// looking up indexed colours when `palette` is not empty. False when the data is too short.
bool
unpack(
    std::string& out,
    Buffer& data,
    uint32_t width,
    uint32_t height,
    uint32_t samples,
    uint32_t bits,
    bool invert,
    std::string const& palette,
    int highest,
    uint32_t components)
{
    uint64_t const row = (static_cast<uint64_t>(width) * samples * bits + 7) / 8;
    if (data.getSize() < row * height) {
        return false;
    }
    uint32_t const out_components = palette.empty() ? samples : components;
    out.clear();
    out.resize(static_cast<size_t>(width) * height * out_components);
    unsigned char const* bytes = data.getBuffer();
    uint32_t const top = (1u << bits) - 1;
    size_t at = 0;
    for (uint32_t y = 0; y < height; ++y) {
        unsigned char const* line = bytes + row * y;
        for (uint64_t index = 0; index < static_cast<uint64_t>(width) * samples; ++index) {
            uint32_t value;
            if (bits == 8) {
                value = line[index];
            } else {
                uint64_t const offset = index * bits;
                value = (line[offset >> 3] >> (8 - bits - (offset & 7))) & top;
            }
            if (!palette.empty()) {
                uint32_t const entry = value > static_cast<uint32_t>(highest) ? static_cast<uint32_t>(highest) : value;
                for (uint32_t c = 0; c < components; ++c) {
                    out[at++] = palette[entry * components + c];
                }
                continue;
            }
            uint32_t level = bits == 8 ? value : value * 255 / top;
            out[at++] = static_cast<char>(invert ? 255 - level : level);
        }
    }
    return true;
}

// Lists the pictures on every page (and in drawings placed on pages) that can be made smaller,
// or, when saving pictures, every picture.
bool
find_pictures(Squeeze& work)
{
    bool too_many = false;
    work.pictures.clear();
    std::map<QPDFObjGen, size_t> seen;
    std::set<QPDFObjGen> masks;
    uint32_t number = 0;
    for (QPDFObjectHandle page: work.pdf->getAllPages()) {
        ++number;
        QPDFPageObjectHelper helper(page);
        double width = 612;
        double height = 792;
        QPDFObjectHandle box = helper.getMediaBox();
        if (box.isRectangle()) {
            auto const rectangle = box.getArrayAsRectangle();
            QPDFObjectHandle unit = page.getKey("/UserUnit");
            double const scale = unit.isNumber() && unit.getNumericValue() > 0 ? unit.getNumericValue() : 1;
            width = side((rectangle.urx - rectangle.llx) * scale);
            height = side((rectangle.ury - rectangle.lly) * scale);
        }
        helper.forEachImage(true, [&](QPDFObjectHandle& image, QPDFObjectHandle&, std::string const&) {
            if (!image.isStream() || !image.isIndirect()) {
                return;
            }
            QPDFObjectHandle dict = image.getDict();
            for (char const* key: {"/SMask", "/Mask"}) {
                QPDFObjectHandle mask = dict.getKey(key);
                if (mask.isStream() && mask.isIndirect()) {
                    masks.insert(mask.getObjGen());
                }
            }
            QPDFObjGen const id = image.getObjGen();
            auto const found = seen.find(id);
            if (found != seen.end()) {
                Picture& known = work.pictures[found->second];
                if (width * height > known.page_width * known.page_height) {
                    known.page_width = width;
                    known.page_height = height;
                }
                return;
            }
            if (work.pictures.size() >= ALLOO_PDFEDIT_MAX_PICTURES) {
                too_many = true;
                return;
            }
            Picture picture;
            picture.id = id;
            if (work.saving) {
                describe_for_saving(image, picture);
            } else {
                describe(image, picture);
            }
            picture.page_width = width;
            picture.page_height = height;
            picture.page = number;
            seen.emplace(id, work.pictures.size());
            work.pictures.push_back(std::move(picture));
        });
    }
    // Masks and pictures that cannot be made smaller stay exactly as they are; masks are saved
    // as part of their picture.
    std::vector<Picture> kept;
    for (auto& picture: work.pictures) {
        if ((work.saving || picture.kind) && !masks.contains(picture.id)) {
            kept.push_back(std::move(picture));
        }
    }
    work.pictures = std::move(kept);
    return !too_many;
}

int
read_squeeze(Squeeze& work)
{
    work.pdf.reset();
    work.pictures.clear();
    work.pdf = read_pdf(work.data, work.length);
    if (work.pdf->isEncrypted()) {
        return fail(ALLOO_PDFEDIT_ENCRYPTED, "The PDF is protected with a password.");
    }
    int const pages = page_total(*work.pdf);
    if (pages < 0) {
        return pages;
    }
    if (pages == 0) {
        return fail(ALLOO_PDFEDIT_DAMAGED, "The PDF has no pages.");
    }
    if (!find_pictures(work)) {
        return fail(ALLOO_PDFEDIT_LIMIT, "The PDF has too many pictures.");
    }
    return static_cast<int>(work.pictures.size());
}

Picture const*
picture_at(uint32_t index)
{
    if (!squeeze || !squeeze->pdf || index >= squeeze->pictures.size()) {
        fail(ALLOO_PDFEDIT_ARGUMENT, "No such picture.");
        return nullptr;
    }
    return &squeeze->pictures[index];
}

// Sets the strongest Flate level while writing and puts the default back afterwards.
struct StrongestFlate
{
    StrongestFlate()
    {
        Pl_Flate::setCompressionLevel(9);
    }
    ~StrongestFlate()
    {
        Pl_Flate::setCompressionLevel(-1);
    }
    StrongestFlate(StrongestFlate const&) = delete;
    StrongestFlate& operator=(StrongestFlate const&) = delete;
};
} // namespace

namespace
{
int
open_pictures(uint8_t* data, size_t length, bool saving)
{
    squeeze.reset();
    output.clear();
    output.shrink_to_fit();
    if (!data) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No data.");
    }
    int status = guarded([&]() {
        auto work = std::make_unique<Squeeze>();
        work->data = data;
        work->length = length;
        work->saving = saving;
        data = nullptr;
        int const found = read_squeeze(*work);
        if (found >= 0) {
            squeeze = std::move(work);
        }
        return found;
    });
    std::free(data);
    return status;
}
} // namespace

extern "C" int
alloo_pdfedit_compress_open(uint8_t* data, size_t length)
{
    return open_pictures(data, length, false);
}

extern "C" int
alloo_pdfedit_pictures_open(uint8_t* data, size_t length)
{
    return open_pictures(data, length, true);
}

extern "C" int
alloo_pdfedit_picture_info(uint32_t index, uint32_t* info)
{
    Picture const* picture = picture_at(index);
    if (!picture) {
        return ALLOO_PDFEDIT_ARGUMENT;
    }
    if (!info) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No room for the answer.");
    }
    info[0] = static_cast<uint32_t>(picture->kind);
    info[1] = picture->width;
    info[2] = picture->height;
    info[3] = picture->components;
    info[4] = picture->stored > 0xFFFFFFFFu ? 0xFFFFFFFFu : static_cast<uint32_t>(picture->stored);
    info[5] = picture->reason;
    info[6] = picture->mask_width ? 1 : 0;
    info[7] = picture->mask_width;
    info[8] = picture->mask_height;
    info[9] = picture->page;
    return ALLOO_PDFEDIT_OK;
}

extern "C" int
alloo_pdfedit_image_mask(uint32_t index)
{
    output.clear();
    Picture const* picture = picture_at(index);
    if (!picture) {
        return ALLOO_PDFEDIT_ARGUMENT;
    }
    if (!picture->mask_width) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "The picture has no mask.");
    }
    int status = guarded([&]() {
        QPDFObjectHandle mask = squeeze->pdf->getObject(picture->mask);
        if (!mask.isStream()) {
            return fail(ALLOO_PDFEDIT_FAILED, "The mask is missing.");
        }
        std::shared_ptr<Buffer> bytes = mask.getStreamData(qpdf_dl_specialized);
        if (!unpack(output, *bytes, picture->mask_width, picture->mask_height, 1, picture->mask_bits,
                picture->mask_invert, std::string(), 0, 1)) {
            return fail(ALLOO_PDFEDIT_DAMAGED, "The mask's data is incomplete.");
        }
        return static_cast<int>(output.size());
    });
    return finish(status);
}

extern "C" int
alloo_pdfedit_image_info(uint32_t index, uint32_t* info)
{
    Picture const* picture = picture_at(index);
    if (!picture) {
        return ALLOO_PDFEDIT_ARGUMENT;
    }
    if (!info) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No room for the answer.");
    }
    info[0] = static_cast<uint32_t>(picture->kind);
    info[1] = picture->width;
    info[2] = picture->height;
    info[3] = picture->components;
    info[4] = picture->stored > 0xFFFFFFFFu ? 0xFFFFFFFFu : static_cast<uint32_t>(picture->stored);
    info[5] = static_cast<uint32_t>(picture->page_width + 0.5);
    info[6] = static_cast<uint32_t>(picture->page_height + 0.5);
    return ALLOO_PDFEDIT_OK;
}

extern "C" int
alloo_pdfedit_image_read(uint32_t index)
{
    output.clear();
    Picture const* picture = picture_at(index);
    if (!picture) {
        return ALLOO_PDFEDIT_ARGUMENT;
    }
    int status = guarded([&]() {
        QPDFObjectHandle image = squeeze->pdf->getObject(picture->id);
        if (!image.isStream()) {
            return fail(ALLOO_PDFEDIT_FAILED, "The picture is missing.");
        }
        if (!picture->kind) {
            return fail(ALLOO_PDFEDIT_ARGUMENT, "This picture cannot be read.");
        }
        std::shared_ptr<Buffer> bytes = picture->kind == ALLOO_PDFEDIT_IMAGE_JPEG
            ? image.getRawStreamData()
            : image.getStreamData(qpdf_dl_specialized);
        if (squeeze->saving && picture->kind == ALLOO_PDFEDIT_IMAGE_PIXELS) {
            if (!unpack(output, *bytes, picture->width, picture->height,
                    picture->palette.empty() ? picture->components : 1, picture->bits, picture->invert,
                    picture->palette, picture->highest, picture->components)) {
                return fail(ALLOO_PDFEDIT_DAMAGED, "The picture's data is incomplete.");
            }
            return static_cast<int>(output.size());
        }
        size_t size = bytes->getSize();
        if (picture->kind == ALLOO_PDFEDIT_IMAGE_PIXELS) {
            size_t const expected =
                static_cast<size_t>(picture->width) * picture->height * picture->components;
            if (size < expected) {
                return fail(ALLOO_PDFEDIT_DAMAGED, "The picture's data is incomplete.");
            }
            size = expected;
        }
        if (size > 0x7fffffff) {
            return fail(ALLOO_PDFEDIT_LIMIT, "The picture is too large.");
        }
        output.assign(reinterpret_cast<char const*>(bytes->getBuffer()), size);
        return static_cast<int>(size);
    });
    return finish(status);
}

extern "C" int
alloo_pdfedit_image_replace(
    uint32_t index, uint8_t const* jpeg, size_t length, uint32_t width, uint32_t height)
{
    Picture const* picture = picture_at(index);
    if (!picture) {
        return ALLOO_PDFEDIT_ARGUMENT;
    }
    if ((!jpeg && length) || width < 1 || height < 1 || width > ALLOO_PDFEDIT_MAX_IMAGE_SIDE ||
        height > ALLOO_PDFEDIT_MAX_IMAGE_SIDE) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "The new picture does not fit.");
    }
    if (squeeze->saving) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "Pictures are only being read.");
    }
    return guarded([&]() {
        QPDFObjectHandle image = squeeze->pdf->getObject(picture->id);
        if (!image.isStream()) {
            return fail(ALLOO_PDFEDIT_FAILED, "The picture is missing.");
        }
        image.replaceStreamData(
            length ? std::string(reinterpret_cast<char const*>(jpeg), length) : std::string(),
            QPDFObjectHandle::newName("/DCTDecode"),
            QPDFObjectHandle::newNull());
        QPDFObjectHandle dict = image.getDict();
        dict.replaceKey("/Width", QPDFObjectHandle::newInteger(width));
        dict.replaceKey("/Height", QPDFObjectHandle::newInteger(height));
        dict.replaceKey("/BitsPerComponent", QPDFObjectHandle::newInteger(8));
        dict.removeKey("/DecodeParms");
        if (picture->components != 3) {
            dict.replaceKey("/ColorSpace", QPDFObjectHandle::newName("/DeviceRGB"));
        }
        return static_cast<int>(ALLOO_PDFEDIT_OK);
    });
}

extern "C" int
alloo_pdfedit_compress_reset(void)
{
    if (!squeeze) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No document is open.");
    }
    int status = guarded([&]() { return read_squeeze(*squeeze); });
    if (status < 0) {
        squeeze.reset();
    }
    return status;
}

extern "C" int
alloo_pdfedit_compress_write(void)
{
    output.clear();
    if (!squeeze || !squeeze->pdf) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No document is open.");
    }
    int status = guarded([&]() {
        int const pages = page_total(*squeeze->pdf);
        if (pages < 0) {
            return pages;
        }
        StrongestFlate strongest;
        QPDFWriter writer(*squeeze->pdf);
        writer.setObjectStreamMode(qpdf_o_generate);
        writer.setCompressStreams(true);
        writer.setDecodeLevel(qpdf_dl_generalized);
        writer.setRecompressFlate(true);
        writer.setDeterministicID(true);
        write_to_output(writer);
        return pages;
    });
    return finish(status);
}

extern "C" void
alloo_pdfedit_compress_close(void)
{
    squeeze.reset();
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

namespace
{
// The font of the invisible text layer (see alloo_pdfedit.h): Tesseract's glyphless font as a
// Type0 font with 2-byte codes, all mapped to its one empty glyph, and a ToUnicode map that
// gives each code back as the same UTF-16 code unit.
QPDFObjectHandle
text_layer_font(QPDF& pdf)
{
    std::string cid_to_gid(2 * 65536, '\0');
    for (size_t i = 1; i < cid_to_gid.size(); i += 2) {
        cid_to_gid[i] = 1;
    }
    // A range may only step the last byte (ISO 32000-1, 9.10.3), and a block holds at most 100
    // ranges, so there is one range for each first byte.
    std::string cmap =
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n"
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n"
        "/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n"
        "1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n";
    for (int first = 0; first < 256; first += 100) {
        int const end = first + 100 < 256 ? first + 100 : 256;
        cmap += std::to_string(end - first) + " beginbfrange\n";
        for (int high = first; high < end; ++high) {
            char range[32];
            std::snprintf(range, sizeof range, "<%02X00> <%02XFF> <%02X00>\n", high, high, high);
            cmap += range;
        }
        cmap += "endbfrange\n";
    }
    cmap += "endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n";

    std::string font_file(reinterpret_cast<char const*>(glyphless_font), sizeof glyphless_font);
    QPDFObjectHandle file = pdf.newStream(font_file);
    file.getDict().replaceKey("/Length1", QPDFObjectHandle::newInteger(static_cast<long long>(sizeof glyphless_font)));
    QPDFObjectHandle descriptor = pdf.makeIndirectObject(QPDFObjectHandle::parse(
        "<< /Type /FontDescriptor /FontName /GlyphLessFont /Flags 5 /FontBBox [0 0 500 1000] "
        "/ItalicAngle 0 /Ascent 1000 /Descent -1 /CapHeight 1000 /StemV 80 >>"));
    descriptor.replaceKey("/FontFile2", file);
    QPDFObjectHandle cid_font = pdf.makeIndirectObject(QPDFObjectHandle::parse(
        "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /GlyphLessFont "
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 >>"));
    cid_font.replaceKey("/FontDescriptor", descriptor);
    cid_font.replaceKey("/CIDToGIDMap", pdf.newStream(cid_to_gid));
    QPDFObjectHandle font = pdf.makeIndirectObject(QPDFObjectHandle::parse(
        "<< /Type /Font /Subtype /Type0 /BaseFont /GlyphLessFont /Encoding /Identity-H >>"));
    font.replaceKey("/DescendantFonts", QPDFObjectHandle::newArray(std::vector<QPDFObjectHandle>{cid_font}));
    font.replaceKey("/ToUnicode", pdf.newStream(cmap));
    return font;
}

uint32_t
read_u32(uint8_t const* at)
{
    return static_cast<uint32_t>(at[0]) | static_cast<uint32_t>(at[1]) << 8 |
        static_cast<uint32_t>(at[2]) << 16 | static_cast<uint32_t>(at[3]) << 24;
}

std::string
number(double value)
{
    char text[48];
    std::snprintf(text, sizeof text, "%.6g", value);
    return text;
}
} // namespace

extern "C" int
alloo_pdfedit_text_layer(
    uint8_t const* data,
    size_t length,
    char const* password,
    size_t password_length,
    uint8_t const* layer,
    size_t layer_length)
{
    // `data` may be the last output: keep it alive until this call is done.
    std::string const previous = std::exchange(output, std::string());
    if (!data || (!password && password_length) || (!layer && layer_length)) {
        return fail(ALLOO_PDFEDIT_ARGUMENT, "No data.");
    }
    if (password_length > ALLOO_PDFEDIT_MAX_PASSWORD) {
        return fail(ALLOO_PDFEDIT_WRONG_PASSWORD, "The password does not open this PDF.");
    }
    if (layer_length > ALLOO_PDFEDIT_MAX_LAYER) {
        return fail(ALLOO_PDFEDIT_LIMIT, "The text layer is too large.");
    }
    std::string key;
    int status = guarded([&]() {
        key.assign(password ? password : "", password_length);
        // A locked copy keeps its lock, which needs fresh random salts and starting blocks.
        use_system_random();
        auto pdf = std::make_unique<QPDF>();
        pdf->setSuppressWarnings(true);
        try {
            pdf->processMemoryFile(
                "input.pdf", reinterpret_cast<char const*>(data), length, key.c_str());
        } catch (QPDFExc const& error) {
            if (error.getErrorCode() == qpdf_e_password) {
                return key.empty()
                    ? fail(ALLOO_PDFEDIT_ENCRYPTED, "The PDF is protected with a password.")
                    : fail(ALLOO_PDFEDIT_WRONG_PASSWORD, "The password does not open this PDF.");
            }
            throw;
        }
        int const pages = page_total(*pdf);
        if (pages < 0) {
            return pages;
        }
        pdf->pushInheritedAttributesToPage();
        std::vector<QPDFObjectHandle> const all = pdf->getAllPages();
        std::vector<bool> done(all.size(), false);
        QPDFObjectHandle font;
        size_t at = 0;
        while (at < layer_length) {
            if (layer_length - at < 16) {
                return fail(ALLOO_PDFEDIT_ARGUMENT, "The text layer is cut short.");
            }
            uint32_t const page = read_u32(layer + at);
            uint32_t const width = read_u32(layer + at + 4);
            uint32_t const height = read_u32(layer + at + 8);
            uint32_t const size = read_u32(layer + at + 12);
            at += 16;
            if (size > layer_length - at) {
                return fail(ALLOO_PDFEDIT_ARGUMENT, "The text layer is cut short.");
            }
            if (page >= all.size() || done[page] || width == 0 || height == 0 || width > 1000000 ||
                height > 1000000) {
                return fail(ALLOO_PDFEDIT_ARGUMENT, "A page in the text layer is out of range.");
            }
            done[page] = true;
            std::string const content(reinterpret_cast<char const*>(layer + at), size);
            at += size;

            QPDFObjectHandle handle = all[page];
            QPDFPageObjectHelper helper(handle);
            double llx = 0, lly = 0, urx = 612, ury = 792;
            QPDFObjectHandle box = helper.getCropBox();
            if (box.isRectangle()) {
                auto const rectangle = box.getArrayAsRectangle();
                llx = std::min(rectangle.llx, rectangle.urx);
                urx = std::max(rectangle.llx, rectangle.urx);
                lly = std::min(rectangle.lly, rectangle.ury);
                ury = std::max(rectangle.lly, rectangle.ury);
            }
            int turn = 0;
            QPDFObjectHandle rotate = handle.getKey("/Rotate");
            if (rotate.isInteger()) {
                turn = static_cast<int>(((rotate.getIntValue() % 360) + 360) % 360);
            }
            double const box_width = urx - llx, box_height = ury - lly;
            if (box_width <= 0 || box_height <= 0) {
                continue;
            }
            bool const sideways = turn == 90 || turn == 270;
            double const sx = (sideways ? box_height : box_width) / width;
            double const sy = (sideways ? box_width : box_height) / height;
            // From the shown page (origin bottom left) to the page's own space.
            double a = 1, b = 0, c = 0, d = 1, e = llx, f = lly;
            if (turn == 90) {
                a = 0, b = 1, c = -1, d = 0, e = urx, f = lly;
            } else if (turn == 180) {
                a = -1, b = 0, c = 0, d = -1, e = urx, f = ury;
            } else if (turn == 270) {
                a = 0, b = -1, c = 1, d = 0, e = llx, f = ury;
            }
            std::string const matrix = number(a * sx) + " " + number(b * sx) + " " +
                number(c * sy) + " " + number(d * sy) + " " + number(e) + " " + number(f) + " cm\n";

            if (!font.isInitialized()) {
                font = text_layer_font(*pdf);
            }
            QPDFObjectHandle resources = handle.getKey("/Resources");
            if (!resources.isDictionary()) {
                resources = QPDFObjectHandle::newDictionary();
                handle.replaceKey("/Resources", resources);
            }
            QPDFObjectHandle fonts = resources.getKey("/Font");
            if (!fonts.isDictionary()) {
                fonts = QPDFObjectHandle::newDictionary();
                resources.replaceKey("/Font", fonts);
            }
            fonts.replaceKey("/AllooText", font);
            helper.addPageContents(pdf->newStream(std::string("q\n")), true);
            helper.addPageContents(pdf->newStream("Q\nq\n" + matrix + content + "\nQ\n"), false);
        }
        QPDFWriter writer(*pdf);
        // An encrypted copy gets a random ID, as its lock needs.
        if (!pdf->isEncrypted()) {
            writer.setDeterministicID(true);
        }
        write_to_output(writer);
        return pages;
    });
    status = scrub(status, key);
    wipe(key);
    return finish(status);
}
