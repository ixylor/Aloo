#include "alloo_jpeg.h"

#include <setjmp.h>
#include <stdio.h>
#include <stdlib.h>
#include <jpeglib.h>
#include <jerror.h>

#define MAX_DIMENSION 16384u
#define MAX_BUFFER ((size_t)MAX_DIMENSION * MAX_DIMENSION * 4)

typedef union {
  size_t size;
  max_align_t alignment;
} Allocation;

void *alloo_alloc(size_t size) {
  if (!size || size > MAX_BUFFER) return NULL;
  Allocation *block = malloc(sizeof(*block) + size);
  if (!block) return NULL;
  block->size = size;
  return block + 1;
}

void alloo_free(void *data) {
  if (data) free((Allocation *)data - 1);
}

static size_t allocation_size(const void *data) {
  return ((const Allocation *)data - 1)->size;
}

static size_t rgba_size(uint32_t width, uint32_t height) {
  if (!width || !height || width > MAX_DIMENSION || height > MAX_DIMENSION ||
      width > SIZE_MAX / 4 / height) return 0;
  return (size_t)width * height * 4;
}

typedef struct {
  struct jpeg_error_mgr manager;
  jmp_buf jump;
} JpegError;

static _Noreturn void jpeg_failed(j_common_ptr info) {
  JpegError *error = (JpegError *)info->err;
  longjmp(error->jump, 1);
}

static void jpeg_message(j_common_ptr info, int level) {
  /* Reject damaged inputs, including premature end of file. */
  if (level < 0) jpeg_failed(info);
}

static struct jpeg_error_mgr *jpeg_errors(JpegError *error) {
  jpeg_std_error(&error->manager);
  error->manager.error_exit = jpeg_failed;
  error->manager.emit_message = jpeg_message;
  return &error->manager;
}

typedef struct {
  struct jpeg_destination_mgr manager;
  uint8_t *bytes;
  size_t limit;
} JpegOutput;

static void begin_output(j_compress_ptr info) {
  JpegOutput *dest = (JpegOutput *)info->dest;
  dest->bytes = alloo_alloc(4096);
  if (!dest->bytes) ERREXIT1(info, JERR_OUT_OF_MEMORY, 0);
  dest->manager.next_output_byte = dest->bytes;
  dest->manager.free_in_buffer = 4096;
}

static boolean grow_output(j_compress_ptr info) {
  JpegOutput *dest = (JpegOutput *)info->dest;
  size_t old_size = allocation_size(dest->bytes);
  if (old_size == dest->limit) ERREXIT1(info, JERR_OUT_OF_MEMORY, 0);
  size_t new_size = old_size > dest->limit / 2 ? dest->limit : old_size * 2;
  Allocation *block = realloc((Allocation *)dest->bytes - 1, sizeof(*block) + new_size);
  if (!block) ERREXIT1(info, JERR_OUT_OF_MEMORY, 0);
  block->size = new_size;
  dest->bytes = (uint8_t *)(block + 1);
  dest->manager.next_output_byte = dest->bytes + old_size;
  dest->manager.free_in_buffer = new_size - old_size;
  return TRUE;
}

static void end_output(j_compress_ptr info) {
  (void)info;
}

typedef struct {
  struct jpeg_compress_struct info;
  JpegError error;
  JpegOutput dest;
} Encoder;

