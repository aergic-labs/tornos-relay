import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

const encoder = new TextEncoder();
const HYBRID_PUBKEY_PREFIX = "ed25519-mldsa65:";
const MLDSA65_PUB_LEN = 1952;
const MLDSA65_SIG_LEN = 3309;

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

/** Validates a hybrid `ed25519-mldsa65:<ed32B>.<pq1952B>` public key. */
export async function parseHybridPublicKey(
  pubkey: string,
): Promise<{ edKey: CryptoKey; pqPub: Uint8Array } | null> {
  try {
    const trimmed = pubkey.trim();
    if (!trimmed.startsWith(HYBRID_PUBKEY_PREFIX)) return null;
    const rest = trimmed.slice(HYBRID_PUBKEY_PREFIX.length);
    const dot = rest.indexOf(".");
    if (dot <= 0 || dot === rest.length - 1) return null;
    const edRaw = fromBase64Url(rest.slice(0, dot));
    const pqPub = fromBase64Url(rest.slice(dot + 1));
    if (edRaw.byteLength !== 32 || pqPub.byteLength !== MLDSA65_PUB_LEN) return null;
    const edKey = await crypto.subtle.importKey("raw", edRaw, "Ed25519", false, ["verify"]);
    return { edKey, pqPub };
  } catch {
    return null;
  }
}

/** Requires BOTH Ed25519 and ML-DSA-65 signatures to verify. */
export async function verifyHybridSignature(
  pubkey: string,
  message: string,
  signature: string,
): Promise<boolean> {
  try {
    const parsed = await parseHybridPublicKey(pubkey);
    if (!parsed) return false;
    const trimmed = signature.trim();
    const dot = trimmed.indexOf(".");
    if (dot <= 0 || dot === trimmed.length - 1) return false;
    const edSig = fromBase64Url(trimmed.slice(0, dot));
    const pqSig = fromBase64Url(trimmed.slice(dot + 1));
    if (edSig.byteLength !== 64 || pqSig.byteLength !== MLDSA65_SIG_LEN) return false;
    const msgBytes = encoder.encode(message);
    const edOk = await crypto.subtle.verify("Ed25519", parsed.edKey, edSig, msgBytes);
    if (!edOk) return false;
    return ml_dsa65.verify(pqSig, msgBytes, parsed.pqPub);
  } catch {
    return false;
  }
}
