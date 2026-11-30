import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

/** Time-sortable identifier: 10 chars of base32 time + 12 random chars. */
export function newId(prefix?: string): string {
  let time = Date.now();
  let head = "";
  for (let i = 0; i < 10; i++) {
    head = ALPHABET[time % 32] + head;
    time = Math.floor(time / 32);
  }
  const bytes = randomBytes(12);
  let tail = "";
  for (const byte of bytes) tail += ALPHABET[byte % 32];
  return prefix ? `${prefix}_${head}${tail}` : `${head}${tail}`;
}

export function shortId(id: string): string {
  return id.replace(/^[a-z]+_/, "").slice(-6);
}

export function requestId(): string {
  return randomBytes(6).toString("hex");
}
