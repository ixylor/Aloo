import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { decodeImage } from "./image";

serveTasks<{ inspect: File }>(self, {
  async inspect(file, { signal }) {
    const { bitmap, header } = await decodeImage(file, signal);
    bitmap.close();
    return { ...header, bytes: file.size };
  },
});
