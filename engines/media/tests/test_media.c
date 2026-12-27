/* Native tests for the media engine. All test media is made here: WAV files with known
 * samples, an uncompressed animated GIF, and the engine's own outputs read back again. */
#include "../src/alloo_media.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define PI 3.14159265358979323846

static int failures;
#define CHECK(condition) do { if (!(condition)) { fprintf(stderr, "%s:%d: %s\n", __FILE__, __LINE__, #condition); failures++; } } while (0)

/* ---- Host side ---- */

typedef struct { uint8_t *data; size_t size, capacity; } Bytes;

static const uint8_t *input_data;
static size_t input_size;
static size_t bytes_read, largest_read;
static int fail_reads, stop_after;
static int progress_calls;
static Bytes output;

static void reset_counters(void) {
  bytes_read = largest_read = 0;
  progress_calls = 0;
  fail_reads = 0;
  stop_after = 0;
}

int alloo_media_host_read(int input, double offset, uint8_t *buffer, int length) {
  if (input != 1 || fail_reads || offset < 0 || length < 0) return -1;
  if (offset >= (double)input_size) return 0;
  size_t start = (size_t)offset, count = (size_t)length;
  if (count > input_size - start) count = input_size - start;
  memcpy(buffer, input_data + start, count);
  bytes_read += count;
  if ((size_t)length > largest_read) largest_read = (size_t)length;
  return (int)count;
}

double alloo_media_host_size(int input) { return input == 1 ? (double)input_size : -1; }

int alloo_media_host_write(double offset, const uint8_t *data, int length) {
  if (offset < 0 || length < 0 || offset > 1e9) return -1;
  size_t start = (size_t)offset, end = start + (size_t)length;
  if (end > output.capacity) {
    size_t capacity = output.capacity ? output.capacity : 65536;
    while (capacity < end) capacity *= 2;
    uint8_t *grown = realloc(output.data, capacity);
    if (!grown) return -1;
    output.data = grown;
    output.capacity = capacity;
  }
  if (start > output.size) memset(output.data + output.size, 0, start - output.size);
  memcpy(output.data + start, data, (size_t)length);
  if (end > output.size) output.size = end;
  return 0;
}

int alloo_media_host_progress(double seconds) {
  (void)seconds;
  progress_calls++;
  return stop_after && progress_calls >= stop_after;
}

static void use_input(const uint8_t *data, size_t size) {
  input_data = data;
  input_size = size;
  reset_counters();
}

/* Moves the last output into a new buffer the caller frees. */
static Bytes take_output(void) {
  Bytes taken = output;
  memset(&output, 0, sizeof output);
  return taken;
}

/* ---- Test media ---- */

static void put32(uint8_t *at, uint32_t value) {
  for (int i = 0; i < 4; i++) at[i] = (uint8_t)(value >> (8 * i));
}
static void put16(uint8_t *at, uint16_t value) { at[0] = (uint8_t)value; at[1] = (uint8_t)(value >> 8); }
static uint32_t get32(const uint8_t *at) {
  return (uint32_t)at[0] | (uint32_t)at[1] << 8 | (uint32_t)at[2] << 16 | (uint32_t)at[3] << 24;
}

/* 16-bit stereo WAV: a 440 Hz tone at constant level `level` (0..1) per channel. */
static Bytes make_wav(double seconds, int rate, double level) {
  size_t frames = (size_t)(seconds * rate), data = frames * 4;
  Bytes wav = { calloc(1, 44 + data), 44 + data, 44 + data };
  uint8_t *w = wav.data;
  memcpy(w, "RIFF", 4); put32(w + 4, (uint32_t)(36 + data)); memcpy(w + 8, "WAVEfmt ", 8);
  put32(w + 16, 16); put16(w + 20, 1); put16(w + 22, 2); put32(w + 24, (uint32_t)rate);
  put32(w + 28, (uint32_t)rate * 4); put16(w + 32, 4); put16(w + 34, 16);
  memcpy(w + 36, "data", 4); put32(w + 40, (uint32_t)data);
  for (size_t i = 0; i < frames; i++) {
    int16_t sample = (int16_t)lround(sin((double)i * 2 * PI * 440 / rate) * 32767 * level);
    put16(w + 44 + i * 4, (uint16_t)sample);
    put16(w + 46 + i * 4, (uint16_t)sample);
  }
  return wav;
}

