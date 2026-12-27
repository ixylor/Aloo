// PDFium's platform layer for a sandbox with no files and no installed fonts: PDFs come from
// memory, and text in fonts a PDF does not carry is drawn with PDFium's built-in standard fonts.
#include <memory>

#include "core/fxcrt/fileaccess_iface.h"
#include "core/fxcrt/fx_folder.h"
#include "core/fxge/cfx_gemodule.h"
#include "core/fxge/systemfontinfo_iface.h"

namespace {

class SandboxPlatform final : public CFX_GEModule::PlatformIface {
 public:
  void Init() override {}
  void Terminate() override {}
  std::unique_ptr<SystemFontInfoIface> CreateDefaultSystemFontInfo() override { return nullptr; }
};

}  // namespace

// static
std::unique_ptr<CFX_GEModule::PlatformIface> CFX_GEModule::PlatformIface::Create() {
  return std::make_unique<SandboxPlatform>();
}

// static
std::unique_ptr<FileAccessIface> FileAccessIface::Create() {
  return nullptr;
}

// static
std::unique_ptr<FX_Folder> FX_Folder::OpenFolder(const ByteString& /*path*/) {
  return nullptr;
}
