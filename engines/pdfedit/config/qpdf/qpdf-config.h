/* Hand-written build settings for qpdf, in place of the file its CMake build writes. */
#ifndef ALLOO_QPDF_CONFIG_H
#define ALLOO_QPDF_CONFIG_H

/* Only qpdf's own crypto code is built. */
#define DEFAULT_CRYPTO "native"
#define USE_CRYPTO_NATIVE 1

/* Pages are copied, never encrypted, so no secure random source is needed. */
#define USE_INSECURE_RANDOM 1
#define SKIP_OS_SECURE_RANDOM 1

#define HAVE_INTTYPES_H 1
#define HAVE_STDINT_H 1

#if !defined(_WIN32)
#define HAVE_LOCALTIME_R 1
#define HAVE_RANDOM 1
#endif

#if defined(__wasm32__)
#define SIZEOF_SIZE_T 4
#else
#define SIZEOF_SIZE_T 8
#endif

#endif
