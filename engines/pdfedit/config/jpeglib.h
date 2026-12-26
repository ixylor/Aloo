/*
 * The few libjpeg names qpdf's headers mention. JPEG images are copied as they are and never
 * decoded, so libjpeg itself is not built (see src/pl_dct.cpp).
 */
#ifndef ALLOO_JPEGLIB_STANDIN_H
#define ALLOO_JPEGLIB_STANDIN_H

typedef unsigned int JDIMENSION;

typedef enum {
  JCS_UNKNOWN,
  JCS_GRAYSCALE,
  JCS_RGB,
  JCS_YCbCr,
  JCS_CMYK,
  JCS_YCCK
} J_COLOR_SPACE;

struct jpeg_compress_struct;

#endif
