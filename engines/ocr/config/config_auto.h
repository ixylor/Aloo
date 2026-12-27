/* Build settings for Leptonica and Tesseract in the text reader (both read this file through
   HAVE_CONFIG_H). Pictures come in as raw pixels, so no image file libraries are used. */
#ifndef ALLOO_OCR_CONFIG_AUTO_H
#define ALLOO_OCR_CONFIG_AUTO_H

#define HAVE_LIBGIF 0
#define HAVE_LIBUNGIF 0
#define HAVE_LIBJPEG 0
#define HAVE_LIBJP2K 0
#define HAVE_LIBPNG 0
#define HAVE_LIBTIFF 0
#define HAVE_LIBWEBP 0
#define HAVE_LIBWEBP_ANIM 0
#define HAVE_LIBZ 0
#define HAVE_FMEMOPEN 0
#define HAVE_FSTATAT 0
#define HAVE_DIRFD 0
#define HAVE_STDLIB_H 1

/* Tesseract: single-precision floats in the line reader. */
#define FAST_FLOAT 1

#endif
