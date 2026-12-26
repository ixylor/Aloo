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

/* Text samples: every prefix is checked too, so cut-short text is covered. */
static void expect_text(const char *text, const char *want, int line) {
    clear();
    size_t length = strlen(text);
    put(0, text, length);
    expect_all_prefixes(length, want, line);
}
#define EXPECT_TEXT(text, want) expect_text(text, want, __LINE__)

static const char *label_of(const char *text) {
    int id = alloo_detect((const uint8_t *)text, strlen(text));
    return id < 0 ? "" : alloo_detect_label(id);
}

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

    /* Desktop fonts: the table count after "true" and "OTTO" must be a small binary number. */
    clear(); put(0, "\0\1\0\0\0\x0e\0\x80", 8); EXPECT(64, "ttf");
    clear(); put(0, "true\0\x0b\0\x80", 8); EXPECT(64, "ttf");
    clear(); put(0, "OTTO\0\x0c\0\x80", 8); EXPECT(64, "otf");
    clear(); put(0, "ttcf\0\1\0\0\0\0\0\2", 12); EXPECT(64, "ttc");
    clear(); put(0, "ttcf\0\3\0\0", 8); EXPECT(64, "");            /* unknown version */
    clear(); put(0, "wOFF\0\1\0\0", 8); EXPECT(8, "woff");
    EXPECT_TEXT("true story: the whole thing happened on a Monday.", "txt");
    EXPECT_TEXT("OTTO and friends went to the market to buy bread.", "txt");

    /* Text without a byte order mark. */
    EXPECT_TEXT("Dear friend,\nThis is a plain letter with no special shape at all.\n", "txt");
    EXPECT_TEXT("Hindi \xe0\xa4\xa8\xe0\xa4\xae\xe0\xa4\xb8\xe0\xa5\x8d\xe0\xa4\xa4\xe0\xa5\x87 and an emoji \xf0\x9f\x98\x80 are fine.", "txt");
    EXPECT_TEXT("Short", "");                                       /* too short to tell */
    EXPECT_TEXT("Bad byte \xc0\xaf in the middle of otherwise normal text.", "");  /* overlong */
    EXPECT_TEXT("Surrogate \xed\xa0\x80 in the middle of otherwise normal text.", "");
    EXPECT_TEXT("Bell \x07 control byte in the middle of otherwise normal text.", "");
    EXPECT_TEXT("Latin-1 caf\xe9 is not UTF-8, so this is not called text at all.", "");
    /* A character cut short by the end of the bytes given is still text. */
    EXPECT_TEXT("A long enough line of text that ends in a cut \xe0\xa4", "txt");

    EXPECT_TEXT("<svg xmlns=\"http://www.w3.org/2000/svg\"/>", "svg");
    EXPECT_TEXT("  <?xml version=\"1.0\"?>\n<!-- drawn by hand -->\n<!DOCTYPE svg PUBLIC \"-//W3C//DTD SVG 1.1//EN\" [ <!ENTITY a \"b\"> ]>\n<svg width=\"1\">", "svg");
    clear(); put(0, "<?xml version=\"1.0\"?><svg>", 26); EXPECT(26, "svg");          /* signature path */
    clear(); put(0, "<?xml version=\"1.0\"?><svgx/>", 28); EXPECT(28, "xml");
    EXPECT_TEXT("<?xml version=\"1.0\"?>\n<note>hello</note>", "xml");
    EXPECT_TEXT("<!DOCTYPE html>\n<html><body>hi</body></html>", "html");
    EXPECT_TEXT("\n\t<HTML lang=\"en\"><head><title>x</title></head></HTML>", "html");
    EXPECT_TEXT("<htmlfoo> is not an html page, it only starts like one", "txt");
    clear(); put(0, "\xef\xbb\xbf<!doctype html><p>", 21); EXPECT(21, "html");    /* after a BOM */
    clear(); put(0, "\xef\xbb\xbf" "a,b,c\n1,2,3\n", 15); EXPECT(15, "csv");
    clear(); put(0, "\xef\xbb\xbfplain", 8); EXPECT(8, "txt");

    EXPECT_TEXT("{\"name\": \"Asha\", \"age\": 31, \"tags\": [\"a\", \"b\\\"c\"], \"ok\": true, \"x\": null}", "json");
    EXPECT_TEXT("[1, 2.5e3, -4, false]", "json");
    EXPECT_TEXT("{\"cut\": [1, 2, {\"deep\": tr", "json");       /* cut short */
    EXPECT_TEXT("[link](https://example.com) is markdown, not JSON data at all", "txt");
    EXPECT_TEXT("{ this is a brace in prose, not JSON data, written by a person }", "txt");
    EXPECT_TEXT("[1, 2} is a mismatched bracket and so not JSON data in the end", "txt");
    EXPECT_TEXT("{\"a\": 1} and then some words after the closing brace here", "txt");
    clear();
    for (size_t i = 0; i < 100; ++i) buffer[i] = (uint8_t)'[';
    buffer[100] = (uint8_t)'1';
    for (size_t i = 101; i < 201; ++i) buffer[i] = (uint8_t)']';
    EXPECT(201, "json");                                          /* deeper than the stack */
    EXPECT_TEXT("[[[[[[[[[[]}]]]]]]]]] closes with the wrong kind of bracket", "txt");

    EXPECT_TEXT("name,age,city\nAsha,31,Pune\nRavi,45,\"Delhi, India\"\n", "csv");
    EXPECT_TEXT("name;age\nAsha;31\nRavi;45\nMeena;28\n", "csv");
    EXPECT_TEXT("name\tage\tcity\nAsha\t31\tPune\nRavi\t45\tDelhi\n", "csv");
    EXPECT_TEXT("name,age,city\nAsha,31,Pune\nRavi,45,Delhi\nMeena,2", "csv");  /* last line cut */
    EXPECT_TEXT("Hello there, friend.\nI hope you are well, and happy.\nSee you soon\n", "txt");

    EXPECT_TEXT("---\ntitle: Notes about the week\ndate: 2026-01-05\n", "yaml");
    CHECK(strcmp(label_of("Dear friend,\nThis is a plain letter with nothing special.\n"), "Text file") == 0);
    CHECK(strcmp(label_of("<svg xmlns=\"http://www.w3.org/2000/svg\"/>"), "SVG image") == 0);
    CHECK(strcmp(label_of("[1, 2]"), "JSON data") == 0);
    CHECK(strcmp(label_of("a,b,c\n1,2,3\n4,5,6\n7,8,9\n10,11,12\n"), "CSV table") == 0);
    CHECK(strcmp(label_of("<!doctype html>"), "HTML page") == 0);
    EXPECT_TEXT("name: alloo\nversion: 1\n# a comment\nitems:\n  - first: 1\n  - second: 2\n", "yaml");
    EXPECT_TEXT("Note: this line has a colon\nbut the others are ordinary sentences\nlike this\none\n", "txt");
    EXPECT_TEXT("see http://example.com and https://example.org for more text here\n", "txt");

    /* UTF-16 with a byte order mark. */
    clear(); put(0, "\xfe\xff\0h\0i", 6); EXPECT(6, "txt");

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
