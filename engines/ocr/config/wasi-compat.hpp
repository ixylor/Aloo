/* Included before every Tesseract source (and src/alloo_ocr.cpp) in the WebAssembly build.
   The engine runs on one thread and reads its language files from memory, and Zig's
   WebAssembly C++ library is built without threads, files or folders. So locks do nothing,
   a "thread" runs its work at once, no path exists and no file opens. */
#ifndef ALLOO_OCR_WASI_COMPAT_HPP
#define ALLOO_OCR_WASI_COMPAT_HPP

#include <chrono>
#include <filesystem>
#include <iosfwd>
#include <istream>
#include <mutex>
#include <streambuf>
#include <string>
#include <system_error>
#include <utility>

_LIBCPP_BEGIN_NAMESPACE_STD

struct mutex {
  constexpr mutex() = default;
  void lock() {}
  void unlock() {}
  bool try_lock() { return true; }
};

class thread {
 public:
  thread() = default;
  template <class Function, class... Args>
  explicit thread(Function&& function, Args&&... args) {
    std::forward<Function>(function)(std::forward<Args>(args)...);
  }
  bool joinable() const { return false; }
  void join() {}
  void detach() {}
};

namespace this_thread {
inline void yield() {}
template <class Rep, class Period>
void sleep_for(const chrono::duration<Rep, Period>&) {}
}  // namespace this_thread

template <class CharT, class Traits>
class basic_ifstream : public basic_istream<CharT, Traits> {
  struct empty_buffer : basic_streambuf<CharT, Traits> {};
  empty_buffer buffer_;

 public:
  basic_ifstream() : basic_istream<CharT, Traits>(&buffer_) { this->setstate(ios_base::failbit); }
  explicit basic_ifstream(const char*, ios_base::openmode = ios_base::in) : basic_ifstream() {}
  explicit basic_ifstream(const string& name, ios_base::openmode mode = ios_base::in)
      : basic_ifstream(name.c_str(), mode) {}
  bool is_open() const { return false; }
  void close() {}
};

_LIBCPP_END_NAMESPACE_STD

_LIBCPP_BEGIN_NAMESPACE_FILESYSTEM

inline bool exists(const path&) { return false; }

inline path canonical(const path&, error_code& error) {
  error = make_error_code(errc::function_not_supported);
  return path();
}


struct directory_entry {
  const filesystem::path& path() const { return path_; }
  filesystem::path path_;
};

// An empty listing: there are no folders.
class recursive_directory_iterator {
 public:
  recursive_directory_iterator() = default;
  recursive_directory_iterator(const filesystem::path&, directory_options) {}
  const directory_entry& operator*() const { return entry_; }
  recursive_directory_iterator& operator++() { return *this; }
  bool operator!=(const recursive_directory_iterator&) const { return false; }

 private:
  directory_entry entry_;
};
inline recursive_directory_iterator begin(recursive_directory_iterator it) { return it; }
inline recursive_directory_iterator end(const recursive_directory_iterator&) { return {}; }

_LIBCPP_END_NAMESPACE_FILESYSTEM

#endif
