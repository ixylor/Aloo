#include "alloo_binary.h"

struct format {
    const char *ext;
    const char *mime;
    const char *label;
    const char *prefix;
    size_t prefix_length;
    size_t offset;
    const char *signature;
    size_t signature_length;
};

#define MAGIC(ext, mime, label, sig) \
    { ext, mime, label, "", 0, 0, sig, sizeof(sig) - 1 }
#define AT(ext, mime, label, offset, sig) \
    { ext, mime, label, "", 0, offset, sig, sizeof(sig) - 1 }
#define RIFF(ext, mime, label, sig) \
    { ext, mime, label, "RIFF", 4, 8, sig, sizeof(sig) - 1 }
#define OGG(ext, mime, label, sig) \
    { ext, mime, label, "OggS", 4, 28, sig, sizeof(sig) - 1 }
#define BRAND(ext, mime, label, brand) \
    { ext, mime, label, "", 0, 4, "ftyp" brand, sizeof("ftyp" brand) - 1 }
/* Found only by looking inside a container (ZIP entries, Matroska DocType, ftyp brands). */
#define INNER(ext, mime, label) \
    { ext, mime, label, "", 0, 0, NULL, 0 }

static const struct format formats[] = {
    MAGIC("png", "image/png", "PNG image", "\x89PNG\r\n\x1a\n"),
    MAGIC("jpg", "image/jpeg", "JPEG image", "\xff\xd8\xff"),
    MAGIC("gif", "image/gif", "GIF image", "GIF87a"),
    MAGIC("gif", "image/gif", "GIF image", "GIF89a"),
    RIFF("webp", "image/webp", "WebP image", "WEBP"),
    MAGIC("bmp", "image/bmp", "Bitmap image", "BM"),
    MAGIC("ico", "image/x-icon", "Icon", "\0\0\1\0"),
    MAGIC("tif", "image/tiff", "TIFF image", "II\x2a\0"),
    MAGIC("tif", "image/tiff", "TIFF image", "MM\0\x2a"),
    BRAND("avif", "image/avif", "AVIF image", "avif"),
    BRAND("avif", "image/avif", "AVIF image", "avis"),
    MAGIC("pdf", "application/pdf", "PDF document", "%PDF-"),
    MAGIC("zip", "application/zip", "ZIP archive", "PK\3\4"),
    MAGIC("zip", "application/zip", "ZIP archive", "PK\5\6"),
    MAGIC("gz", "application/gzip", "GZIP archive", "\x1f\x8b\x08"),
    MAGIC("7z", "application/x-7z-compressed", "7-Zip archive", "7z\xbc\xaf\x27\x1c"),
    MAGIC("rar", "application/vnd.rar", "RAR archive", "Rar!\x1a\x07"),
    BRAND("mp4", "video/mp4", "MP4 video", "isom"),
    BRAND("mp4", "video/mp4", "MP4 video", "iso2"),
    BRAND("mp4", "video/mp4", "MP4 video", "mp41"),
    BRAND("mp4", "video/mp4", "MP4 video", "mp42"),
    BRAND("mov", "video/quicktime", "QuickTime video", "qt  "),
    RIFF("avi", "video/x-msvideo", "AVI video", "AVI "),
    RIFF("wav", "audio/wav", "WAV audio", "WAVE"),
    MAGIC("mp3", "audio/mpeg", "MP3 audio", "ID3"),
    MAGIC("exe", "application/vnd.microsoft.portable-executable", "Windows program", "MZ"),
    MAGIC("sqlite", "application/vnd.sqlite3", "SQLite database", "SQLite format 3\0"),

    /* Everyday files found inside a container: see refine(). */
    INNER("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Word document"),
    INNER("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Excel spreadsheet"),
    INNER("pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", "PowerPoint presentation"),
    INNER("odt", "application/vnd.oasis.opendocument.text", "OpenDocument text"),
    INNER("ods", "application/vnd.oasis.opendocument.spreadsheet", "OpenDocument spreadsheet"),
    INNER("odp", "application/vnd.oasis.opendocument.presentation", "OpenDocument presentation"),
    INNER("epub", "application/epub+zip", "EPUB e-book"),
    INNER("webm", "video/webm", "WebM video"),
    INNER("flac", "audio/flac", "FLAC audio"),
    INNER("doc", "application/msword", "Word document (older format)"),
    INNER("xls", "application/vnd.ms-excel", "Excel spreadsheet (older format)"),
    INNER("ppt", "application/vnd.ms-powerpoint", "PowerPoint presentation (older format)"),

    BRAND("heic", "image/heic", "HEIC photo", "heic"),
    BRAND("heic", "image/heic", "HEIC photo", "heix"),
    BRAND("heic", "image/heic", "HEIC photo", "heim"),
    BRAND("heic", "image/heic", "HEIC photo", "heis"),
    BRAND("heic", "image/heic-sequence", "HEIC photo", "hevc"),
    BRAND("heic", "image/heic-sequence", "HEIC photo", "hevx"),
    BRAND("heif", "image/heif", "HEIF image", "mif1"),
    BRAND("heif", "image/heif-sequence", "HEIF image", "msf1"),
    BRAND("m4a", "audio/mp4", "M4A audio", "M4A "),
    BRAND("m4b", "audio/mp4", "M4B audiobook", "M4B "),
    BRAND("m4v", "video/x-m4v", "M4V video", "M4V "),
    BRAND("mp4", "video/mp4", "MP4 video", "iso4"),
    BRAND("mp4", "video/mp4", "MP4 video", "iso5"),
    BRAND("mp4", "video/mp4", "MP4 video", "iso6"),
    BRAND("mp4", "video/mp4", "MP4 video", "avc1"),
    BRAND("mp4", "video/mp4", "MP4 video", "dash"),
    BRAND("mp4", "video/mp4", "MP4 video", "MSNV"),
    BRAND("3gp", "video/3gpp", "3GP video", "3gp4"),
    BRAND("3gp", "video/3gpp", "3GP video", "3gp5"),
    BRAND("3gp", "video/3gpp", "3GP video", "3gp6"),
    BRAND("3g2", "video/3gpp2", "3G2 video", "3g2a"),
    AT("jxl", "image/jxl", "JPEG XL image", 0, "\0\0\0\x0cJXL \r\n\x87\n"),
    MAGIC("jxl", "image/jxl", "JPEG XL image", "\xff\x0a"),
    MAGIC("psd", "image/vnd.adobe.photoshop", "Photoshop image", "8BPS"),
    MAGIC("mkv", "video/x-matroska", "Matroska video", "\x1a\x45\xdf\xa3"),
    OGG("opus", "audio/ogg", "Opus audio", "OpusHead"),
    OGG("ogv", "video/ogg", "OGG video", "\x80theora"),
    MAGIC("ogg", "audio/ogg", "OGG audio", "OggS"),
    MAGIC("flac", "audio/flac", "FLAC audio", "fLaC"),
    MAGIC("mid", "audio/midi", "MIDI music", "MThd"),
    MAGIC("aac", "audio/aac", "AAC audio", "\xff\xf1"),
    MAGIC("aac", "audio/aac", "AAC audio", "\xff\xf9"),
    MAGIC("mp3", "audio/mpeg", "MP3 audio", "\xff\xfb"),
    MAGIC("mp3", "audio/mpeg", "MP3 audio", "\xff\xf3"),
    MAGIC("mp3", "audio/mpeg", "MP3 audio", "\xff\xf2"),
    MAGIC("rtf", "application/rtf", "Rich text document", "{\\rtf"),
    MAGIC("cfb", "application/x-cfb", "Older Microsoft Office file", "\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"),
    MAGIC("xml", "application/xml", "XML document", "<?xml"),
    MAGIC("txt", "text/plain", "Text file (UTF-8)", "\xef\xbb\xbf"),
    MAGIC("txt", "text/plain", "Text file (UTF-16)", "\xff\xfe"),
    MAGIC("txt", "text/plain", "Text file (UTF-16)", "\xfe\xff"),
    MAGIC("bz2", "application/x-bzip2", "BZIP2 archive", "BZh"),
    MAGIC("xz", "application/x-xz", "XZ archive", "\xfd" "7zXZ\0"),
    AT("tar", "application/x-tar", "TAR archive", 257, "ustar"),
    AT("iso", "application/x-iso9660-image", "Disc image", 32769, "CD001"),
    MAGIC("woff", "font/woff", "Web font", "wOFF"),
    MAGIC("woff2", "font/woff2", "Web font", "wOF2"),
    MAGIC("wasm", "application/wasm", "WebAssembly module", "\0asm"),
    MAGIC("elf", "application/x-elf", "Linux program", "\x7f" "ELF"),
    MAGIC("macho", "application/x-mach-binary", "Mac program", "\xcf\xfa\xed\xfe"),
};

