/*
 * Alloo media engine: a small C interface over FFmpeg's libraries (LGPL-2.1-or-later build).
 *
 * Files are never copied into the engine whole. The host provides them through
 * alloo_media_host_read (random access by offset), and results leave through
 * alloo_media_host_write (by offset, so containers can go back and fill in their headers).
 * In the browser the host is JavaScript in a worker; in the native tests it is the test.
 */
#ifndef ALLOO_MEDIA_H
#define ALLOO_MEDIA_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum alloo_media_status {
  ALLOO_MEDIA_OK = 0,
  ALLOO_MEDIA_UNSUPPORTED = -1, /* not a kind of file the engine can open */
  ALLOO_MEDIA_DAMAGED = -2,     /* opened, but the data is broken */
  ALLOO_MEDIA_ARGUMENT = -3,    /* a setting is out of range */
  ALLOO_MEDIA_MEMORY = -4,
  ALLOO_MEDIA_STOPPED = -5,     /* the host asked to stop */
  ALLOO_MEDIA_FAILED = -6,
  ALLOO_MEDIA_NO_VIDEO = -7,
  ALLOO_MEDIA_NO_AUDIO = -8,
  ALLOO_MEDIA_INPUT = -9        /* the host could not read the file */
};

/* Output formats for alloo_media_audio. */
enum alloo_media_format {
  ALLOO_MEDIA_COPY = 0, /* the original's own codec and container, packets copied as they are */
  ALLOO_MEDIA_WAV = 1,  /* 16-bit PCM in WAV */
  ALLOO_MEDIA_FLAC = 2,
  ALLOO_MEDIA_AAC = 3,  /* AAC in M4A */
  ALLOO_MEDIA_OPUS = 4  /* Opus in Ogg */
};

/* GIF dithering for alloo_media_gif. */
enum alloo_media_dither { ALLOO_MEDIA_DITHER_NONE = 0, ALLOO_MEDIA_DITHER_SMOOTH = 1, ALLOO_MEDIA_DITHER_PATTERN = 2 };

#define ALLOO_MEDIA_MAX_GIF_WIDTH 1920
#define ALLOO_MEDIA_MAX_PEAKS 65536

/* ---- Provided by the host ---- */
/* Reads up to `length` bytes of input `input` at `offset`. Returns the count (0 at the end),
 * or a negative number if the file cannot be read. */
int alloo_media_host_read(int input, double offset, uint8_t *buffer, int length);
/* The input's size in bytes, or a negative number if unknown. */
double alloo_media_host_size(int input);
/* Writes `length` bytes of the result at `offset`. Returns 0, or negative to give up. */
int alloo_media_host_write(double offset, const uint8_t *data, int length);
/* Called now and then with the seconds of media done; return nonzero to stop. */
int alloo_media_host_progress(double seconds);

/* ---- Engine ---- */
void *alloo_alloc(size_t size);
void alloo_free(void *pointer);

/* Describes input `input` as JSON (read with alloo_media_text):
 * {"container","duration","video":{"codec","width","height","fps","rotation"}|null,
 *  "audio":{"codec","rate","channels","bits"}|null,"copy":"<extension>"|null}. */
int alloo_media_probe(int input);

/* Writes an animated GIF of [start, end) seconds of the first video stream, `width` pixels
 * wide (never wider than the video), at `fps` frames a second, with up to `colors` colours. */
int alloo_media_gif(int input, double start, double end, int width, double fps, int colors, int dither);

/* Writes [start, end) seconds of the first audio stream with optional fades (seconds) in
 * `format`. ALLOO_MEDIA_COPY needs no fades and a container the engine can copy into. */
int alloo_media_audio(int input, double start, double end, double fade_in, double fade_out, int format);

/* Decodes the whole first audio stream and writes `count` (minimum, maximum) pairs of the
 * signal (all channels), evenly spread over its duration, to `peaks` (2 * count floats). */
int alloo_media_peaks(int input, int count, float *peaks);

/* JSON from alloo_media_probe, or a description of the last error. */
const char *alloo_media_text(void);

#ifdef __cplusplus
}
#endif

#endif