/* Animated GIF without compression (7-bit codes, a clear code every 120 pixels). */
static Bytes make_gif(int width, int height, int frames, int delay) {
  size_t capacity = 1024 + (size_t)frames * ((size_t)width * height * 2 + 64);
  Bytes gif = { malloc(capacity), 0, capacity };
  uint8_t *g = gif.data;
  size_t n = 0;
  memcpy(g, "GIF89a", 6); n = 6;
  put16(g + n, (uint16_t)width); put16(g + n + 2, (uint16_t)height); n += 4;
  g[n++] = 0xf6; g[n++] = 0; g[n++] = 0;
  for (int i = 0; i < 128; i++) { g[n++] = (uint8_t)(i * 2); g[n++] = (uint8_t)(255 - i * 2); g[n++] = (uint8_t)(i * 37); }
  static const uint8_t loop[] = { 0x21, 0xff, 11, 'N', 'E', 'T', 'S', 'C', 'A', 'P', 'E', '2', '.', '0', 3, 1, 0, 0, 0 };
  memcpy(g + n, loop, sizeof loop); n += sizeof loop;
  uint8_t *codes = malloc((size_t)width * height * 2 + 16);
  for (int f = 0; f < frames; f++) {
    uint8_t control[] = { 0x21, 0xf9, 4, 0, (uint8_t)delay, (uint8_t)(delay >> 8), 0, 0 };
    memcpy(g + n, control, sizeof control); n += sizeof control;
    g[n++] = 0x2c; put16(g + n, 0); put16(g + n + 2, 0); put16(g + n + 4, (uint16_t)width);
    put16(g + n + 6, (uint16_t)height); n += 8; g[n++] = 0; g[n++] = 7;
    size_t count = 0, pixels = 0;
    uint32_t bits = 0; int used = 0;
#define PUT(code) do { bits |= (uint32_t)(code) << used; used += 8; while (used >= 8) { codes[count++] = (uint8_t)bits; bits >>= 8; used -= 8; } } while (0)
    for (int y = 0; y < height; y++) {
      for (int x = 0; x < width; x++, pixels++) {
        if (pixels % 120 == 0) PUT(128);
        PUT((((x + f * 4) >> 3) + (y >> 3)) & 127);
      }
    }
    PUT(129);
#undef PUT
    for (size_t i = 0; i < count; i += 255) {
      size_t block = count - i < 255 ? count - i : 255;
      g[n++] = (uint8_t)block;
      memcpy(g + n, codes + i, block); n += block;
    }
    g[n++] = 0;
  }
  free(codes);
  g[n++] = 0x3b;
  gif.size = n;
  return gif;
}

/* ---- Reading results ---- */

static double json_number(const char *json, const char *key) {
  char pattern[64];
  snprintf(pattern, sizeof pattern, "\"%s\":", key);
  const char *at = strstr(json, pattern);
  return at ? strtod(at + strlen(pattern), NULL) : NAN;
}

static int probe(const Bytes *file, char *json, size_t size) {
  use_input(file->data, file->size);
  int status = alloo_media_probe(1);
  snprintf(json, size, "%s", alloo_media_text());
  return status;
}

/* The WAV data chunk of a canonical 44-byte header file. */
static const int16_t *wav_samples(const Bytes *wav, size_t *frames) {
  if (wav->size < 44 || memcmp(wav->data + 36, "data", 4)) { *frames = 0; return NULL; }
  *frames = get32(wav->data + 40) / 4;
  return (const int16_t *)(wav->data + 44);
}

static double rms(const int16_t *samples, size_t from, size_t count) {
  double sum = 0;
  for (size_t i = from; i < from + count; i++) sum += (double)samples[2 * i] * samples[2 * i];
  return sqrt(sum / (double)count) / 32768;
}

/* ---- Tests ---- */

static void test_probe(const Bytes *wav) {
  char json[1024];
  CHECK(probe(wav, json, sizeof json) == ALLOO_MEDIA_OK);
  CHECK(strstr(json, "\"container\":\"wav\"") != NULL);
  CHECK(fabs(json_number(json, "duration") - 4.0) < 0.01);
  CHECK(strstr(json, "\"codec\":\"pcm_s16le\"") != NULL);
  CHECK(json_number(json, "rate") == 44100 && json_number(json, "channels") == 2);
  CHECK(strstr(json, "\"video\":null") != NULL);
  CHECK(strstr(json, "\"copy\":null") != NULL);
  CHECK(largest_read <= 65536);
}

