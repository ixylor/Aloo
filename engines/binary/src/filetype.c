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
#define RIFF(ext, mime, label, sig) \
    { ext, mime, label, "RIFF", 4, 8, sig, sizeof(sig) - 1 }
#define BRAND(ext, mime, label, brand) \
    { ext, mime, label, "", 0, 4, "ftyp" brand, sizeof("ftyp" brand) - 1 }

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
};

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

int alloo_detect(const uint8_t *data, size_t length) {
    for (size_t i = 0; i < sizeof(formats) / sizeof(formats[0]); ++i) {
        const struct format *format = &formats[i];
        if (matches(data, length, 0, format->prefix, format->prefix_length) &&
            matches(data, length, format->offset, format->signature, format->signature_length)) {
            return (int)i;
        }
    }
    return -1;
}

static const struct format *format_at(int id) {
    return id >= 0 && (size_t)id < sizeof(formats) / sizeof(formats[0]) ? &formats[id] : NULL;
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
