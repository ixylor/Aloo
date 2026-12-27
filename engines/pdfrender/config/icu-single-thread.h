/* Included before ICU's sources in the WebAssembly build. The engine runs on one thread and
   Zig's WebAssembly C++ library is built without threads, so ICU's locks do nothing. */
#ifndef ALLOO_ICU_SINGLE_THREAD_H
#define ALLOO_ICU_SINGLE_THREAD_H

#include <mutex>
#include <condition_variable>

namespace std {
struct mutex {
  constexpr mutex() = default;
  void lock() {}
  void unlock() {}
  bool try_lock() { return true; }
};
struct condition_variable {
  void notify_all() {}
  void notify_one() {}
  template <class Lock> void wait(Lock&) {}
  template <class Lock, class Predicate> void wait(Lock&, Predicate) {}
};
}  // namespace std

#endif
