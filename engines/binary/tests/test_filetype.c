/* Native tests for file type detection: everyday formats, containers, and truncated or
 * lying input. Every prefix of every sample is fed in so a read past the end shows up under
 * the undefined behaviour sanitizer, and in a heap copy of exactly that length. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "../src/alloo_binary.h"

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

static uint8_t buffer[70000];

static const char *ext_of(const uint8_t *data, size_t length) {
    /* Copy into an exact-size heap block so any over-read is outside the allocation. */
    uint8_t *copy = malloc(length ? length : 1);
    if (copy == NULL) return "(no memory)";
    if (length) memcpy(copy, data, length);
    int id = alloo_detect(copy, length);
    free(copy);
    return id < 0 ? "" : alloo_detect_ext(id);
}

static void put(size_t at, const void *bytes, size_t count) {
    memcpy(buffer + at, bytes, count);
}

static void le16(size_t at, uint16_t value) {
    buffer[at] = (uint8_t)value;
    buffer[at + 1] = (uint8_t)(value >> 8);
}

/* A ZIP local header with this entry name and stored content, at offset `at`. */
static size_t zip_entry(size_t at, const char *name, const char *content, uint16_t flags) {
    size_t name_length = strlen(name), content_length = strlen(content);
    put(at, "PK\3\4", 4);
    le16(at + 4, 20);
    le16(at + 6, flags);
    le16(at + 8, 0);
    buffer[at + 18] = (uint8_t)content_length;
    buffer[at + 22] = (uint8_t)content_length;
    le16(at + 26, (uint16_t)name_length);
    le16(at + 28, 0);
    put(at + 30, name, name_length);
    put(at + 30 + name_length, content, content_length);
    return at + 30 + name_length + content_length;
}

/* Every prefix must be safe; the full sample must give `want`. */
static void expect_all_prefixes(size_t length, const char *want, int line) {
    for (size_t n = 0; n < length; ++n) (void)ext_of(buffer, n);
    const char *got = ext_of(buffer, length);
    if (strcmp(got, want) != 0) {
        fprintf(stderr, "FAIL line %d: wanted \"%s\", got \"%s\"\n", line, want, got);
        failures++;
    }
}
#define EXPECT(length, want) expect_all_prefixes(length, want, __LINE__)

static void clear(void) { memset(buffer, 0, sizeof buffer); }

