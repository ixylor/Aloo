/*
 * Alloo media engine: probing, video to GIF, audio trimming and waveform peaks on top of
 * FFmpeg's libavformat, libavcodec, libavfilter, libswscale and libswresample.
 */
#include "alloo_media.h"

#include <errno.h>
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <libavcodec/avcodec.h>
#include <libavfilter/avfilter.h>
#include <libavfilter/buffersink.h>
#include <libavfilter/buffersrc.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/display.h>
#include <libavutil/log.h>
#include <libavutil/mem.h>
#include <libavutil/opt.h>
#include <libavutil/pixdesc.h>

#ifdef __wasm__
#define HOST(name) __attribute__((import_module("alloo"), import_name(name)))
HOST("read") int alloo_media_host_read(int input, double offset, uint8_t *buffer, int length);
HOST("size") double alloo_media_host_size(int input);
HOST("write") int alloo_media_host_write(double offset, const uint8_t *data, int length);
HOST("progress") int alloo_media_host_progress(double seconds);
#endif

#define IO_BUFFER 65536
#define TEXT_SIZE 1024

static char text[TEXT_SIZE];
static int stop_requested;

void *alloo_alloc(size_t size) { return size ? malloc(size) : NULL; }
void alloo_free(void *pointer) { free(pointer); }
const char *alloo_media_text(void) { return text; }

static void set_text(const char *format, ...) {
  va_list arguments;
  va_start(arguments, format);
  vsnprintf(text, sizeof text, format, arguments);
  va_end(arguments);
}

/* Keeps FFmpeg's last error line (for logs and tests) and prints nothing. */
static void log_line(void *object, int level, const char *format, va_list arguments) {
  (void)object;
  if (level > AV_LOG_ERROR) return;
  vsnprintf(text, sizeof text, format, arguments);
  size_t length = strlen(text);
  while (length && (text[length - 1] == '\n' || text[length - 1] == '\r')) text[--length] = '\0';
}

static void setup(void) {
  static int ready;
  if (!ready) {
    av_log_set_callback(log_line);
    ready = 1;
  }
  text[0] = '\0';
  stop_requested = 0;
}

static int status_of(int error, int fallback) {
  if (stop_requested) return ALLOO_MEDIA_STOPPED;
  if (error == AVERROR(ENOMEM)) return ALLOO_MEDIA_MEMORY;
  if (error == AVERROR(EIO)) return ALLOO_MEDIA_INPUT;
  if (error == AVERROR_INVALIDDATA) return ALLOO_MEDIA_DAMAGED;
  return fallback;
}

static int fail(int error, int fallback, const char *what) {
  if (!text[0]) {
    char reason[128];
    av_strerror(error, reason, sizeof reason);
    set_text("%s: %s", what, reason);
  }
  return status_of(error, fallback);
}

/* ---- Input: random access through the host ---- */

typedef struct {
  int input;
  int64_t position;
  int64_t size;
} Source;

static int source_read(void *opaque, uint8_t *buffer, int length) {
  Source *source = opaque;
  if (source->size >= 0 && source->position >= source->size) return AVERROR_EOF;
  int count = alloo_media_host_read(source->input, (double)source->position, buffer, length);
  if (count < 0 || count > length) return AVERROR(EIO);
  if (count == 0) return AVERROR_EOF;
  source->position += count;
  return count;
}

static int64_t source_seek(void *opaque, int64_t offset, int whence) {
  Source *source = opaque;
  whence &= ~AVSEEK_FORCE;
  if (whence == AVSEEK_SIZE) return source->size >= 0 ? source->size : AVERROR(ENOSYS);
  int64_t base = whence == SEEK_SET ? 0 : whence == SEEK_CUR ? source->position
    : whence == SEEK_END && source->size >= 0 ? source->size : -1;
  if (base < 0) return AVERROR(EINVAL);
  if ((offset > 0 && base > INT64_MAX - offset)) return AVERROR(EINVAL);
  int64_t target = base + offset;
  if (target < 0 || (source->size >= 0 && target > source->size)) return AVERROR(EINVAL);
  source->position = target;
  return target;
}

typedef struct {
  AVFormatContext *format;
  AVIOContext *io;
  Source source;
} Input;

static void close_input(Input *in) {
  avformat_close_input(&in->format);
  if (in->io) {
    av_freep(&in->io->buffer);
    avio_context_free(&in->io);
  }
}

static int open_input(Input *in, int input) {
  memset(in, 0, sizeof *in);
  in->source.input = input;
  double size = alloo_media_host_size(input);
  in->source.size = size >= 0 && size < 9.0e15 ? (int64_t)size : -1;
  uint8_t *buffer = av_malloc(IO_BUFFER);
  if (!buffer) return fail(AVERROR(ENOMEM), ALLOO_MEDIA_MEMORY, "Opening");
  in->io = avio_alloc_context(buffer, IO_BUFFER, 0, &in->source, source_read, NULL, source_seek);
  if (!in->io) {
    av_free(buffer);
    return fail(AVERROR(ENOMEM), ALLOO_MEDIA_MEMORY, "Opening");
  }
  in->format = avformat_alloc_context();
  if (!in->format) {
    close_input(in);
    return fail(AVERROR(ENOMEM), ALLOO_MEDIA_MEMORY, "Opening");
  }
  in->format->pb = in->io;
  in->format->flags |= AVFMT_FLAG_CUSTOM_IO;
  int error = avformat_open_input(&in->format, NULL, NULL, NULL);
  if (error < 0) {
    close_input(in);
    int status = fail(error, ALLOO_MEDIA_UNSUPPORTED, "Opening");
    /* Data no demuxer recognises is a kind of file the engine does not know. */
    return status == ALLOO_MEDIA_DAMAGED ? ALLOO_MEDIA_UNSUPPORTED : status;
  }
  error = avformat_find_stream_info(in->format, NULL);
  if (error < 0) {
    close_input(in);
    return fail(error, ALLOO_MEDIA_DAMAGED, "Reading streams");
  }
  return ALLOO_MEDIA_OK;
}

