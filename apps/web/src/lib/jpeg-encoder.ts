export function chooseJpegEncoder(targetBytes: number, width: number, height: number) {
  return targetBytes / (width * height) < 0.02 ? "mozjpeg" : "browser";
}
