import { serveText } from "../shared/text-worker";
import { compute, fileToBase64 } from "./compute";

serveText(compute, {
  file: async ({ file, dataUrl }: { file: File; dataUrl: boolean }) => fileToBase64(new Uint8Array(await file.arrayBuffer()), file.type, dataUrl),
});