/* The stream of `type` the engine can decode, or a negative status. */
static int pick_stream(Input *in, enum AVMediaType type) {
  int index = av_find_best_stream(in->format, type, -1, -1, NULL, 0);
  if (index < 0) return type == AVMEDIA_TYPE_VIDEO ? ALLOO_MEDIA_NO_VIDEO : ALLOO_MEDIA_NO_AUDIO;
  if (!avcodec_find_decoder(in->format->streams[index]->codecpar->codec_id)) {
    set_text("No decoder for %s", avcodec_get_name(in->format->streams[index]->codecpar->codec_id));
    return ALLOO_MEDIA_UNSUPPORTED;
  }
  return index;
}

static double duration_of(const AVFormatContext *format, const AVStream *stream) {
  if (stream && stream->duration > 0 && stream->duration != AV_NOPTS_VALUE) {
    return (double)stream->duration * av_q2d(stream->time_base);
  }
  if (format && format->duration > 0 && format->duration != AV_NOPTS_VALUE) {
    return (double)format->duration / AV_TIME_BASE;
  }
  return -1;
}

static int rotation_of(const AVStream *stream) {
  const AVPacketSideData *data = av_packet_side_data_get(stream->codecpar->coded_side_data,
    stream->codecpar->nb_coded_side_data, AV_PKT_DATA_DISPLAYMATRIX);
  if (!data || data->size < 9 * (int)sizeof(int32_t)) return 0;
  double theta = -av_display_rotation_get((const int32_t *)data->data);
  if (isnan(theta)) return 0;
  theta -= 360 * floor(theta / 360 + 0.9 / 360);
  int turn = (int)lround(theta / 90) * 90;
  return turn % 360;
}

/* The extension of a container the audio stream can be copied into, or NULL. */
static const char *copy_target(const AVFormatContext *format, const AVCodecParameters *audio) {
  const char *name = format->iformat->name;
  enum AVCodecID codec = audio->codec_id;
  if (strstr(name, "mp4") && (codec == AV_CODEC_ID_AAC || codec == AV_CODEC_ID_ALAC)) return "m4a";
  if (!strcmp(name, "mp3") && codec == AV_CODEC_ID_MP3) return "mp3";
  if (!strcmp(name, "aac") && codec == AV_CODEC_ID_AAC) return "aac";
  if (!strcmp(name, "ogg") && codec == AV_CODEC_ID_OPUS) return "opus";
  if (!strcmp(name, "ogg") && codec == AV_CODEC_ID_VORBIS) return "ogg";
  if (strstr(name, "webm") && (codec == AV_CODEC_ID_OPUS || codec == AV_CODEC_ID_VORBIS)) return "webm";
  return NULL;
}

static const char *muxer_for(const char *extension) {
  static const char *const pairs[][2] = {
    { "m4a", "ipod" }, { "mp3", "mp3" }, { "aac", "adts" }, { "opus", "opus" }, { "ogg", "ogg" },
    { "wav", "wav" }, { "webm", "webm" }, { "flac", "flac" }, { "gif", "gif" },
  };
  for (size_t i = 0; i < sizeof pairs / sizeof pairs[0]; i++) {
    if (!strcmp(pairs[i][0], extension)) return pairs[i][1];
  }
  return NULL;
}

int alloo_media_probe(int input) {
  setup();
  Input in;
  int status = open_input(&in, input);
  if (status) return status;
  AVFormatContext *format = in.format;
  int video = av_find_best_stream(format, AVMEDIA_TYPE_VIDEO, -1, -1, NULL, 0);
  int audio = av_find_best_stream(format, AVMEDIA_TYPE_AUDIO, -1, -1, NULL, 0);
  double duration = duration_of(format, NULL);
  int used = snprintf(text, sizeof text, "{\"container\":\"%s\",\"duration\":%.6f,\"video\":",
    format->iformat->name, duration);
  if (video >= 0) {
    const AVStream *stream = format->streams[video];
    const AVCodecParameters *p = stream->codecpar;
    AVRational rate = av_guess_frame_rate(format, (AVStream *)stream, NULL);
    used += snprintf(text + used, sizeof text - used,
      "{\"codec\":\"%s\",\"decodable\":%s,\"width\":%d,\"height\":%d,\"fps\":%.4f,\"rotation\":%d,\"duration\":%.6f}",
      avcodec_get_name(p->codec_id), avcodec_find_decoder(p->codec_id) ? "true" : "false",
      p->width, p->height, rate.num > 0 && rate.den > 0 ? av_q2d(rate) : 0.0, rotation_of(stream),
      duration_of(format, stream));
  } else {
    used += snprintf(text + used, sizeof text - used, "null");
  }
  used += snprintf(text + used, sizeof text - used, ",\"audio\":");
  const char *copy = NULL;
  if (audio >= 0) {
    const AVStream *stream = format->streams[audio];
    const AVCodecParameters *p = stream->codecpar;
    copy = copy_target(format, p);
    int bits = p->bits_per_raw_sample ? p->bits_per_raw_sample : p->bits_per_coded_sample;
    used += snprintf(text + used, sizeof text - used,
      "{\"codec\":\"%s\",\"decodable\":%s,\"rate\":%d,\"channels\":%d,\"bits\":%d,\"duration\":%.6f}",
      avcodec_get_name(p->codec_id), avcodec_find_decoder(p->codec_id) ? "true" : "false",
      p->sample_rate, p->ch_layout.nb_channels, bits, duration_of(format, stream));
  } else {
    used += snprintf(text + used, sizeof text - used, "null");
  }
  if (copy) used += snprintf(text + used, sizeof text - used, ",\"copy\":\"%s\"}", copy);
  else used += snprintf(text + used, sizeof text - used, ",\"copy\":null}");
  close_input(&in);
  return used > 0 && used < (int)sizeof text ? ALLOO_MEDIA_OK : ALLOO_MEDIA_FAILED;
}

