import type { TaskGameClient } from "taskgame-client";

/** Every uploaded avatar is normalized to this square size. */
export const AVATAR_SIZE = 720;

export interface CropRect {
  x: number;
  y: number;
  size: number;
}

/** Middle square of a source image, used by both the browser preview and the server. */
export function cropSquare(width: number, height: number): CropRect {
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  const size = Math.min(w, h);
  if (size <= 0) return { x: 0, y: 0, size: 0 };
  return {
    x: Math.floor((w - size) / 2),
    y: Math.floor((h - size) / 2),
    size,
  };
}

/**
 * Read an image File and produce a 720x720 JPEG data URL with a centre crop.
 * The preview shown in Settings is therefore exactly what the server stores.
 */
export async function fileToAvatarDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("请选择 JPG、PNG 或 GIF 图片");
  }
  const objectUrl = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = objectUrl;
    await img.decode();
  } catch {
    throw new Error("这张图片无法解码，请换一张");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  if (!width || !height) {
    throw new Error("图片尺寸无效");
  }
  const rect = cropSquare(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("当前浏览器不支持图片裁剪");
  }
  // JPEG has no alpha: composite transparent PNG/GIF pixels over white.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, rect.x, rect.y, rect.size, rect.size, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  return canvas.toDataURL("image/jpeg", 0.88);
}

/** Longest edge kept for a resume gallery photo, matching the server. */
export const RESUME_PHOTO_MAX_EDGE = 1600;

/** Stored JPEG must be at most 1 MiB. The original file may be larger. */
export const RESUME_PHOTO_MAX_BYTES = 1024 * 1024;

/** Skip decoding files so large the browser would hang. */
export const RESUME_PHOTO_INPUT_CAP = 20 * 1024 * 1024;

/** JPEG qualities tried until the binary output is within RESUME_PHOTO_MAX_BYTES. */
export const RESUME_PHOTO_QUALITIES = [0.85, 0.8, 0.7, 0.6, 0.5];

/** Reject a non-image or an original file over the safety cap. Size of a normal photo is not checked here. */
export function resumePhotoInputError(file: { size: number; type: string }): string | null {
  if (!file.type.startsWith("image/")) return "请选择 JPG、PNG 或 GIF 图片";
  if (file.size > RESUME_PHOTO_INPUT_CAP) return "原图不能超过 20MB";
  return null;
}

/**
 * Owner preview may use the JPEG data URL just uploaded. Everyone else uses the
 * absolute API URL. A root-relative photo.url is not a valid img src on the Vite origin.
 */
export function galleryPhotoSrc(local: string | undefined, absolute: string | undefined): string {
  if (local) return local;
  if (absolute && /^https?:\/\//.test(absolute)) return absolute;
  return "";
}

/** Decoded byte length of a base64 data URL payload. */
export function dataUrlBinarySize(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  const payload = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return Math.floor((payload.length * 3) / 4) - padding;
}

/**
 * Encode a JPEG data URL, lowering quality until the binary JPEG is at most 1 MiB.
 * `encode` is called with qualities 0.85, 0.8, 0.7, 0.6, then 0.5.
 */
export function pickJpegUnderLimit(encode: (quality: number) => string): string {
  for (const quality of RESUME_PHOTO_QUALITIES) {
    const encoded = encode(quality);
    if (dataUrlBinarySize(encoded) <= RESUME_PHOTO_MAX_BYTES) return encoded;
  }
  throw new Error("单张照片不能超过 1MB");
}

/**
 * Read an image File and produce a JPEG data URL that keeps the aspect ratio
 * and shrinks the longest edge to 1600. The binary JPEG is at most 1 MiB.
 */
export async function fileToResumePhotoDataUrl(file: File): Promise<string> {
  const rejected = resumePhotoInputError(file);
  if (rejected) throw new Error(rejected);
  const objectUrl = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = objectUrl;
    await img.decode();
  } catch {
    throw new Error("这张图片无法解码，请换一张");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  if (!width || !height) throw new Error("图片尺寸无效");
  const long = Math.max(width, height);
  const scale = long > RESUME_PHOTO_MAX_EDGE ? RESUME_PHOTO_MAX_EDGE / long : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前浏览器不支持图片处理");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return pickJpegUnderLimit((quality) => canvas.toDataURL("image/jpeg", quality));
}

const AVATAR_EVENT = "taskgame-avatar";
const AVATAR_CHANNEL = "taskgame-avatar";
const versions = new Map<string, number>();
let channel: BroadcastChannel | null = null;

function avatarChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (!channel) channel = new BroadcastChannel(AVATAR_CHANNEL);
  return channel;
}

/** Tell every open tab (and this one) to reload a user's avatar image. */
export function notifyAvatar(userId: string, version = Date.now()): void {
  if (!userId) return;
  versions.set(userId, version);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AVATAR_EVENT, { detail: { userId, version } }));
  }
  avatarChannel()?.postMessage({ userId, version });
}

export function getAvatarVersion(userId: string): number {
  return versions.get(userId) ?? 0;
}

/** Subscribe to avatar updates. Returns an unsubscribe function. */
export function subscribeAvatar(listener: (userId: string, version: number) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onLocal = (event: Event) => {
    const detail = (event as CustomEvent<{ userId: string; version: number }>).detail;
    if (detail?.userId && typeof detail.version === "number") {
      listener(detail.userId, detail.version);
    }
  };
  const ch = avatarChannel();
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { userId?: string; version?: number } | null;
    if (data?.userId && typeof data.version === "number") {
      listener(data.userId, data.version);
    }
  };
  window.addEventListener(AVATAR_EVENT, onLocal);
  ch?.addEventListener("message", onMessage);
  return () => {
    window.removeEventListener(AVATAR_EVENT, onLocal);
    ch?.removeEventListener("message", onMessage);
  };
}

/** Public avatar URL for an `<img src>`; `version` forces a reload after upload. */
export function avatarUrl(client: TaskGameClient, userId: string, version = 0): string {
  const base = client.getUserAvatar(userId);
  return version > 0 ? `${base}?v=${version}` : base;
}
