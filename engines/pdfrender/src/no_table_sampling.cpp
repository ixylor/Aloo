// Abseil's hash tables can sample themselves for profiling; that is off in this build (as in
// any build that does not ask for it), so the sampler, which needs Abseil's threads and clocks,
// is replaced by one that never samples.
#include <stddef.h>
#include <stdint.h>

#include "absl/container/internal/hashtablez_sampler.h"

namespace absl {
ABSL_NAMESPACE_BEGIN
namespace container_internal {

HashtablezInfoHandle ForcedTrySample(size_t, size_t, size_t, uint16_t) {
  return HashtablezInfoHandle(nullptr);
}

}  // namespace container_internal
ABSL_NAMESPACE_END
}  // namespace absl