/* ---- Output: written through the host, with going back allowed ---- */

typedef struct {
  int64_t position;
  int64_t end;
  int failed;
} Sink;

static int sink_write(void *opaque, const uint8_t *data, int length) {
  Sink *sink = opaque;
  if (length < 0 || alloo_media_host_write((double)sink->position, data, length) != 0) {
    sink->failed = 1;
    return AVERROR(EIO);
  }
  sink->position += length;
  if (sink->position > sink->end) sink->end = sink->position;
  return length;
}

static int64_t sink_seek(void *opaque, int64_t offset, int whence) {
  Sink *sink = opaque;
  whence &= ~AVSEEK_FORCE;
  if (whence == AVSEEK_SIZE) return sink->end;
  int64_t base = whence == SEEK_SET ? 0 : whence == SEEK_CUR ? sink->position
    : whence == SEEK_END ? sink->end : -1;
  if (base < 0 || (offset > 0 && base > INT64_MAX - offset) || base + offset < 0) return AVERROR(EINVAL);
  sink->position = base + offset;
  return sink->position;
}

typedef struct {
  AVFormatContext *format;
  AVIOContext *io;
  Sink sink;
  int header;
} Output;

static int open_output(Output *out, const char *extension) {
  memset(out, 0, sizeof *out);
  const char *muxer = muxer_for(extension);
  int error = muxer ? avformat_alloc_output_context2(&out->format, NULL, muxer, NULL) : AVERROR_MUXER_NOT_FOUND;
  if (error < 0) return fail(error, ALLOO_MEDIA_FAILED, "Making the file");
  uint8_t *buffer = av_malloc(IO_BUFFER);
  if (buffer) out->io = avio_alloc_context(buffer, IO_BUFFER, 1, &out->sink, NULL, sink_write, sink_seek);
  if (!out->io) {
    av_free(buffer);
    avformat_free_context(out->format);
    out->format = NULL;
    return fail(AVERROR(ENOMEM), ALLOO_MEDIA_MEMORY, "Making the file");
  }
  out->format->pb = out->io;
  /* No "Lavf" software tags or other build details in the files people save. */
  out->format->flags |= AVFMT_FLAG_CUSTOM_IO | AVFMT_FLAG_BITEXACT;
  return ALLOO_MEDIA_OK;
}

static int finish_output(Output *out) {
  int error = out->header ? av_write_trailer(out->format) : 0;
  if (error >= 0) avio_flush(out->io);
  if (out->sink.failed) error = AVERROR(EIO);
  return error;
}

static void close_output(Output *out) {
  if (out->io) {
    av_freep(&out->io->buffer);
    avio_context_free(&out->io);
  }
  avformat_free_context(out->format);
  out->format = NULL;
}

/* ---- Decoding and filtering ---- */

typedef struct {
  AVCodecContext *decoder;
  AVFilterGraph *graph;
  AVFilterContext *source;
  AVFilterContext *sink;
  AVFrame *frame;
  AVFrame *filtered;
  AVPacket *packet;
  AVRational time_base; /* of the stream */
  int64_t first;        /* the stream's first timestamp */
  double at;            /* seconds into the stream of the last decoded frame */
  double length;        /* the stream's duration, for progress when there is no end */
} Chain;

static void close_chain(Chain *chain) {
  avcodec_free_context(&chain->decoder);
  avfilter_graph_free(&chain->graph);
  av_frame_free(&chain->frame);
  av_frame_free(&chain->filtered);
  av_packet_free(&chain->packet);
}

static int open_decoder(Chain *chain, const AVStream *stream) {
  const AVCodec *codec = avcodec_find_decoder(stream->codecpar->codec_id);
  if (!codec) return AVERROR_DECODER_NOT_FOUND;
  chain->decoder = avcodec_alloc_context3(codec);
  chain->frame = av_frame_alloc();
  chain->filtered = av_frame_alloc();
  chain->packet = av_packet_alloc();
  if (!chain->decoder || !chain->frame || !chain->filtered || !chain->packet) return AVERROR(ENOMEM);
  int error = avcodec_parameters_to_context(chain->decoder, stream->codecpar);
  if (error < 0) return error;
  chain->decoder->pkt_timebase = stream->time_base;
  chain->decoder->thread_count = 1;
  chain->time_base = stream->time_base;
  chain->first = stream->start_time != AV_NOPTS_VALUE ? stream->start_time : 0;
  chain->length = duration_of(NULL, stream);
  return avcodec_open2(chain->decoder, codec, NULL);
}

