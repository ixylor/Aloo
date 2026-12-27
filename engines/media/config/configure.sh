#!/bin/sh
# Regenerates the FFmpeg configuration headers in this folder (config.h, config_components.h,
# components.mak and the component lists). The normal build does not run this: it uses the
# files committed here. Run it again only after changing the FFmpeg version or the flags below.
#
#   sh engines/media/config/configure.sh <ffmpeg source folder> <zig executable>
#
# Needs a POSIX shell (on Windows, Git Bash) and Zig 0.17.1.
set -eu

SRC=$(cd "$1" && pwd)
ZIG=$2
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d "${TMPDIR:-/tmp}/alloo-ffmpeg-XXXXXX")
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin" "$WORK/tmp" "$WORK/out"

# Small wrappers so configure sees ordinary tool names.
printf '#!/bin/sh\nexec "%s" cc -target wasm32-wasi "$@"\n' "$ZIG" > "$WORK/bin/cc"
printf '#!/bin/sh\nexec "%s" cc "$@"\n' "$ZIG" > "$WORK/bin/hostcc"
printf '#!/bin/sh\nexec "%s" ar "$@"\n' "$ZIG" > "$WORK/bin/ar"
printf '#!/bin/sh\nexec "%s" ranlib "$@"\n' "$ZIG" > "$WORK/bin/ranlib"
chmod +x "$WORK/bin/"*

# LGPL only: no --enable-gpl, no --enable-nonfree, no external libraries.
FLAGS="--enable-cross-compile --target-os=none --arch=wasm32
  --disable-everything --disable-autodetect --disable-programs --disable-doc
  --disable-network --disable-asm --disable-pthreads --disable-w32threads --disable-os2threads
  --disable-avdevice --disable-debug --disable-runtime-cpudetect --enable-small
  --disable-iconv --disable-zlib --disable-bzlib --disable-lzma
  --enable-avcodec --enable-avformat --enable-avfilter --enable-swscale --enable-swresample
  --enable-demuxer=mov,matroska,avi,mp3,wav,ogg,flac,aac,gif
  --enable-muxer=gif,wav,flac,ogg,opus,adts,ipod,mp4,mov,matroska,webm,mp3
  --enable-decoder=h264,hevc,vp8,vp9,mpeg4,mjpeg,gif,aac,mp3,mp3float,opus,vorbis,flac,alac,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s32le,pcm_f32le,pcm_f64le,pcm_u8,pcm_alaw,pcm_mulaw
  --enable-encoder=gif,aac,flac,pcm_s16le,opus
  --enable-parser=h264,hevc,vp8,vp9,mpeg4video,mjpeg,gif,aac,mpegaudio,opus,vorbis,flac
  --enable-bsf=aac_adtstoasc,vp9_superframe_split
  --enable-filter=buffer,buffersink,abuffer,abuffersink,format,aformat,null,anull,split,scale,fps,palettegen,paletteuse,trim,atrim,aresample,volume,loudnorm,setpts,asetpts,atempo,crop,transpose,afade"

cd "$WORK/out"
# shellcheck disable=SC2086
TMPDIR="$WORK/tmp" "$SRC/configure" $FLAGS \
  --cc="$WORK/bin/cc" --host-cc="$WORK/bin/hostcc" --ar="$WORK/bin/ar" \
  --ranlib="$WORK/bin/ranlib" --nm=true --pkg-config=false > "$WORK/configure.log"

# Library features both builds (WebAssembly and the native tests) can rely on; the rest need
# libc parts that WASI only emulates or that are only used by the command-line programs.
FLAT=$(echo $FLAGS)
sed -e "s|^#define FFMPEG_CONFIGURATION .*|#define FFMPEG_CONFIGURATION \"$FLAT\"|" \
    -e "s|^#define CC_IDENT .*|#define CC_IDENT \"zig cc\"|" \
    -e 's/^#define \(HAVE_MMAP\|HAVE_GETRUSAGE\|HAVE_ISATTY\|HAVE_TERMIOS_H\) 1$/#define \1 0/' \
    config.h > "$HERE/config.h"
cp config_components.h "$HERE/config_components.h"
mkdir -p "$HERE/libavutil" "$HERE/libavcodec" "$HERE/libavformat" "$HERE/libavfilter"
cp libavutil/avconfig.h "$HERE/libavutil/"
printf '/* Written by configure.sh; do not edit. */\n#ifndef AVUTIL_FFVERSION_H\n#define AVUTIL_FFVERSION_H\n#define FFMPEG_VERSION "%s"\n#endif /* AVUTIL_FFVERSION_H */\n' "$(cat "$SRC/RELEASE")" > "$HERE/libavutil/ffversion.h"
cp libavcodec/codec_list.c libavcodec/parser_list.c libavcodec/bsf_list.c "$HERE/libavcodec/"
cp libavformat/demuxer_list.c libavformat/muxer_list.c libavformat/protocol_list.c "$HERE/libavformat/"
cp libavfilter/filter_list.c "$HERE/libavfilter/"
# A plain first line in each copied file instead of FFmpeg's own banner.
for file in config.h config_components.h libavutil/avconfig.h; do
  sed -i '1s|^/\*.*\*/$|/* Written by FFmpeg'"'"'s configure through configure.sh; do not edit. */|' "$HERE/$file"
done
# Only the switches that decide which source files are compiled (no local paths).
grep -E '^!?(CONFIG|HAVE|ARCH)_[A-Z0-9_]+=yes$' ffbuild/config.mak > "$HERE/components.mak"
echo "FFmpeg configuration written to $HERE"