static void test_peaks(void) {
  /* One second quiet, one second loud. */
  Bytes quiet = make_wav(1, 8000, 0.1), loud = make_wav(1, 8000, 0.8);
  size_t half = quiet.size - 44;
  Bytes both = make_wav(2, 8000, 0);
  memcpy(both.data + 44, quiet.data + 44, half);
  memcpy(both.data + 44 + half, loud.data + 44, half);
  float peaks[8];
  use_input(both.data, both.size);
  CHECK(alloo_media_peaks(1, 4, peaks) == ALLOO_MEDIA_OK);
  for (int i = 0; i < 2; i++) CHECK(peaks[2 * i + 1] > 0.09f && peaks[2 * i + 1] < 0.11f && peaks[2 * i] < -0.09f);
  for (int i = 2; i < 4; i++) CHECK(peaks[2 * i + 1] > 0.79f && peaks[2 * i + 1] < 0.81f && peaks[2 * i] < -0.79f);
  CHECK(alloo_media_peaks(1, 0, peaks) == ALLOO_MEDIA_ARGUMENT);
  CHECK(alloo_media_peaks(1, ALLOO_MEDIA_MAX_PEAKS + 1, peaks) == ALLOO_MEDIA_ARGUMENT);
  free(quiet.data); free(loud.data); free(both.data);
}

static void test_wav_cut_and_fades(const Bytes *wav) {
  use_input(wav->data, wav->size);
  CHECK(alloo_media_audio(1, 1.0, 2.5, 0, 0, ALLOO_MEDIA_WAV) == ALLOO_MEDIA_OK);
  Bytes cut = take_output();
  size_t frames = 0;
  const int16_t *samples = wav_samples(&cut, &frames);
  CHECK(frames == 66150); /* exactly 1.5 s at 44.1 kHz */
  /* The first sample is the original's sample 44100 (the tone is in phase again every 441). */
  CHECK(samples && abs(samples[0] - (int16_t)lround(sin(44100.0 * 2 * PI * 440 / 44100) * 32767 * 0.5)) <= 1);
  free(cut.data);

  use_input(wav->data, wav->size);
  CHECK(alloo_media_audio(1, 0.5, 3.5, 1.0, 1.0, ALLOO_MEDIA_WAV) == ALLOO_MEDIA_OK);
  Bytes faded = take_output();
  samples = wav_samples(&faded, &frames);
  CHECK(frames == 132300);
  if (samples && frames == 132300) {
    CHECK(rms(samples, 0, 2205) < 0.02);            /* silent start */
    CHECK(rms(samples, 66150 - 4410, 8820) > 0.34);  /* full level in the middle (0.5 / sqrt 2) */
    CHECK(rms(samples, frames - 2205, 2205) < 0.02); /* silent end */
  }
  free(faded.data);
}

static void check_output(Bytes *file, const char *codec, const char *container, double seconds) {
  char json[1024], expected[64];
  CHECK(probe(file, json, sizeof json) == ALLOO_MEDIA_OK);
  snprintf(expected, sizeof expected, "\"codec\":\"%s\"", codec);
  CHECK(strstr(json, expected) != NULL);
  snprintf(expected, sizeof expected, "\"container\":\"%s", container);
  CHECK(strstr(json, expected) != NULL);
  double duration = json_number(json, "duration");
  if (!(fabs(duration - seconds) < 0.12)) fprintf(stderr, "  %s: %f s, wanted %f\n", codec, duration, seconds);
  CHECK(fabs(duration - seconds) < 0.12); /* copies cut on whole packets */
}

static void test_encoders(const Bytes *wav) {
  static const struct { int format; const char *codec, *container, *copy; } cases[] = {
    { ALLOO_MEDIA_FLAC, "flac", "flac", NULL },
    { ALLOO_MEDIA_AAC, "aac", "mov,mp4", "m4a" },
    { ALLOO_MEDIA_OPUS, "opus", "ogg", "opus" },
  };
  for (size_t i = 0; i < sizeof cases / sizeof cases[0]; i++) {
    use_input(wav->data, wav->size);
    CHECK(alloo_media_audio(1, 0.25, 3.25, 0.5, 0.5, cases[i].format) == ALLOO_MEDIA_OK);
    Bytes made = take_output();
    check_output(&made, cases[i].codec, cases[i].container, 3.0);
    char json[1024];
    probe(&made, json, sizeof json);
    if (cases[i].copy) {
      char expected[32];
      snprintf(expected, sizeof expected, "\"copy\":\"%s\"", cases[i].copy);
      CHECK(strstr(json, expected) != NULL);
      /* Cut it again without re-encoding. */
      use_input(made.data, made.size);
      CHECK(alloo_media_audio(1, 1.0, 2.0, 0, 0, ALLOO_MEDIA_COPY) == ALLOO_MEDIA_OK);
      Bytes copied = take_output();
      check_output(&copied, cases[i].codec, cases[i].container, 1.0);
      CHECK(copied.size < made.size / 2);
      free(copied.data);
    } else {
      use_input(made.data, made.size);
      CHECK(alloo_media_audio(1, 1.0, 2.0, 0, 0, ALLOO_MEDIA_COPY) == ALLOO_MEDIA_ARGUMENT);
      free(take_output().data);
    }
    free(made.data);
  }
}