/* Builds source -> `description` -> sink. */
static int open_graph(Chain *chain, const char *source_name, const char *source_args,
  const char *sink_name, const char *description) {
  chain->graph = avfilter_graph_alloc();
  if (!chain->graph) return AVERROR(ENOMEM);
  chain->graph->nb_threads = 1;
  int error = avfilter_graph_create_filter(&chain->source, avfilter_get_by_name(source_name), "in",
    source_args, NULL, chain->graph);
  if (error < 0) return error;
  error = avfilter_graph_create_filter(&chain->sink, avfilter_get_by_name(sink_name), "out",
    NULL, NULL, chain->graph);
  if (error < 0) return error;
  AVFilterInOut *outputs = avfilter_inout_alloc();
  AVFilterInOut *inputs = avfilter_inout_alloc();
  if (!outputs || !inputs) {
    avfilter_inout_free(&outputs);
    avfilter_inout_free(&inputs);
    return AVERROR(ENOMEM);
  }
  outputs->name = av_strdup("in");
  outputs->filter_ctx = chain->source;
  inputs->name = av_strdup("out");
  inputs->filter_ctx = chain->sink;
  error = outputs->name && inputs->name
    ? avfilter_graph_parse_ptr(chain->graph, description, &inputs, &outputs, NULL) : AVERROR(ENOMEM);
  avfilter_inout_free(&outputs);
  avfilter_inout_free(&inputs);
  if (error < 0) return error;
  return avfilter_graph_config(chain->graph, NULL);
}

/* Moves from the start of the file to just before `start` seconds. */
static void seek_to(Input *in, int stream, double start, const Chain *chain) {
  if (start <= 0) return;
  int64_t target = chain->first + (int64_t)(start / av_q2d(chain->time_base));
  if (av_seek_frame(in->format, stream, target, AVSEEK_FLAG_BACKWARD) < 0) {
    av_seek_frame(in->format, stream, chain->first, AVSEEK_FLAG_BACKWARD | AVSEEK_FLAG_ANY);
  }
}

static int report(double *reported, double at, double start, double end);

typedef int (*FrameUse)(void *context, AVFrame *frame);

/* Pulls every frame now waiting at the end of the graph into `use`. */
static int drain_graph(Chain *chain, FrameUse use, void *context) {
  for (;;) {
    int error = av_buffersink_get_frame(chain->sink, chain->filtered);
    if (error == AVERROR(EAGAIN) || error == AVERROR_EOF) return 0;
    if (error < 0) return error;
    error = use(context, chain->filtered);
    av_frame_unref(chain->filtered);
    if (error < 0) return error;
  }
}

/* Gives a decoded frame (timed from 0 at the stream's start) to the graph. */
static int feed_frame(Chain *chain, AVFrame *frame, double end, int *past_end, AVRational graph_base) {
  int64_t pts = frame->best_effort_timestamp;
  if (pts == AV_NOPTS_VALUE) pts = frame->pts;
  if (pts != AV_NOPTS_VALUE) {
    pts -= chain->first;
    chain->at = (double)pts * av_q2d(chain->time_base);
    if (chain->at >= end) *past_end = 1;
    frame->pts = av_rescale_q(pts, chain->time_base, graph_base);
  }
  return av_buffersrc_add_frame_flags(chain->source, frame, AV_BUFFERSRC_FLAG_KEEP_REF);
}

/* Decodes stream `index` from `start` until `end` seconds (or the end), filtering and handing
 * every filtered frame to `use`. Damaged packets are skipped, as players do. */
static int run_chain(Input *in, Chain *chain, int index, double start, double end,
  AVRational graph_base, FrameUse use, void *context) {
  seek_to(in, index, start, chain);
  int past_end = 0, error = 0, decoded = 0;
  double reported = 0;
  while (!past_end) {
    error = av_read_frame(in->format, chain->packet);
    if (error == AVERROR_EOF) break;
    if (error < 0) {
      if (error == AVERROR(EIO) || error == AVERROR(ENOMEM)) return error;
      break; /* treat a broken tail like the end */
    }
    if (chain->packet->stream_index != index) {
      av_packet_unref(chain->packet);
      continue;
    }
    error = avcodec_send_packet(chain->decoder, chain->packet);
    av_packet_unref(chain->packet);
    if (error == AVERROR(ENOMEM)) return error;
    for (;;) {
      error = avcodec_receive_frame(chain->decoder, chain->frame);
      if (error == AVERROR(EAGAIN) || error == AVERROR_EOF || error == AVERROR_INVALIDDATA) break;
      if (error < 0) return error;
      decoded = 1;
      error = feed_frame(chain, chain->frame, end, &past_end, graph_base);
      av_frame_unref(chain->frame);
      if (error < 0) return error;
      error = drain_graph(chain, use, context);
      if (error < 0) return error;
    }
    if (report(&reported, chain->at, start, isfinite(end) ? end : chain->length)) return AVERROR_EXIT;
  }
  /* Flush the decoder, then the graph. */
  if (avcodec_send_packet(chain->decoder, NULL) >= 0) {
    while (avcodec_receive_frame(chain->decoder, chain->frame) >= 0) {
      decoded = 1;
      error = feed_frame(chain, chain->frame, end, &past_end, graph_base);
      av_frame_unref(chain->frame);
      if (error < 0) return error;
      error = drain_graph(chain, use, context);
      if (error < 0) return error;
    }
  }
  if (!decoded) return AVERROR_INVALIDDATA;
  error = av_buffersrc_add_frame_flags(chain->source, NULL, 0);
  if (error < 0) return error;
  return drain_graph(chain, use, context);
}

