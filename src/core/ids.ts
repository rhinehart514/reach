import { randomBytes, createHash } from "node:crypto";

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

/** Sortable, prefix-typed ids: pub_<time><random>. The prefix tells a reader what kind of object it is. */
export function newId(prefix: string): string {
  let t = Date.now();
  let time = "";
  for (let i = 0; i < 9; i++) {
    time = ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes = randomBytes(8);
  let rand = "";
  for (const b of bytes) rand += ALPHABET[b % 32];
  return `${prefix}_${time}${rand}`;
}

export function hash(value: unknown): string {
  return createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
}

export function newToken(): string {
  return `rk_${randomBytes(24).toString("base64url")}`;
}

export function shortCode(): string {
  const bytes = randomBytes(7);
  let s = "";
  for (const b of bytes) s += ALPHABET[b % 32];
  return s;
}