int alloo_jpeg_encode(const uint8_t *rgba, uint32_t width, uint32_t height,
                      int quality, int progressive, uint8_t **out, size_t *length) {
  if (!out || !length) return 1;
  *out = NULL;
  *length = 0;
  size_t size = rgba_size(width, height);
  if (!rgba || !size || allocation_size(rgba) != size || quality < 1 || quality > 100) return 1;

  /* Keep mutable state off the stack frame containing setjmp. */
  Encoder *encoder = calloc(1, sizeof(*encoder));
  if (!encoder) return 1;
  j_compress_ptr info = &encoder->info;
  info->err = jpeg_errors(&encoder->error);
  if (setjmp(encoder->error.jump)) {
    jpeg_destroy_compress(info);
    alloo_free(encoder->dest.bytes);
    free(encoder);
    return 1;
  }

  jpeg_create_compress(info);
  encoder->dest.manager.init_destination = begin_output;
  encoder->dest.manager.empty_output_buffer = grow_output;
  encoder->dest.manager.term_destination = end_output;
  encoder->dest.limit = size > (MAX_BUFFER - 65536) / 2 ? MAX_BUFFER : size * 2 + 65536;
  info->dest = &encoder->dest.manager;
  info->image_width = width;
  info->image_height = height;
  info->input_components = 4;
  info->in_color_space = JCS_EXT_RGBA;
  jpeg_c_set_int_param(info, JINT_COMPRESS_PROFILE, JCP_MAX_COMPRESSION);
  jpeg_set_defaults(info);
  jpeg_set_quality(info, quality, TRUE);
  info->optimize_coding = TRUE;
  info->write_JFIF_header = TRUE;
  info->write_Adobe_marker = FALSE;
  /* Use a fixed progressive script so the library can stream scan data
   * directly to the bounded destination. Huffman tables remain optimized. */
  jpeg_c_set_bool_param(info, JBOOLEAN_OPTIMIZE_SCANS, FALSE);
  if (progressive) {
    jpeg_simple_progression(info);
  } else {
    info->scan_info = NULL;
    info->num_scans = 0;
  }

  jpeg_start_compress(info, TRUE);
  while (info->next_scanline < info->image_height) {
    JSAMPROW row = (JSAMPROW)(rgba + (size_t)info->next_scanline * width * 4);
    jpeg_write_scanlines(info, &row, 1);
  }
  jpeg_finish_compress(info);
  *out = encoder->dest.bytes;
  *length = allocation_size(*out) - encoder->dest.manager.free_in_buffer;
  jpeg_destroy_compress(info);
  free(encoder);
  return 0;
}

typedef struct {
  struct jpeg_decompress_struct info;
  JpegError error;
  uint8_t *pixels;
} Decoder;

int alloo_jpeg_decode(const uint8_t *jpeg, size_t length, uint8_t **out,
                      uint32_t *width, uint32_t *height) {
  if (!out || !width || !height) return 1;
  *out = NULL;
  *width = *height = 0;
  if (!jpeg || length < 4 || length > allocation_size(jpeg)) return 1;

  Decoder *decoder = calloc(1, sizeof(*decoder));
  if (!decoder) return 1;
  j_decompress_ptr info = &decoder->info;
  info->err = jpeg_errors(&decoder->error);
  if (setjmp(decoder->error.jump)) {
    jpeg_destroy_decompress(info);
    alloo_free(decoder->pixels);
    free(decoder);
    return 1;
  }

  jpeg_create_decompress(info);
  jpeg_mem_src(info, jpeg, (unsigned long)length);
  jpeg_read_header(info, TRUE);
  size_t size = rgba_size(info->image_width, info->image_height);
  if (!size) jpeg_failed((j_common_ptr)info);
  const int cmyk = info->jpeg_color_space == JCS_CMYK || info->jpeg_color_space == JCS_YCCK;
  info->out_color_space = cmyk ? JCS_CMYK : JCS_EXT_RGBA;
  decoder->pixels = alloo_alloc(size);
  if (!decoder->pixels) jpeg_failed((j_common_ptr)info);
  jpeg_start_decompress(info);
  while (info->output_scanline < info->output_height) {
    JSAMPROW row = decoder->pixels + (size_t)info->output_scanline * info->output_width * 4;
    jpeg_read_scanlines(info, &row, 1);
    if (cmyk) {
      for (size_t x = 0; x < (size_t)info->output_width * 4; x += 4) {
        const unsigned black = info->saw_Adobe_marker ? row[x + 3] : 255u - row[x + 3];
        for (size_t channel = 0; channel < 3; channel++) {
          const unsigned ink = info->saw_Adobe_marker ? row[x + channel] : 255u - row[x + channel];
          row[x + channel] = (uint8_t)((ink * black + 127u) / 255u);
        }
        row[x + 3] = 255;
      }
    }
  }
  jpeg_finish_decompress(info);
  *out = decoder->pixels;
  *width = info->output_width;
  *height = info->output_height;
  jpeg_destroy_decompress(info);
  free(decoder);
  return 0;
}