/* Tells the host how far along [start, end) the work is; nonzero if it asked to stop. */
static int report(double *reported, double at, double start, double end) {
  double fraction = end > start && isfinite(end) ? (at - start) / (end - start) : 0;
  fraction = fraction < 0 ? 0 : fraction > 1 ? 1 : fraction;
  if (fraction - *reported < 0.01) return 0;
  *reported = fraction;
  if (alloo_media_host_progress(fraction)) stop_requested = 1;
  return stop_requested;
}

static int valid_range(double start, double end) {
  return isfinite(start) && isfinite(end) && start >= 0 && end > start && end - start <= 86400.0;
}

/* ---- Encoding ---- */

typedef struct {
  AVCodecContext *encoder;
  Output *out;
  AVStream *stream;
  AVPacket *packet;
  int64_t packets;
} Encoder;

static int write_packets(Encoder *encoder) {
  for (;;) {
    int error = avcodec_receive_packet(encoder->encoder, encoder->packet);
    if (error == AVERROR(EAGAIN) || error == AVERROR_EOF) return 0;
    if (error < 0) return error;
    av_packet_rescale_ts(encoder->packet, encoder->encoder->time_base, encoder->stream->time_base);
    encoder->packet->stream_index = 0;
    encoder->packets++;
    error = av_interleaved_write_frame(encoder->out->format, encoder->packet);
    if (error < 0) return error;
  }
}

static int encode_frame(void *context, AVFrame *frame) {
  Encoder *encoder = context;
  frame->pict_type = AV_PICTURE_TYPE_NONE;
  int error = avcodec_send_frame(encoder->encoder, frame);
  return error < 0 ? error : write_packets(encoder);
}

static int finish_encoder(Encoder *encoder) {
  int error = avcodec_send_frame(encoder->encoder, NULL);
  return error < 0 && error != AVERROR_EOF ? error : write_packets(encoder);
}

static int start_encoder(Encoder *encoder, Output *out) {
  encoder->out = out;
  encoder->packet = av_packet_alloc();
  encoder->stream = avformat_new_stream(out->format, NULL);
  if (!encoder->packet || !encoder->stream) return AVERROR(ENOMEM);
  if (out->format->oformat->flags & AVFMT_GLOBALHEADER) encoder->encoder->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
  int error = avcodec_open2(encoder->encoder, encoder->encoder->codec, NULL);
  if (error < 0) return error;
  error = avcodec_parameters_from_context(encoder->stream->codecpar, encoder->encoder);
  if (error < 0) return error;
  encoder->stream->time_base = encoder->encoder->time_base;
  error = avformat_write_header(out->format, NULL);
  if (error >= 0) out->header = 1;
  return error;
}

static void close_encoder(Encoder *encoder) {
  avcodec_free_context(&encoder->encoder);
  av_packet_free(&encoder->packet);
}

/* ---- Video to GIF ---- */

