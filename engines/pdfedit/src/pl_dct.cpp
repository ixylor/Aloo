// Stands in for qpdf's JPEG pipeline. Alloo copies JPEG images inside PDFs as they are, so
// libjpeg is not built; anything that asks to decode or encode one gets a clear error.
#include <qpdf/Pl_DCT.hh>

#include <stdexcept>

class Pl_DCT::Members
{
};

Pl_DCT::Pl_DCT(char const* identifier, Pipeline* next) :
    Pipeline(identifier, next)
{
}

Pl_DCT::Pl_DCT(
    char const* identifier,
    Pipeline* next,
    JDIMENSION,
    JDIMENSION,
    int,
    J_COLOR_SPACE,
    CompressConfig*) :
    Pipeline(identifier, next)
{
}

Pl_DCT::~Pl_DCT() = default;

void
Pl_DCT::setMemoryLimit(long)
{
}

void
Pl_DCT::setScanLimit(int)
{
}

void
Pl_DCT::setThrowOnCorruptData(bool)
{
}

std::unique_ptr<Pl_DCT::CompressConfig>
Pl_DCT::make_compress_config(std::function<void(jpeg_compress_struct*)>)
{
    throw std::runtime_error("JPEG images are not re-encoded here");
}

void
Pl_DCT::write(unsigned char const*, size_t)
{
    throw std::runtime_error("JPEG images are not decoded here");
}

void
Pl_DCT::finish()
{
    throw std::runtime_error("JPEG images are not decoded here");
}

void
Pl_DCT::compress(void*)
{
}

void
Pl_DCT::decompress(void*)
{
}
