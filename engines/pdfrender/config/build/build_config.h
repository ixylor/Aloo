/* Stands in for Chromium's build/build_config.h, which PDFium's sources include: a platform
   with no operating system services (no Windows, Apple, Android or Linux code paths). Used for
   both the WebAssembly build and the native engine tests. */
#ifndef ALLOO_PDFRENDER_BUILD_CONFIG_H
#define ALLOO_PDFRENDER_BUILD_CONFIG_H

#define BUILDFLAG_CAT_INDIRECT(a, b) a##b
#define BUILDFLAG_CAT(a, b) BUILDFLAG_CAT_INDIRECT(a, b)
#define BUILDFLAG(flag) (BUILDFLAG_CAT(BUILDFLAG_INTERNAL_, flag)())

#define BUILDFLAG_INTERNAL_IS_WIN() (0)
#define BUILDFLAG_INTERNAL_IS_APPLE() (0)
#define BUILDFLAG_INTERNAL_IS_MAC() (0)
#define BUILDFLAG_INTERNAL_IS_IOS() (0)
#define BUILDFLAG_INTERNAL_IS_ANDROID() (0)
#define BUILDFLAG_INTERNAL_IS_LINUX() (0)
#define BUILDFLAG_INTERNAL_IS_CHROMEOS() (0)
#define BUILDFLAG_INTERNAL_IS_FUCHSIA() (0)
#define BUILDFLAG_INTERNAL_IS_POSIX() (0)
#define BUILDFLAG_INTERNAL_USE_PARTITION_ALLOC() (0)
#define BUILDFLAG_INTERNAL_USE_PARTITION_ALLOC_AS_MALLOC() (0)
#define BUILDFLAG_INTERNAL_ENABLE_BACKUP_REF_PTR_SUPPORT() (0)
#define BUILDFLAG_INTERNAL_ENABLE_DANGLING_RAW_PTR_CHECKS() (0)
#define BUILDFLAG_INTERNAL_USE_RAW_PTR_ASAN_UNOWNED_IMPL() (0)

#if defined(__wasm__)
#define BUILDFLAG_INTERNAL_HAS_64_BIT_POINTERS() (0)
#define ARCH_CPU_32_BITS 1
#else
#define BUILDFLAG_INTERNAL_HAS_64_BIT_POINTERS() (__SIZEOF_POINTER__ == 8)
#if __SIZEOF_POINTER__ == 8
#define ARCH_CPU_64_BITS 1
#else
#define ARCH_CPU_32_BITS 1
#endif
#endif

#if defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__
#define ARCH_CPU_LITTLE_ENDIAN 1
#else
#error "PDFium is built for little-endian processors only."
#endif

#if __SIZEOF_WCHAR_T__ == 4
#define WCHAR_T_IS_32_BIT 1
#elif __SIZEOF_WCHAR_T__ == 2
#define WCHAR_T_IS_16_BIT 1
#endif

#if defined(__clang__) || defined(__GNUC__)
#define COMPILER_GCC 1
#endif

#endif
