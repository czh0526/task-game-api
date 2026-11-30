/**
 * Ed25519 resume signatures. The private key stays in this browser.
 * The server only stores the public key and the signature the employer submits.
 *
 * Canonical UTF-8 layout matches internal/resume.Canonical:
 * a version line, then each field as name, decimal byte length, and raw bytes.
 */

const STORAGE_PREFIX = "taskgame.signingKey.v1:";

export interface ResumeCanon {
  entry_id: string;
  worker_user_id: string;
  role: string;
  employer_user_id: string;
  employer_name: string;
  start: string;
  end: string;
  description: string;
  signer_user_id: string;
}

export interface StoredSigningKey {
  v: 1;
  alg: "Ed25519";
  user_id: string;
  public_key: string;
  private_key_pkcs8: string;
}

const FIELDS: Array<keyof ResumeCanon> = [
  "entry_id",
  "worker_user_id",
  "role",
  "employer_user_id",
  "employer_name",
  "start",
  "end",
  "description",
  "signer_user_id",
];

export function canonicalResume(body: ResumeCanon): string {
  const enc = new TextEncoder();
  let out = "taskgame.resume.v1\n";
  for (const name of FIELDS) {
    const value = body[name] ?? "";
    out += `${name}\n${enc.encode(value).length}\n${value}\n`;
  }
  return out;
}

export function bytesToB64(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

export function b64ToBytes(value: string): ArrayBuffer {
  const text = atob(value);
  const out = new ArrayBuffer(text.length);
  const view = new Uint8Array(out);
  for (let i = 0; i < text.length; i += 1) view[i] = text.charCodeAt(i);
  return out;
}

function ed25519(): AlgorithmIdentifier {
  return { name: "Ed25519" } as AlgorithmIdentifier;
}

export async function ed25519Available(): Promise<boolean> {
  if (!globalThis.crypto?.subtle) return false;
  try {
    await crypto.subtle.generateKey(ed25519(), false, ["sign"]);
    return true;
  } catch {
    return false;
  }
}

export function loadSigningKey(userId: string): StoredSigningKey | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + userId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSigningKey;
    if (parsed?.v !== 1 || parsed.alg !== "Ed25519" || parsed.user_id !== userId) return null;
    if (!parsed.public_key || !parsed.private_key_pkcs8) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSigningKey(key: StoredSigningKey): void {
  localStorage.setItem(STORAGE_PREFIX + key.user_id, JSON.stringify(key));
}

export function clearSigningKey(userId: string): void {
  localStorage.removeItem(STORAGE_PREFIX + userId);
}

export async function generateSigningKey(userId: string): Promise<StoredSigningKey> {
  const pair = (await crypto.subtle.generateKey(ed25519(), true, ["sign"])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const stored: StoredSigningKey = {
    v: 1,
    alg: "Ed25519",
    user_id: userId,
    public_key: bytesToB64(pub),
    private_key_pkcs8: bytesToB64(pkcs8),
  };
  saveSigningKey(stored);
  return stored;
}

export async function importSigningKey(userId: string, fileText: string): Promise<StoredSigningKey> {
  const parsed = JSON.parse(fileText) as StoredSigningKey;
  if (parsed?.v !== 1 || parsed.alg !== "Ed25519" || !parsed.public_key || !parsed.private_key_pkcs8) {
    throw new Error("备份文件不是本站的 Ed25519 签名密钥。");
  }
  if (parsed.user_id && parsed.user_id !== userId) {
    throw new Error("这份备份属于另一个账号。");
  }
  const stored: StoredSigningKey = { ...parsed, user_id: userId };
  await crypto.subtle.importKey("pkcs8", b64ToBytes(stored.private_key_pkcs8), ed25519(), false, ["sign"]);
  saveSigningKey(stored);
  return stored;
}

async function privateKey(stored: StoredSigningKey): Promise<CryptoKey> {
  return crypto.subtle.importKey("pkcs8", b64ToBytes(stored.private_key_pkcs8), ed25519(), false, ["sign"]);
}

export async function signPayload(userId: string, payload: string): Promise<string> {
  const stored = loadSigningKey(userId);
  if (!stored) throw new Error("这台浏览器还没有签名密钥。请先生成或导入。");
  const key = await privateKey(stored);
  const sig = new Uint8Array(await crypto.subtle.sign(ed25519(), key, new TextEncoder().encode(payload)));
  return bytesToB64(sig);
}

export async function verifyPayload(publicKeyB64: string, payload: string, signatureB64: string): Promise<boolean> {
  if (!publicKeyB64 || !signatureB64) return false;
  try {
    const key = await crypto.subtle.importKey("raw", b64ToBytes(publicKeyB64), ed25519(), false, ["verify"]);
    return crypto.subtle.verify(ed25519(), key, b64ToBytes(signatureB64), new TextEncoder().encode(payload));
  } catch {
    return false;
  }
}

export function downloadKeyBackup(key: StoredSigningKey): void {
  const blob = new Blob([JSON.stringify(key, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `家政签名密钥-${key.user_id}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
