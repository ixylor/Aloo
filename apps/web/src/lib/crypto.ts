const magic = new TextEncoder().encode("ALLOO1");
const saltLength = 16;
const ivLength = 12;
const iterations = 310_000;
const saltOffset = magic.length + 4;
const ivOffset = saltOffset + saltLength;
const headerLength = ivOffset + ivLength;
const tagLength = 16;

export async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, rounds: number, usage: "encrypt" | "decrypt") {
  const baseKey = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds },
    baseKey, { name: "AES-GCM", length: 256 }, false, [usage],
  );
}

export async function encryptBytes(data: Uint8Array, password: string): Promise<Uint8Array<ArrayBuffer>> {
  const plaintext = Uint8Array.from(data);
  const salt = crypto.getRandomValues(new Uint8Array(saltLength));
  const iv = crypto.getRandomValues(new Uint8Array(ivLength));
  const key = await deriveKey(password, salt, iterations, "encrypt");
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: tagLength * 8 }, key, plaintext);
  const output = new Uint8Array(headerLength + sealed.byteLength);
  output.set(magic);
  new DataView(output.buffer).setUint32(magic.length, iterations);
  output.set(salt, saltOffset);
  output.set(iv, ivOffset);
  output.set(new Uint8Array(sealed), headerLength);
  return output;
}

export async function decryptBytes(data: Uint8Array, password: string): Promise<Uint8Array<ArrayBuffer>> {
  if (data.length < headerLength + tagLength || !magic.every((byte, i) => byte === data[i])) {
    throw new Error("This is not an Alloo encrypted file.");
  }
  const sealed = Uint8Array.from(data);
  const rounds = new DataView(sealed.buffer).getUint32(magic.length);
  if (!rounds || rounds > 10_000_000) throw new Error("This file uses an unsupported password setting.");
  const salt = sealed.subarray(saltOffset, ivOffset);
  const iv = sealed.subarray(ivOffset, headerLength);
  const key = await deriveKey(password, salt, rounds, "decrypt");
  try {
    const opened = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, tagLength: tagLength * 8 }, key, sealed.subarray(headerLength),
    );
    return new Uint8Array(opened);
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== "OperationError") throw error;
    throw new Error("The password is incorrect or the file is damaged.", { cause: error });
  }
}

export async function hashHex(algorithm: "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512", data: Uint8Array) {
  const digest = await crypto.subtle.digest(algorithm, Uint8Array.from(data));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