/* Cutting a short piece of a long file reads only part of it. */
static void test_copy_reads_little(void) {
  Bytes wav = make_wav(120, 22050, 0.3);
  use_input(wav.data, wav.size);
  CHECK(alloo_media_audio(1, 0, 120, 0, 0, ALLOO_MEDIA_AAC) == ALLOO_MEDIA_OK);
  Bytes long_m4a = take_output();
  free(wav.data);
  use_input(long_m4a.data, long_m4a.size);
  CHECK(alloo_media_audio(1, 60, 62, 0, 0, ALLOO_MEDIA_COPY) == ALLOO_MEDIA_OK);
  CHECK(bytes_read < long_m4a.size / 2);
  CHECK(largest_read <= 65536);
  Bytes piece = take_output();
  check_output(&piece, "aac", "mov,mp4", 2.0);
  free(piece.data);
  free(long_m4a.data);
}

static void test_gif(void) {
  Bytes gif = make_gif(160, 120, 30, 10); /* 3 s at 10 frames a second */
  char json[1024];
  CHECK(probe(&gif, json, sizeof json) == ALLOO_MEDIA_OK);
  CHECK(strstr(json, "\"codec\":\"gif\"") && json_number(json, "width") == 160);
  use_input(gif.data, gif.size);
  CHECK(alloo_media_gif(1, 0.5, 2.5, 80, 5, 64, ALLOO_MEDIA_DITHER_SMOOTH) == ALLOO_MEDIA_OK);
  Bytes made = take_output();
  CHECK(made.size > 100 && !memcmp(made.data, "GIF89a", 6));
  CHECK(made.data[6] == 80 && made.data[7] == 0 && made.data[8] == 60 && made.data[9] == 0);
  CHECK(probe(&made, json, sizeof json) == ALLOO_MEDIA_OK);
  CHECK(fabs(json_number(json, "fps") - 5) < 0.01);
  CHECK(fabs(json_number(json, "duration") - 2.0) < 0.25);
  free(made.data);
  /* Never wider than the video. */
  use_input(gif.data, gif.size);
  CHECK(alloo_media_gif(1, 0, 1, 1000, 10, 256, ALLOO_MEDIA_DITHER_NONE) == ALLOO_MEDIA_OK);
  made = take_output();
  CHECK(made.size > 10 && made.data[6] == 160 && made.data[8] == 120);
  free(made.data);
  /* Settings out of range. */
  use_input(gif.data, gif.size);
  CHECK(alloo_media_gif(1, 1, 1, 80, 10, 64, 1) == ALLOO_MEDIA_ARGUMENT);
  CHECK(alloo_media_gif(1, 0, 1, 8, 10, 64, 1) == ALLOO_MEDIA_ARGUMENT);
  CHECK(alloo_media_gif(1, 0, 1, 80, 0.5, 64, 1) == ALLOO_MEDIA_ARGUMENT);
  CHECK(alloo_media_gif(1, 0, 1, 80, 10, 1, 1) == ALLOO_MEDIA_ARGUMENT);
  CHECK(alloo_media_gif(1, 0, 1, 80, 10, 64, 3) == ALLOO_MEDIA_ARGUMENT);
  CHECK(alloo_media_gif(1, -1, 1, 80, 10, 64, 1) == ALLOO_MEDIA_ARGUMENT);
  CHECK(alloo_media_gif(1, 0, NAN, 80, 10, 64, 1) == ALLOO_MEDIA_ARGUMENT);
  /* Past the end of the clip: nothing to make. */
  CHECK(alloo_media_gif(1, 10, 12, 80, 10, 64, 1) == ALLOO_MEDIA_ARGUMENT);
  free(take_output().data);
  /* No sound in a GIF. */
  CHECK(alloo_media_audio(1, 0, 1, 0, 0, ALLOO_MEDIA_WAV) == ALLOO_MEDIA_NO_AUDIO);
  free(gif.data);
}