int alloo_media_gif(int input, double start, double end, int width, double fps, int colors, int dither) {
  setup();
  if (!valid_range(start, end) || width < 16 || width > ALLOO_MEDIA_MAX_GIF_WIDTH || !isfinite(fps) ||
      fps < 1 || fps > 50 || colors < 2 || colors > 256 || dither < 0 || dither > 2) {
    set_text("Settings out of range");
    return ALLOO_MEDIA_ARGUMENT;
  }
  Input in;
  int status = open_input(&in, input);
  if (status) return status;
  Chain chain = { 0 };
  Output out = { 0 };
  Encoder encoder = { 0 };
  int error = 0, index = pick_stream(&in, AVMEDIA_TYPE_VIDEO);
  if (index < 0) {
    status = index;
    goto done;
  }
  AVStream *stream = in.format->streams[index];
  error = open_decoder(&chain, stream);
  if (error < 0) {
    status = fail(error, ALLOO_MEDIA_UNSUPPORTED, "Opening the video");
    goto done;
  }
  AVCodecContext *d = chain.decoder;
  if (d->width < 1 || d->height < 1) {
    status = ALLOO_MEDIA_DAMAGED;
    goto done;
  }
  AVRational base = chain.time_base;
  AVRational aspect = d->sample_aspect_ratio.num > 0 ? d->sample_aspect_ratio : (AVRational){ 1, 1 };
  char args[256], description[512];
  snprintf(args, sizeof args, "video_size=%dx%d:pix_fmt=%d:time_base=%d/%d:pixel_aspect=%d/%d",
    d->width, d->height, d->pix_fmt, base.num, base.den, aspect.num, aspect.den);
  int rotation = rotation_of(stream);
  const char *turn = rotation == 90 ? "transpose=clock," : rotation == 270 ? "transpose=cclock,"
    : rotation == 180 ? "transpose=clock,transpose=clock," : "";
  int upright_width = rotation == 90 || rotation == 270 ? d->height : d->width;
  int target = width < upright_width ? width : upright_width;
  static const char *const dithers[] = { "none", "sierra2_4a", "bayer:bayer_scale=3" };
  snprintf(description, sizeof description,
    "trim=start=%.6f:end=%.6f,setpts=PTS-STARTPTS,%sfps=%.6f,scale=%d:-1:flags=bicubic,split[a][b];"
    "[a]palettegen=max_colors=%d:stats_mode=diff[p];[b][p]paletteuse=dither=%s:diff_mode=rectangle",
    start, end, turn, fps, target, colors, dithers[dither]);
  error = open_graph(&chain, "buffer", args, "buffersink", description);
  if (error < 0) {
    status = fail(error, ALLOO_MEDIA_FAILED, "Preparing the GIF");
    goto done;
  }
  status = open_output(&out, "gif");
  if (status) goto done;
  const AVCodec *gif = avcodec_find_encoder(AV_CODEC_ID_GIF);
  encoder.encoder = gif ? avcodec_alloc_context3(gif) : NULL;
  if (!encoder.encoder) {
    status = ALLOO_MEDIA_MEMORY;
    goto done;
  }
  encoder.encoder->width = av_buffersink_get_w(chain.sink);
  encoder.encoder->height = av_buffersink_get_h(chain.sink);
  encoder.encoder->pix_fmt = AV_PIX_FMT_PAL8;
  encoder.encoder->time_base = av_buffersink_get_time_base(chain.sink);
  error = start_encoder(&encoder, &out);
  if (error >= 0) error = run_chain(&in, &chain, index, start, end, base, encode_frame, &encoder);
  if (error >= 0) error = finish_encoder(&encoder);
  if (error >= 0 && encoder.packets == 0) {
    set_text("No frames in that part of the video");
    status = ALLOO_MEDIA_ARGUMENT;
  } else {
    if (error >= 0) error = finish_output(&out);
    if (error < 0) status = fail(error, ALLOO_MEDIA_FAILED, "Making the GIF");
  }
done:
  close_encoder(&encoder);
  close_output(&out);
  close_chain(&chain);
  close_input(&in);
  return status;
}

/* ---- Audio ---- */

static int copy_audio(Input *in, int index, double start, double end, const char *extension) {
  Output out;
  int status = open_output(&out, extension);
  if (status) return status;
  AVStream *source = in->format->streams[index];
  AVPacket *packet = av_packet_alloc();
  AVStream *stream = avformat_new_stream(out.format, NULL);
  int error = packet && stream ? avcodec_parameters_copy(stream->codecpar, source->codecpar) : AVERROR(ENOMEM);
  if (error >= 0) {
    stream->codecpar->codec_tag = 0;
    stream->time_base = source->time_base;
    error = avformat_write_header(out.format, NULL);
    if (error >= 0) out.header = 1;
  }
  int64_t first = source->start_time != AV_NOPTS_VALUE ? source->start_time : 0;
  double unit = av_q2d(source->time_base);
  int64_t offset = AV_NOPTS_VALUE, written = 0;
  if (error >= 0 && start > 0) {
    int64_t target = first + (int64_t)(start / unit);
    if (av_seek_frame(in->format, index, target, AVSEEK_FLAG_BACKWARD) < 0) {
      av_seek_frame(in->format, index, first, AVSEEK_FLAG_BACKWARD | AVSEEK_FLAG_ANY);
    }
  }
  double reported = 0;
  while (error >= 0) {
    error = av_read_frame(in->format, packet);
    if (error == AVERROR_EOF || (error < 0 && error != AVERROR(EIO) && error != AVERROR(ENOMEM))) {
      error = 0;
      break;
    }
    if (error < 0) break;
    if (packet->stream_index != index) {
      av_packet_unref(packet);
      continue;
    }
    int64_t pts = packet->pts != AV_NOPTS_VALUE ? packet->pts : packet->dts;
    if (pts == AV_NOPTS_VALUE) {
      av_packet_unref(packet);
      continue;
    }
    double at = (double)(pts - first) * unit, length = (double)packet->duration * unit;
    if (at >= end) {
      av_packet_unref(packet);
      break;
    }
    if (at + length <= start && length > 0) {
      av_packet_unref(packet);
      continue;
    }
    if (offset == AV_NOPTS_VALUE) offset = pts;
    packet->pts = pts - offset;
    packet->dts = packet->dts != AV_NOPTS_VALUE ? packet->dts - offset : packet->pts;
    if (packet->dts > packet->pts) packet->dts = packet->pts;
    packet->stream_index = 0;
    packet->pos = -1;
    av_packet_rescale_ts(packet, source->time_base, stream->time_base);
    error = av_interleaved_write_frame(out.format, packet);
    written++;
    if (report(&reported, at, start, end)) error = AVERROR_EXIT;
  }
  if (error >= 0) error = finish_output(&out);
  if (error < 0) status = fail(error, ALLOO_MEDIA_FAILED, "Copying the audio");
  else if (!written) {
    set_text("No audio in that part of the file");
    status = ALLOO_MEDIA_ARGUMENT;
  }
  av_packet_free(&packet);
  close_output(&out);
  return status;
}

static int supports_rate(const AVCodecContext *context, const AVCodec *codec, int rate) {
  const void *list = NULL;
  int count = 0;
  if (avcodec_get_supported_config(context, codec, AV_CODEC_CONFIG_SAMPLE_RATE, 0, &list, &count) < 0) return 0;
  if (!list) return 1;
  for (int i = 0; i < count; i++) if (((const int *)list)[i] == rate) return 1;
  return 0;
}

