import { base64Encode, bytesToBase64, decodeBase64Text } from "../../lib/text";

export const compute = ([text]: string[], { decode }: { decode: boolean }) => decode ? decodeBase64Text(text) : base64Encode(text);

export function fileToBase64(bytes: Uint8Array, type: string, dataUrl: boolean) {
  const encoded = bytesToBase64(bytes);
  return dataUrl ? `data:${type || "application/octet-stream"};base64,${encoded}` : encoded;
}
