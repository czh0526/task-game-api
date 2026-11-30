import { useState } from "react";
import type { ResumeEntry, ResumePhoto, WorkerProfile } from "taskgame-client";
import { fileToResumePhotoDataUrl } from "./avatarUtils";
import { useApp } from "./context";
import { personLabel } from "./person";
import { canonicalResume, verifyPayload } from "./resumeCrypto";
import { Button } from "./ui";

export const RESUME_PHOTO_LIMIT = 5;

export function PhotoGallery({
  userId,
  photos,
  editable = false,
  onChanged,
  onError,
}: {
  userId: string;
  photos: ResumePhoto[];
  editable?: boolean;
  onChanged?: () => Promise<void> | void;
  onError?: (message: string) => void;
}) {
  const { client } = useApp();
  const [busy, setBusy] = useState(false);
  const items = photos ?? [];

  async function upload(files: FileList | null) {
    if (!client || !files?.length) return;
    setBusy(true);
    try {
      let room = RESUME_PHOTO_LIMIT - items.length;
      for (const file of files) {
        if (room <= 0) {
          onError?.("最多 5 张履历照片");
          break;
        }
        const image = await fileToResumePhotoDataUrl(file);
        await client.createResumePhoto({ image });
        room -= 1;
      }
      await onChanged?.();
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "照片上传失败");
    } finally {
      setBusy(false);
    }
  }

  async function remove(photoId: string) {
    if (!client) return;
    setBusy(true);
    try {
      await client.deleteResumePhoto(photoId);
      await onChanged?.();
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "删除照片失败");
    } finally {
      setBusy(false);
    }
  }

  async function move(index: number, delta: number) {
    if (!client) return;
    const next = index + delta;
    if (next < 0 || next >= items.length) return;
    const ids = items.map((photo) => photo.id);
    const [picked] = ids.splice(index, 1);
    ids.splice(next, 0, picked);
    setBusy(true);
    try {
      await client.reorderResumePhotos({ photo_ids: ids });
      await onChanged?.();
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "调整顺序失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="photo-gallery">
      {items.length === 0 ? <p className="hint">还没有履历照片。</p> : null}
      <ul className="photo-list">
        {items.map((photo, index) => (
          <li key={photo.id}>
            <img src={client ? client.getResumePhoto(userId, photo.id) : photo.url} alt={`履历照片 ${index + 1}`} />
            {editable ? (
              <div className="photo-actions">
                <Button type="button" kind="ghost" disabled={busy || index === 0} onClick={() => void move(index, -1)}>
                  上移
                </Button>
                <Button type="button" kind="ghost" disabled={busy || index === items.length - 1} onClick={() => void move(index, 1)}>
                  下移
                </Button>
                <Button type="button" kind="danger" disabled={busy} onClick={() => void remove(photo.id)}>
                  删除
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {editable ? (
        <label className="btn secondary">
          添加照片
          <input
            type="file"
            accept="image/jpeg,image/png,image/gif"
            multiple
            hidden
            disabled={busy || items.length >= RESUME_PHOTO_LIMIT}
            onChange={(event) => {
              const files = event.target.files;
              event.target.value = "";
              void upload(files);
            }}
          />
        </label>
      ) : null}
    </div>
  );
}

export function PersonalFacts({ profile, empty }: { profile: WorkerProfile; empty: string }) {
  const rows: Array<[string, string]> = [
    ["姓名", profile.legal_name],
    ["性别", profile.gender],
    ["年龄", profile.age > 0 ? `${profile.age} 岁` : ""],
    ["户口所在地", profile.hukou],
    ["身份证号", profile.id_number],
    ["联系方式", profile.contact],
    ["个人介绍", profile.introduction],
    ["特长说明", profile.specialty],
    ["其它补充", profile.extra],
  ].filter((row): row is [string, string] => Boolean(row[1]));
  if (rows.length === 0) return <p className="hint">{empty}</p>;
  return (
    <dl className="resume-facts">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function VerifyBadge({ status }: { status: string }) {
  if (status === "verified") return <span className="verify-badge ok">已核验</span>;
  return <span className="verify-badge">未核验</span>;
}

export function signerLabel(entry: ResumeEntry): string {
  const verification = entry.verification;
  if (!verification?.signer_user_id) return "";
  return personLabel(verification.signer_nickname, verification.signer_user_id);
}

/** Rebuild the canonical message from the fields currently on the entry. */
export function canonicalFromEntry(entry: ResumeEntry): string {
  return canonicalResume({
    entry_id: entry.id,
    worker_user_id: entry.user_id,
    role: entry.role,
    employer_user_id: entry.employer_user_id,
    employer_name: entry.employer_name,
    start: entry.start,
    end: entry.end ?? "",
    description: entry.description ?? "",
    signer_user_id: entry.verification?.signer_user_id ?? "",
  });
}

export function ResumeList({
  entries,
  compact = false,
}: {
  entries: ResumeEntry[];
  compact?: boolean;
}) {
  if (entries.length === 0) {
    return <p className="hint">{compact ? "还没有工作履历。" : "还没有工作履历。下面可以添加一条。"}</p>;
  }
  return (
    <ul className={compact ? "resume-list compact" : "resume-list"}>
      {entries.map((entry) => (
        <ResumeItem key={entry.id} entry={entry} compact={compact} />
      ))}
    </ul>
  );
}

function ResumeItem({ entry, compact }: { entry: ResumeEntry; compact: boolean }) {
  const verified = entry.verification?.status === "verified" && entry.verification.valid;
  const [local, setLocal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const when = entry.end ? `${entry.start} – ${entry.end}` : `${entry.start} – 至今`;
  const signer = signerLabel(entry);

  async function onVerify() {
    setBusy(true);
    try {
      const payload = canonicalFromEntry(entry);
      const ok = await verifyPayload(entry.verification.public_key, payload, entry.verification.signature);
      const same = payload === entry.verification.canonical_payload;
      setLocal(ok && same ? "本地核验通过：签名与当前内容一致。" : "本地核验失败：内容已变化，或签名与公钥不匹配。");
    } catch {
      setLocal("这台浏览器暂时不能做本地核验。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="resume-item">
      <div className="resume-item-head">
        <strong>{entry.role}</strong>
        <VerifyBadge status={verified && local?.startsWith("本地核验失败") ? "unsigned" : entry.verification?.status} />
      </div>
      <p className="resume-meta">
        {entry.employer_name} · {when}
        {verified && signer ? ` · 签名雇主 ${signer}` : ""}
      </p>
      {entry.description ? <p className="resume-desc">{entry.description}</p> : null}
      {verified ? (
        <div className="resume-verify">
          <Button type="button" kind="ghost" pending={busy} onClick={() => void onVerify()}>
            核验签名
          </Button>
          {local ? <span className="hint">{local}</span> : null}
          {compact ? null : (
            <span className="hint">算法 Ed25519。签名公钥已附在这条履历上，换设备也能核对。</span>
          )}
        </div>
      ) : null}
    </li>
  );
}
