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

const pendingKeys = new Map<string, Promise<StoredSigningKey | null>>();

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

type SigningKeyClient = {
  putMySigningKey(body: { alg: "Ed25519"; public_key: string }): Promise<unknown>;
};

/**
 * Make sure this browser has a private key for userId.
 * Missing local storage (new browser, cleared site data, reinstall) generates
 * a fresh pair and registers only the public key. An existing local key is left
 * as-is so opening the site does not replace another browser's registered key.
 */
export function ensureSigningKey(client: SigningKeyClient, userId: string): Promise<StoredSigningKey | null> {
  if (!userId) return Promise.resolve(null);
  const running = pendingKeys.get(userId);
  if (running) return running;
  const job = provisionSigningKey(client, userId).finally(() => {
    pendingKeys.delete(userId);
  });
  pendingKeys.set(userId, job);
  return job;
}

async function provisionSigningKey(client: SigningKeyClient, userId: string): Promise<StoredSigningKey | null> {
  const existing = loadSigningKey(userId);
  if (existing) return existing;
  if (!(await ed25519Available())) return null;
  const created = await generateSigningKey(userId);
  await client.putMySigningKey({ alg: "Ed25519", public_key: created.public_key });
  return created;
}

/**
 * Register this browser's public key immediately before a signature so the
 * server snapshots the key that actually signs. Older entries keep the public
 * key stored with their own signatures.
 */
export async function bindSigningKeyForSign(client: SigningKeyClient, userId: string): Promise<StoredSigningKey> {
  const key = await ensureSigningKey(client, userId);
  if (!key) throw new Error("当前浏览器不能签名。");
  await client.putMySigningKey({ alg: "Ed25519", public_key: key.public_key });
  return key;
}

async function privateKey(stored: StoredSigningKey): Promise<CryptoKey> {
  return crypto.subtle.importKey("pkcs8", b64ToBytes(stored.private_key_pkcs8), ed25519(), false, ["sign"]);
}

export async function signPayload(userId: string, payload: string): Promise<string> {
  const stored = loadSigningKey(userId);
  if (!stored) throw new Error("这台浏览器还没有签名密钥。");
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

