// Page editing (merge, select, rotate), passwords, repair and document details on top of qpdf.
// Every entry point catches all exceptions and turns them into a status code and a message.
#include "alloo_pdfedit.h"

#include <qpdf/Pipeline.hh>
#include <qpdf/QPDF.hh>
#include <qpdf/QPDFExc.hh>
#include <qpdf/QPDFObjGen.hh>
#include <qpdf/QPDFObjectHandle.hh>
#include <qpdf/QPDFPageObjectHelper.hh>
#include <qpdf/QPDFWriter.hh>
#include <qpdf/QUtil.hh>
#include <qpdf/RandomDataProvider.hh>

#include <cstdlib>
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