static void test_bad_input(const Bytes *wav) {
  static const uint8_t junk[] = "this is not a media file at all, just some words in a row";
  use_input(junk, sizeof junk);
  CHECK(alloo_media_probe(1) == ALLOO_MEDIA_UNSUPPORTED);
  CHECK(alloo_media_gif(1, 0, 1, 80, 10, 64, 1) == ALLOO_MEDIA_UNSUPPORTED);
  use_input(junk, 0);
  CHECK(alloo_media_probe(1) != ALLOO_MEDIA_OK);
  /* No video in a WAV. */
  use_input(wav->data, wav->size);
  CHECK(alloo_media_gif(1, 0, 1, 80, 10, 64, 1) == ALLOO_MEDIA_NO_VIDEO);
  /* Reading fails. */
  use_input(wav->data, wav->size);
  fail_reads = 1;
  CHECK(alloo_media_probe(1) == ALLOO_MEDIA_INPUT);
  /* Every cut-off length of the header, and a cut-off body. */
  for (size_t length = 1; length < 60; length++) {
    use_input(wav->data, length);
    int status = alloo_media_audio(1, 0, 1, 0, 0, ALLOO_MEDIA_WAV);
    CHECK(status != ALLOO_MEDIA_OK || output.size > 0);
    free(take_output().data);
  }
  use_input(wav->data, wav->size / 2);
  CHECK(alloo_media_audio(1, 0, 3, 0, 0, ALLOO_MEDIA_FLAC) == ALLOO_MEDIA_OK);
  free(take_output().data);
  /* Every header byte changed to a few values: no crash, a status either way. */
  Bytes copy = { malloc(wav->size), wav->size, wav->size };
  static const uint8_t values[] = { 0, 1, 0x7f, 0x80, 0xff };
  for (size_t at = 0; at < 44; at++) {
    for (size_t v = 0; v < sizeof values; v++) {
      memcpy(copy.data, wav->data, wav->size);
      copy.data[at] = values[v];
      use_input(copy.data, copy.size);
      int status = alloo_media_audio(1, 0, 0.5, 0, 0, ALLOO_MEDIA_WAV);
      CHECK(status <= 0 && status >= ALLOO_MEDIA_INPUT);
      free(take_output().data);
    }
  }
  free(copy.data);
  /* Settings out of range. */
  use_input(wav->data, wav->size);
  CHECK(alloo_media_audio(1, 2, 1, 0, 0, ALLOO_MEDIA_WAV) == ALLOO_MEDIA_ARGUMENT);
  CHECK(alloo_media_audio(1, 0, 1, 0.6, 0.6, ALLOO_MEDIA_WAV) == ALLOO_MEDIA_ARGUMENT);
  CHECK(alloo_media_audio(1, 0, 1, -1, 0, ALLOO_MEDIA_WAV) == ALLOO_MEDIA_ARGUMENT);
  CHECK(alloo_media_audio(1, 0, 1, 0, 0, 9) == ALLOO_MEDIA_ARGUMENT);
  CHECK(alloo_media_audio(1, 0, 1, 0.1, 0, ALLOO_MEDIA_COPY) == ALLOO_MEDIA_ARGUMENT);
  CHECK(alloo_media_audio(1, 0, 1, 0, 0, ALLOO_MEDIA_COPY) == ALLOO_MEDIA_ARGUMENT);
  CHECK(output.size == 0);
}

static void test_stop(const Bytes *wav) {
  use_input(wav->data, wav->size);
  stop_after = 2;
  CHECK(alloo_media_audio(1, 0, 4, 0, 0, ALLOO_MEDIA_FLAC) == ALLOO_MEDIA_STOPPED);
  free(take_output().data);
  use_input(wav->data, wav->size);
  CHECK(alloo_media_audio(1, 0, 4, 0, 0, ALLOO_MEDIA_FLAC) == ALLOO_MEDIA_OK);
  CHECK(progress_calls > 2);
  free(take_output().data);
}

int main(void) {
  Bytes wav = make_wav(4, 44100, 0.5);
  test_probe(&wav);
  test_peaks();
  test_wav_cut_and_fades(&wav);
  test_encoders(&wav);
  test_copy_reads_little();
  test_gif();
  test_bad_input(&wav);
  test_stop(&wav);
  /* Many rounds do not leak: run a cut 200 times. */
  for (int i = 0; i < 200; i++) {
    use_input(wav.data, wav.size);
    if (alloo_media_audio(1, 0.1, 0.2, 0, 0, ALLOO_MEDIA_WAV) != ALLOO_MEDIA_OK) { failures++; break; }
    free(take_output().data);
  }
  free(wav.data);
  free(output.data);
  if (failures) {
    fprintf(stderr, "%d media check(s) failed\n", failures);
    return 1;
  }
  puts("media engine: all checks passed");
  return 0;
}