#define FORMAT_COUNT (sizeof(formats) / sizeof(formats[0]))

static int matches(const uint8_t *data, size_t length, size_t offset,
                   const char *signature, size_t count) {
    if (offset > length || count > length - offset) {
        return 0;
    }
    for (size_t i = 0; i < count; ++i) {
        if (data[offset + i] != (uint8_t)signature[i]) {
            return 0;
        }
    }
    return 1;
}

static int same_text(const char *a, const char *b) {
    while (*a != '\0' && *a == *b) {
        ++a;
        ++b;
    }
    return *a == *b;
}

/* The first entry with this extension. */
static int find(const char *ext) {
    for (size_t i = 0; i < FORMAT_COUNT; ++i) {
        if (same_text(formats[i].ext, ext)) {
            return (int)i;
        }
    }
    return -1;
}

static uint32_t read_le16(const uint8_t *p) {
    return (uint32_t)p[0] | (uint32_t)p[1] << 8;
}

static uint32_t read_be32(const uint8_t *p) {
    return (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | (uint32_t)p[3];
}

static int is_ftyp_brand(const struct format *format) {
    return format->prefix_length == 0 && format->offset == 4 && format->signature_length == 8 &&
           matches((const uint8_t *)format->signature, 4, 0, "ftyp", 4);
}

/* Index of the ftyp brand at data[offset..offset+4], or -1. The caller checks the bounds. */
static int brand_at(const uint8_t *data, size_t offset) {
    for (size_t i = 0; i < FORMAT_COUNT; ++i) {
        if (is_ftyp_brand(&formats[i]) &&
            matches(data + offset, 4, 0, formats[i].signature + 4, 4)) {
            return (int)i;
        }
    }
    return -1;
}

static int is_generic_brand(int id) {
    return id >= 0 && (same_text(formats[id].ext, "heif") || same_text(formats[id].ext, "mp4"));
}

/* ISO media (MP4, MOV, HEIC, AVIF, M4A): the major brand, unless it is a generic one and a
 * compatible brand says more (an AVIF or HEIC photo often starts with "mif1"). */
static int detect_ftyp(const uint8_t *data, size_t length) {
    if (!matches(data, length, 4, "ftyp", 4) || length < 12) {
        return -1;
    }
    int major = brand_at(data, 8);
    if (major >= 0 && !is_generic_brand(major)) {
        return major;
    }
    size_t end = read_be32(data);
    if (end > length) {
        end = length;
    }
    int heif = major >= 0 && same_text(formats[major].ext, "heif");
    int fallback = major;
    for (size_t offset = 16; end >= 4 && offset <= end - 4; offset += 4) {
        int id = brand_at(data, offset);
        if (id < 0) {
            continue;
        }
        if (heif) {
            /* A HEIF photo is only refined to another image brand. */
            if (same_text(formats[id].ext, "avif") || same_text(formats[id].ext, "heic")) {
                return id;
            }
            continue;
        }
        if (major >= 0) {
            break; /* An MP4 that also lists other brands is still an MP4. */
        }
        if (!is_generic_brand(id)) {
            return id;
        }
        if (fallback < 0) {
            fallback = id;
        }
    }
    return fallback;
}

static int starts_with(const uint8_t *data, size_t length, const char *text) {
    size_t count = 0;
    while (text[count] != '\0') {
        ++count;
    }
    return matches(data, length, 0, text, count);
}

/* Office Open XML, OpenDocument and EPUB files are ZIP archives. Look at the names of the
 * entries whose local headers are in the bytes given. */
static int refine_zip(const uint8_t *data, size_t length, int zip) {
    for (size_t at = 0; length >= 30 && at <= length - 30; ++at) {
        if (!matches(data, length, at, "PK\3\4", 4)) {
            continue;
        }
        size_t name_length = read_le16(data + at + 26);
        size_t name = at + 30;
        if (name_length > length - name) {
            continue;
        }
        const uint8_t *entry = data + name;
        if (starts_with(entry, name_length, "word/")) return find("docx");
        if (starts_with(entry, name_length, "xl/")) return find("xlsx");
        if (starts_with(entry, name_length, "ppt/")) return find("pptx");
        if (name_length == 8 && starts_with(entry, name_length, "mimetype") &&
            read_le16(data + at + 8) == 0) {
            size_t extra = read_le16(data + at + 28);
            size_t content = name + name_length;
            if (extra > length - content) {
                continue;
            }
            content += extra;
            const uint8_t *type = data + content;
            size_t left = length - content;
            if (starts_with(type, left, "application/epub+zip")) return find("epub");
            if (starts_with(type, left, "application/vnd.oasis.opendocument.text")) return find("odt");
            if (starts_with(type, left, "application/vnd.oasis.opendocument.spreadsheet")) return find("ods");
            if (starts_with(type, left, "application/vnd.oasis.opendocument.presentation")) return find("odp");
        }
    }
    return zip;
}

/* Matroska and WebM share the EBML header; its DocType element (0x4282) names which. */
static int refine_ebml(const uint8_t *data, size_t length, int mkv) {
    size_t limit = length < 64 ? length : 64;
    for (size_t at = 4; limit >= 3 && at <= limit - 3; ++at) {
        if (data[at] != 0x42 || data[at + 1] != 0x82 || (data[at + 2] & 0x80) == 0) {
            continue;
        }
        size_t size = data[at + 2] & 0x7f;
        size_t value = at + 3;
        if (size == 4 && matches(data, length, value, "webm", 4)) {
            return find("webm");
        }
        return mkv;
    }
    return mkv;
}

/* An ID3 tag can sit in front of a FLAC stream as well as an MP3 one. */
static int refine_id3(const uint8_t *data, size_t length, int mp3) {
    if (length < 10 || ((data[6] | data[7] | data[8] | data[9]) & 0x80) != 0) {
        return mp3;
    }
    size_t size = (size_t)data[6] << 21 | (size_t)data[7] << 14 | (size_t)data[8] << 7 | data[9];
    size_t after = 10 + size;
    if ((data[5] & 0x10) != 0) {
        after += 10; /* footer */
    }
    return matches(data, length, after, "fLaC", 4) ? find("flac") : mp3;
}

/* Which older Office program made a Compound File: look for its main stream's name,
 * stored as UTF-16 in the directory. */
static int refine_cfb(const uint8_t *data, size_t length, int cfb) {
    static const char *const streams[] = {"WordDocument", "Workbook", "PowerPoint Document"};
    static const char *const exts[] = {"doc", "xls", "ppt"};
    for (size_t s = 0; s < 3; ++s) {
        const char *name = streams[s];
        size_t count = 0;
        while (name[count] != '\0') {
            ++count;
        }
        size_t bytes = count * 2;
        for (size_t at = 0; bytes <= length && at <= length - bytes; at += 2) {
            size_t i = 0;
            while (i < count && data[at + i * 2] == (uint8_t)name[i] && data[at + i * 2 + 1] == 0) {
                ++i;
            }
            if (i == count) {
                return find(exts[s]);
            }
        }
    }
    return cfb;
}

static int refine(const uint8_t *data, size_t length, int id) {
    const char *ext = formats[id].ext;
    if (same_text(ext, "zip") && formats[id].signature[2] == 3) return refine_zip(data, length, id);
    if (same_text(ext, "mkv")) return refine_ebml(data, length, id);
    if (same_text(ext, "mp3") && formats[id].signature[0] == 'I') return refine_id3(data, length, id);
    if (same_text(ext, "cfb")) return refine_cfb(data, length, id);
    return id;
}

int alloo_detect(const uint8_t *data, size_t length) {
    if (data == NULL || length == 0) {
        return -1;
    }
    int ftyp = detect_ftyp(data, length);
    if (ftyp >= 0) {
        return ftyp;
    }
    for (size_t i = 0; i < FORMAT_COUNT; ++i) {
        const struct format *format = &formats[i];
        if (format->signature == NULL || is_ftyp_brand(format)) {
            continue;
        }
        if (matches(data, length, 0, format->prefix, format->prefix_length) &&
            matches(data, length, format->offset, format->signature, format->signature_length)) {
            return refine(data, length, (int)i);
        }
    }
    return -1;
}

static const struct format *format_at(int id) {
    return id >= 0 && (size_t)id < FORMAT_COUNT ? &formats[id] : NULL;
}

const char *alloo_detect_ext(int id) {
    const struct format *format = format_at(id);
    return format == NULL ? NULL : format->ext;
}

const char *alloo_detect_mime(int id) {
    const struct format *format = format_at(id);
    return format == NULL ? NULL : format->mime;
}

const char *alloo_detect_label(int id) {
    const struct format *format = format_at(id);
    return format == NULL ? NULL : format->label;
}
