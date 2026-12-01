import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AVATAR_SIZE,
  avatarUrl,
  cropSquare,
  dataUrlBinarySize,
  galleryPhotoSrc,
  getAvatarVersion,
  notifyAvatar,
  pickJpegUnderLimit,
  RESUME_PHOTO_INPUT_CAP,
  resumePhotoInputError,
} from "../src/avatarUtils.ts";

test("avatars are normalized to 720x720", () => {
  assert.equal(AVATAR_SIZE, 720);
});

test("cropSquare takes the middle square of a wide image", () => {
  assert.deepEqual(cropSquare(800, 400), { x: 200, y: 0, size: 400 });
});

test("cropSquare takes the middle square of a tall image", () => {
  assert.deepEqual(cropSquare(300, 700), { x: 0, y: 200, size: 300 });
});

test("cropSquare keeps a square image unchanged", () => {
  assert.deepEqual(cropSquare(720, 720), { x: 0, y: 0, size: 720 });
});

test("cropSquare floors fractional and negative dimensions", () => {
  assert.deepEqual(cropSquare(801.9, 400.2), { x: 200, y: 0, size: 400 });
  assert.deepEqual(cropSquare(-10, 50), { x: 0, y: 0, size: 0 });
});

test("avatarUrl builds the public image URL", () => {
  const client = { getUserAvatar: (id) => `http://api/v1/users/${id}/avatar` };
  assert.equal(avatarUrl(client, "usr_a"), "http://api/v1/users/usr_a/avatar");
  assert.equal(
    avatarUrl(client, "usr_a", 1730000000000),
    "http://api/v1/users/usr_a/avatar?v=1730000000000",
  );
});

test("notifyAvatar records a cache-busting version", () => {
  assert.equal(getAvatarVersion("usr_b"), 0);
  notifyAvatar("usr_b", 42);
  assert.equal(getAvatarVersion("usr_b"), 42);
  notifyAvatar("usr_b");
  assert.ok(getAvatarVersion("usr_b") > 42);
});

function jpegDataUrl(bytes) {
  const full = Math.floor(bytes / 3);
  const rem = bytes % 3;
  let payload = "A".repeat(full * 4);
  if (rem === 1) payload += "AQ==";
  if (rem === 2) payload += "AAA=";
  return `data:image/jpeg;base64,${payload}`;
}

test("a phone-sized original is accepted; only a file over 20MB is refused up front", () => {
  assert.equal(resumePhotoInputError({ size: 8 * 1024 * 1024, type: "image/jpeg" }), null);
  assert.equal(resumePhotoInputError({ size: 1024 * 1024 + 1, type: "image/png" }), null);
  assert.equal(
    resumePhotoInputError({ size: RESUME_PHOTO_INPUT_CAP + 1, type: "image/jpeg" }),
    "原图不能超过 20MB",
  );
  assert.equal(resumePhotoInputError({ size: 10, type: "text/plain" }), "请选择 JPG、PNG 或 GIF 图片");
});

test("jpeg quality steps down until the binary output is within 1MB", () => {
  assert.equal(dataUrlBinarySize("data:image/jpeg;base64,YQ=="), 1);
  assert.equal(dataUrlBinarySize(jpegDataUrl(100)), 100);
  const seen = [];
  const url = pickJpegUnderLimit((quality) => {
    seen.push(quality);
    return jpegDataUrl(quality > 0.6 ? 2 * 1024 * 1024 : 100);
  });
  assert.deepEqual(seen, [0.85, 0.8, 0.7, 0.6]);
  assert.equal(dataUrlBinarySize(url), 100);
});

test("a jpeg that stays over 1MB at the lowest quality is rejected", () => {
  assert.throws(() => pickJpegUnderLimit(() => jpegDataUrl(2 * 1024 * 1024)), /单张照片不能超过 1MB/);
});

test("gallery preview prefers the local data URL and never a root-relative path", () => {
  const local = "data:image/jpeg;base64,YQ==";
  const absolute = "http://127.0.0.1:8891/v1/users/usr_a/resume-photos/rph_1";
  assert.equal(galleryPhotoSrc(local, absolute), local);
  assert.equal(galleryPhotoSrc(undefined, absolute), absolute);
  assert.equal(galleryPhotoSrc(undefined, "/v1/users/usr_a/resume-photos/rph_1"), "");
  assert.equal(galleryPhotoSrc("", absolute), absolute);
});