int alloo_media_audio(int input, double start, double end, double fade_in, double fade_out, int format) {
  setup();
  if (!valid_range(start, end) || !isfinite(fade_in) || !isfinite(fade_out) || fade_in < 0 ||
      fade_out < 0 || fade_in + fade_out > end - start + 1e-6 || format < ALLOO_MEDIA_COPY ||
      format > ALLOO_MEDIA_OPUS || (format == ALLOO_MEDIA_COPY && (fade_in > 0 || fade_out > 0))) {
    set_text("Settings out of range");
    return ALLOO_MEDIA_ARGUMENT;
  }
  Input in;
  int status = open_input(&in, input);
  if (status) return status;
  int index = av_find_best_stream(in.format, AVMEDIA_TYPE_AUDIO, -1, -1, NULL, 0);
  if (index < 0) {
    close_input(&in);
    return ALLOO_MEDIA_NO_AUDIO;
  }
  AVStream *stream = in.format->streams[index];
  if (format == ALLOO_MEDIA_COPY) {
    const char *extension = copy_target(in.format, stream->codecpar);
    status = extension ? copy_audio(&in, index, start, end, extension) : ALLOO_MEDIA_ARGUMENT;
    if (!extension) set_text("This audio cannot be copied as it is");
    close_input(&in);
    return status;
  }
  index = pick_stream(&in, AVMEDIA_TYPE_AUDIO);
  Chain chain = { 0 };
  Output out = { 0 };
  Encoder encoder = { 0 };
  int error = 0;
  if (index < 0) {
    status = index;
    goto done;
  }
  error = open_decoder(&chain, stream);
  if (error < 0) {
    status = fail(error, ALLOO_MEDIA_UNSUPPORTED, "Opening the audio");
    goto done;
  }
  AVCodecContext *d = chain.decoder;
  if (d->sample_rate < 1 || d->ch_layout.nb_channels < 1) {
    status = ALLOO_MEDIA_DAMAGED;
    goto done;
  }
  static const struct { const char *codec, *extension; } targets[] = {
    { NULL, NULL }, { "pcm_s16le", "wav" }, { "flac", "flac" }, { "aac", "m4a" }, { "opus", "opus" },
  };
  const AVCodec *codec = avcodec_find_encoder_by_name(targets[format].codec);
  encoder.encoder = codec ? avcodec_alloc_context3(codec) : NULL;
  if (!encoder.encoder) {
    status = ALLOO_MEDIA_MEMORY;
    goto done;
  }
  AVCodecContext *e = encoder.encoder;
  int channels = d->ch_layout.nb_channels;
  int lossy = format == ALLOO_MEDIA_AAC || format == ALLOO_MEDIA_OPUS;
  if (lossy && channels > 2) channels = 2;
  if (channels == d->ch_layout.nb_channels && d->ch_layout.order != AV_CHANNEL_ORDER_UNSPEC) {
    error = av_channel_layout_copy(&e->ch_layout, &d->ch_layout);
  } else {
    av_channel_layout_default(&e->ch_layout, channels);
  }
  int deep = d->bits_per_raw_sample > 16 || d->sample_fmt == AV_SAMPLE_FMT_S32 || d->sample_fmt == AV_SAMPLE_FMT_S32P;
  e->sample_fmt = format == ALLOO_MEDIA_WAV ? AV_SAMPLE_FMT_S16
    : format == ALLOO_MEDIA_FLAC ? (deep ? AV_SAMPLE_FMT_S32 : AV_SAMPLE_FMT_S16) : AV_SAMPLE_FMT_FLTP;
  if (format == ALLOO_MEDIA_FLAC && deep) e->bits_per_raw_sample = 24;
  e->sample_rate = format == ALLOO_MEDIA_OPUS ? 48000 : d->sample_rate;
  if (!supports_rate(e, codec, e->sample_rate)) e->sample_rate = 48000;
  if (format == ALLOO_MEDIA_AAC) e->bit_rate = channels > 1 ? 192000 : 128000;
  if (format == ALLOO_MEDIA_OPUS) {
    e->bit_rate = channels > 1 ? 128000 : 64000;
    e->strict_std_compliance = FF_COMPLIANCE_EXPERIMENTAL;
  }
  e->time_base = (AVRational){ 1, e->sample_rate };
  char layout[128], in_layout[128], args[320], description[512], fades[192] = "";
  if (av_channel_layout_describe(&e->ch_layout, layout, sizeof layout) < 0) error = AVERROR(EINVAL);
  if (d->ch_layout.order == AV_CHANNEL_ORDER_UNSPEC) {
    AVChannelLayout guess = { 0 };
    av_channel_layout_default(&guess, d->ch_layout.nb_channels);
    av_channel_layout_describe(&guess, in_layout, sizeof in_layout);
    av_channel_layout_uninit(&guess);
  } else if (av_channel_layout_describe(&d->ch_layout, in_layout, sizeof in_layout) < 0) {
    error = AVERROR(EINVAL);
  }
  if (error < 0) {
    status = fail(error, ALLOO_MEDIA_FAILED, "Channel layout");
    goto done;
  }
  AVRational base = { 1, d->sample_rate };
  snprintf(args, sizeof args, "time_base=1/%d:sample_rate=%d:sample_fmt=%s:channel_layout=%s",
    d->sample_rate, d->sample_rate, av_get_sample_fmt_name(d->sample_fmt), in_layout);
  double length = end - start;
  int used = 0;
  if (fade_in > 0) used += snprintf(fades + used, sizeof fades - used, ",afade=t=in:st=0:d=%.6f", fade_in);
  if (fade_out > 0) {
    snprintf(fades + used, sizeof fades - used, ",afade=t=out:st=%.6f:d=%.6f", length - fade_out, fade_out);
  }
  snprintf(description, sizeof description,
    "atrim=start=%.6f:end=%.6f,asetpts=PTS-STARTPTS%s,aresample=%d,aformat=sample_fmts=%s:channel_layouts=%s",
    start, end, fades, e->sample_rate, av_get_sample_fmt_name(e->sample_fmt), layout);
  error = open_graph(&chain, "abuffer", args, "abuffersink", description);
  if (error < 0) {
    status = fail(error, ALLOO_MEDIA_FAILED, "Preparing the audio");
    goto done;
  }
  status = open_output(&out, targets[format].extension);
  if (status) goto done;
  error = start_encoder(&encoder, &out);
  if (error >= 0 && !(codec->capabilities & AV_CODEC_CAP_VARIABLE_FRAME_SIZE) && e->frame_size > 0) {
    av_buffersink_set_frame_size(chain.sink, (unsigned)e->frame_size);
  }
  if (error >= 0) error = run_chain(&in, &chain, index, start, end, base, encode_frame, &encoder);
  if (error >= 0) error = finish_encoder(&encoder);
  if (error >= 0 && encoder.packets == 0) {
    set_text("No audio in that part of the file");
    status = ALLOO_MEDIA_ARGUMENT;
  } else {
    if (error >= 0) error = finish_output(&out);
    if (error < 0) status = fail(error, ALLOO_MEDIA_FAILED, "Saving the audio");
  }
done:
  close_encoder(&encoder);
  close_output(&out);
  close_chain(&chain);
  close_input(&in);
  return status;
}