int main(void) {
    size_t end;

    /* Office Open XML: found by the entry names after [Content_Types].xml. */
    clear();
    end = zip_entry(0, "[Content_Types].xml", "<Types/>", 0);
    end = zip_entry(end, "_rels/.rels", "<x/>", 0);
    end = zip_entry(end, "word/document.xml", "<w/>", 0);
    EXPECT(end, "docx");
    clear();
    end = zip_entry(0, "[Content_Types].xml", "<Types/>", 8); /* sizes in a data descriptor */
    end = zip_entry(end, "xl/workbook.xml", "<w/>", 8);
    EXPECT(end, "xlsx");
    clear();
    end = zip_entry(0, "ppt/presentation.xml", "<p/>", 0);
    EXPECT(end, "pptx");

    /* OpenDocument and EPUB: a stored "mimetype" entry first. */
    clear();
    end = zip_entry(0, "mimetype", "application/vnd.oasis.opendocument.text", 0);
    EXPECT(end, "odt");
    clear();
    end = zip_entry(0, "mimetype", "application/vnd.oasis.opendocument.spreadsheet", 0);
    EXPECT(end, "ods");
    clear();
    end = zip_entry(0, "mimetype", "application/epub+zip", 0);
    EXPECT(end, "epub");

    /* A plain ZIP stays a ZIP, and a name length that runs past the end is ignored. */
    clear();
    end = zip_entry(0, "photos/a.jpg", "xyz", 0);
    EXPECT(end, "zip");
    clear();
    zip_entry(0, "word/document.xml", "", 0);
    le16(26, 0xffff);
    EXPECT(40, "zip");
    /* A mimetype entry with a lying extra length. */
    clear();
    end = zip_entry(0, "mimetype", "application/epub+zip", 0);
    le16(28, 0xfff0);
    EXPECT(end, "zip");

    /* ISO media brands. */
    static const uint8_t heic[] = {0, 0, 0, 0x18, 'f', 't', 'y', 'p', 'h', 'e', 'i', 'c', 0, 0, 0, 0, 'm', 'i', 'f', '1', 'h', 'e', 'i', 'c'};
    static const uint8_t mif1_heic[] = {0, 0, 0, 0x18, 'f', 't', 'y', 'p', 'm', 'i', 'f', '1', 0, 0, 0, 0, 'm', 'i', 'f', '1', 'h', 'e', 'i', 'c'};
    static const uint8_t mif1_avif[] = {0, 0, 0, 0x18, 'f', 't', 'y', 'p', 'm', 'i', 'f', '1', 0, 0, 0, 0, 'm', 'i', 'f', '1', 'a', 'v', 'i', 'f'};
    static const uint8_t mif1_only[] = {0, 0, 0, 0x14, 'f', 't', 'y', 'p', 'm', 'i', 'f', '1', 0, 0, 0, 0, 'm', 'i', 'f', '1'};
    static const uint8_t m4a[] = {0, 0, 0, 0x14, 'f', 't', 'y', 'p', 'M', '4', 'A', ' ', 0, 0, 0, 0, 'i', 's', 'o', 'm'};
    static const uint8_t mp4_with_m4a[] = {0, 0, 0, 0x18, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm', 0, 0, 2, 0, 'i', 's', 'o', 'm', 'M', '4', 'A', ' '};
    static const uint8_t odd_major[] = {0, 0, 0, 0x18, 'f', 't', 'y', 'p', 'x', 'y', 'z', 'w', 0, 0, 0, 0, 'i', 's', 'o', 'm', 'h', 'e', 'i', 'c'};
    static const uint8_t lying_box[] = {0xff, 0xff, 0xff, 0xff, 'f', 't', 'y', 'p', 'm', 'i', 'f', '1', 0, 0, 0, 0, 'h', 'e'};
    clear(); put(0, heic, sizeof heic); EXPECT(sizeof heic, "heic");
    clear(); put(0, mif1_heic, sizeof mif1_heic); EXPECT(sizeof mif1_heic, "heic");
    clear(); put(0, mif1_avif, sizeof mif1_avif); EXPECT(sizeof mif1_avif, "avif");
    clear(); put(0, mif1_only, sizeof mif1_only); EXPECT(sizeof mif1_only, "heif");
    clear(); put(0, m4a, sizeof m4a); EXPECT(sizeof m4a, "m4a");
    clear(); put(0, mp4_with_m4a, sizeof mp4_with_m4a); EXPECT(sizeof mp4_with_m4a, "mp4");
    clear(); put(0, odd_major, sizeof odd_major); EXPECT(sizeof odd_major, "heic");
    clear(); put(0, lying_box, sizeof lying_box); EXPECT(sizeof lying_box, "heif");

    /* Matroska and WebM. */
    static const uint8_t webm[] = {0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01,
                                   0x42, 0x82, 0x84, 'w', 'e', 'b', 'm', 0x42, 0x87, 0x81, 0x04};
    static const uint8_t mkv[] = {0x1a, 0x45, 0xdf, 0xa3, 0xa3, 0x42, 0x86, 0x81, 0x01,
                                  0x42, 0x82, 0x88, 'm', 'a', 't', 'r', 'o', 's', 'k', 'a'};
    static const uint8_t ebml_cut[] = {0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84, 'w', 'e'};
    clear(); put(0, webm, sizeof webm); EXPECT(sizeof webm, "webm");
    clear(); put(0, mkv, sizeof mkv); EXPECT(sizeof mkv, "mkv");
    clear(); put(0, ebml_cut, sizeof ebml_cut); EXPECT(sizeof ebml_cut, "mkv");

    /* OGG family, FLAC (also behind an ID3 tag), MP3 without a tag. */
    clear(); put(0, "OggS", 4); put(28, "OpusHead", 8); EXPECT(36, "opus");
    clear(); put(0, "OggS", 4); put(28, "\x01vorbis", 7); EXPECT(35, "ogg");
    clear(); put(0, "fLaC\0\0\0\x22", 8); EXPECT(8, "flac");
    clear(); put(0, "ID3\4\0\0\0\0\0\x05", 10); put(15, "fLaC", 4); EXPECT(19, "flac");
    clear(); put(0, "ID3\4\0\0\0\0\0\x05", 10); EXPECT(15, "mp3");
    clear(); put(0, "ID3\4\0\0\x7f\x7f\x7f\x7f", 10); EXPECT(64, "mp3"); /* tag far past the end */
    clear(); put(0, "ID3\4\0\0\xff\0\0\0", 10); EXPECT(16, "mp3");     /* not syncsafe */
    clear(); put(0, "\xff\xfb\x90\x64", 4); EXPECT(4, "mp3");
    clear(); put(0, "\xff\xd8\xff\xe0", 4); EXPECT(4, "jpg");

    /* Text and documents. */
    clear(); put(0, "\xef\xbb\xbfhello", 8); EXPECT(8, "txt");
    clear(); put(0, "\xff\xfeh\0i\0", 6); EXPECT(6, "txt");
    clear(); put(0, "{\\rtf1\\ansi", 11); EXPECT(11, "rtf");
    clear(); put(0, "<?xml version=\"1.0\"?>", 21); EXPECT(21, "xml");

    /* Older Office files: the stream name in the directory, in UTF-16. */
    static const uint8_t cfb[] = {0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1};
    static const char *const streams[] = {"WordDocument", "Workbook", "PowerPoint Document"};
    static const char *const exts[] = {"doc", "xls", "ppt"};
    for (int s = 0; s < 3; ++s) {
        clear();
        put(0, cfb, sizeof cfb);
        for (size_t i = 0; streams[s][i]; ++i) buffer[1024 + i * 2] = (uint8_t)streams[s][i];
        EXPECT(1024 + strlen(streams[s]) * 2, exts[s]);
    }
    clear(); put(0, cfb, sizeof cfb); EXPECT(512, "cfb");
    clear(); put(0, cfb, sizeof cfb); put(510, "W\0o\0r\0d\0D", 9); EXPECT(519, "cfb"); /* cut short */

    /* Programs, archives at an offset, and fonts. */
    clear(); put(0, "\x7f" "ELF\2\1\1", 7); EXPECT(7, "elf");
    clear(); put(257, "ustar", 5); EXPECT(512, "tar");
    clear(); put(32769, "CD001", 5); EXPECT(32774, "iso");
    clear(); put(0, "wOF2", 4); EXPECT(4, "woff2");
    clear(); put(0, "\xfd" "7zXZ\0", 6); EXPECT(6, "xz");

    /* Unknown stays unknown; ids outside the table give NULL. */
    clear(); put(0, "hello world, just text", 22); EXPECT(64, "");
    CHECK(alloo_detect(NULL, 10) == -1);
    CHECK(alloo_detect_mime(-1) == NULL);
    CHECK(alloo_detect_label(1 << 20) == NULL);

    /* Every id has an extension, a type and a label. */
    for (int id = 0;; ++id) {
        const char *ext = alloo_detect_ext(id);
        if (ext == NULL) break;
        CHECK(ext[0] != '\0');
        CHECK(alloo_detect_mime(id) != NULL && strchr(alloo_detect_mime(id), '/') != NULL);
        CHECK(alloo_detect_label(id) != NULL && alloo_detect_label(id)[0] != '\0');
    }

    if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
    puts("native file type detection: all tests passed");
    return 0;
}
