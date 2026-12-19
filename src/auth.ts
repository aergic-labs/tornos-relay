const encoder = new TextEncoder();

export function hex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

export function unhex(value: string): Uint8Array {
  const out = new Uint8Array(Math.floor(value.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64Url(buf);
}

export function randomHex(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return hex(buf);
}

export async function sha256Bytes(input: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", encoder.encode(input));
}

export async function sha256Hex(input: string): Promise<string> {
  return hex(new Uint8Array(await sha256Bytes(input)));
}

type TimingSafeSubtle = SubtleCrypto & { timingSafeEqual(a: ArrayBuffer, b: ArrayBuffer): boolean };

// Hash both sides first so the compared buffers are always equal length.
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  return (crypto.subtle as TimingSafeSubtle).timingSafeEqual(da, db);
}

async function hmacKey(secretKeyHex: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", unhex(secretKeyHex), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

// Cookie shape: <expiresAt>.<base64url(HMAC-SHA256(secret, expiresAt))>
export async function signSessionCookie(secretKeyHex: string, expiresAt: number): Promise<string> {
  const key = await hmacKey(secretKeyHex);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(String(expiresAt)));
  return `${expiresAt}.${base64Url(new Uint8Array(sig))}`;
}

export async function verifySessionCookie(secretKeyHex: string, cookieValue: string): Promise<boolean> {
  const sep = cookieValue.indexOf(".");
  if (sep <= 0 || sep === cookieValue.length - 1) return false;
  const expiresRaw = cookieValue.slice(0, sep);
  if (!/^\d+$/.test(expiresRaw)) return false;
  const expiresAt = Number(expiresRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
  const expected = await signSessionCookie(secretKeyHex, expiresAt);
  return constantTimeEqual(expected, cookieValue);
}

export function parseCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

/** Validates and imports a raw 32-byte base64url Ed25519 public key. */
export async function importEd25519PublicKey(pubkeyB64: string): Promise<CryptoKey | null> {
  try {
    const raw = fromBase64Url(pubkeyB64.trim());
    if (raw.byteLength !== 32) return null;
    return await crypto.subtle.importKey("raw", raw, "Ed25519", false, ["verify"]);
  } catch {
    return null;
  }
}

export async function verifyEd25519(
  pubkeyB64: string,
  message: string,
  signatureB64: string,
): Promise<boolean> {
  try {
    const key = await importEd25519PublicKey(pubkeyB64);
    if (!key) return false;
    const sig = fromBase64Url(signatureB64.trim());
    if (sig.byteLength !== 64) return false;
    return await crypto.subtle.verify("Ed25519", key, sig, encoder.encode(message));
  } catch {
    return false;
  }
}