/* ---- Waveform ---- */

typedef struct {
  float *peaks;
  int count;
  double total;  /* expected samples */
  int64_t seen;
} Peaks;

static int collect_peaks(void *context, AVFrame *frame) {
  Peaks *p = context;
  int channels = frame->ch_layout.nb_channels;
  for (int i = 0; i < frame->nb_samples; i++, p->seen++) {
    int slot = (int)((double)p->seen * p->count / p->total);
    if (slot >= p->count) slot = p->count - 1;
    for (int c = 0; c < channels; c++) {
      float value = ((const float *)frame->extended_data[c])[i];
      if (value < p->peaks[2 * slot]) p->peaks[2 * slot] = value;
      if (value > p->peaks[2 * slot + 1]) p->peaks[2 * slot + 1] = value;
    }
  }
  return 0;
}

int alloo_media_peaks(int input, int count, float *peaks) {
  setup();
  if (count < 1 || count > ALLOO_MEDIA_MAX_PEAKS || !peaks) return ALLOO_MEDIA_ARGUMENT;
  for (int i = 0; i < 2 * count; i++) peaks[i] = 0;
  Input in;
  int status = open_input(&in, input);
  if (status) return status;
  Chain chain = { 0 };
  int error = 0, index = pick_stream(&in, AVMEDIA_TYPE_AUDIO);
  if (index < 0) {
    status = index;
    goto done;
  }
  AVStream *stream = in.format->streams[index];
  double duration = duration_of(in.format, stream);
  error = open_decoder(&chain, stream);
  if (error < 0) {
    status = fail(error, ALLOO_MEDIA_UNSUPPORTED, "Opening the audio");
    goto done;
  }
  AVCodecContext *d = chain.decoder;
  chain.length = duration;
  if (d->sample_rate < 1 || d->ch_layout.nb_channels < 1 || duration <= 0) {
    status = ALLOO_MEDIA_DAMAGED;
    goto done;
  }
  char layout[128] = "", args[320];
  if (d->ch_layout.order == AV_CHANNEL_ORDER_UNSPEC) {
    AVChannelLayout guess = { 0 };
    av_channel_layout_default(&guess, d->ch_layout.nb_channels);
    av_channel_layout_describe(&guess, layout, sizeof layout);
    av_channel_layout_uninit(&guess);
  } else {
    av_channel_layout_describe(&d->ch_layout, layout, sizeof layout);
  }
  snprintf(args, sizeof args, "time_base=1/%d:sample_rate=%d:sample_fmt=%s:channel_layout=%s",
    d->sample_rate, d->sample_rate, av_get_sample_fmt_name(d->sample_fmt), layout);
  error = open_graph(&chain, "abuffer", args, "abuffersink", "aformat=sample_fmts=fltp");
  if (error < 0) {
    status = fail(error, ALLOO_MEDIA_FAILED, "Preparing the waveform");
    goto done;
  }
  Peaks p = { peaks, count, duration * av_buffersink_get_sample_rate(chain.sink), 0 };
  if (p.total < 1) p.total = 1;
  error = run_chain(&in, &chain, index, 0, INFINITY, (AVRational){ 1, d->sample_rate }, collect_peaks, &p);
  if (error < 0) status = fail(error, ALLOO_MEDIA_DAMAGED, "Reading the audio");
done:
  close_chain(&chain);
  close_input(&in);
  return status;
}
