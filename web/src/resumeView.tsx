import { useEffect, useState } from "react";
import { isTaskGameError, type ResumeEntry, type ResumePhoto, type WorkerProfile } from "taskgame-client";
import { fileToResumePhotoDataUrl, galleryPhotoSrc } from "./avatarUtils";
import { useApp } from "./context";
import { ageLabel } from "./idAge";
import { Button } from "./ui";

export const RESUME_PHOTO_LIMIT = 5;

function photoUploadMessage(error: unknown): string {
  if (isTaskGameError(error) && error.status === 413) return "照片太大，请换一张更小的图";
  if (error instanceof Error) {
    if (error.message === "HTTP 413" || error.message.includes(" 413")) return "照片太大，请换一张更小的图";
    return error.message;
  }
  return "照片上传失败";
}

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
  const [localById, setLocalById] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Array<{ key: string; dataUrl: string; id?: string }>>([]);
  const items = photos ?? [];
  const savedIds = items.map((photo) => photo.id).join("\n");

  useEffect(() => {
    const known = new Set(savedIds ? savedIds.split("\n") : []);
    setPending((prev) => {
      const next = prev.filter((item) => !item.id || !known.has(item.id));
      return next.length === prev.length ? prev : next;
    });
  }, [savedIds]);

  async function upload(files: File[]) {
    if (!client || files.length === 0) return;
    setBusy(true);
    try {
      let room = RESUME_PHOTO_LIMIT - items.length - pending.length;
      for (const file of files) {
        if (room <= 0) {
          onError?.("最多 5 张个人照片");
          break;
        }
        const image = await fileToResumePhotoDataUrl(file);
        const key = `up-${Date.now()}-${room}`;
        setPending((prev) => [...prev, { key, dataUrl: image }]);
        let created: ResumePhoto;
        try {
          created = await client.createResumePhoto({ image });
        } catch (err) {
          setPending((prev) => prev.filter((item) => item.key !== key));
          throw err;
        }
        setLocalById((prev) => ({ ...prev, [created.id]: image }));
        setPending((prev) => prev.map((item) => (item.key === key ? { ...item, id: created.id } : item)));
        room -= 1;
        await onChanged?.();
      }
    } catch (err) {
      onError?.(photoUploadMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(photoId: string) {
    if (!client) return;
    setBusy(true);
    try {
      await client.deleteResumePhoto(photoId);
      setLocalById((prev) => {
        if (!(photoId in prev)) return prev;
        const next = { ...prev };
        delete next[photoId];
        return next;
      });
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

  const known = new Set(items.map((photo) => photo.id));
  const pendingVisible = pending.filter((item) => !item.id || !known.has(item.id));

  return (
    <div className="photo-gallery">
      {items.length === 0 && pendingVisible.length === 0 ? <p className="hint">还没有个人照片。</p> : null}
      <ul className="photo-list">
        {pendingVisible.map((item) => (
          <li key={item.key}>
            <img src={item.dataUrl} alt={item.id ? "个人照片" : "上传中"} />
            {item.id ? null : <p className="hint photo-pending-label">上传中…</p>}
          </li>
        ))}
        {items.map((photo, index) => (
          <li key={photo.id}>
            <PhotoThumb
              src={galleryPhotoSrc(editable ? localById[photo.id] : undefined, client?.getResumePhoto(userId, photo.id))}
              alt={`个人照片 ${index + 1}`}
            />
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
            disabled={busy || items.length + pending.length >= RESUME_PHOTO_LIMIT}
            onChange={(event) => {
              // FileList is live. Copy the files before resetting the input, or the list is empty.
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              void upload(files);
            }}
          />
        </label>
      ) : null}
    </div>
  );
}

function PhotoThumb({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <p className="photo-missing">照片暂时无法显示</p>;
  return <img src={src} alt={alt} onError={() => setFailed(true)} />;
}

const LONG_FACT_LABELS = ["个人介绍", "特长说明", "其它补充"] as const;

export function PersonalFacts({
  profile,
  empty,
  longLabels = LONG_FACT_LABELS,
}: {
  profile: WorkerProfile;
  empty: string;
  longLabels?: readonly string[];
}) {
  const short: Array<[string, string]> = [
    ["姓名", profile.legal_name],
    ["性别", profile.gender],
    ["户口所在地", profile.hukou],
    ["身份证号", profile.id_number],
    ["年龄", ageLabel(profile.age)],
    ["联系方式", profile.contact],
  ];
  const long: Array<[string, string]> = [
    ["个人介绍", profile.introduction],
    ["特长说明", profile.specialty],
    ["其它补充", profile.extra],
  ].filter((row): row is [string, string] => longLabels.includes(row[0]) && Boolean(row[1]?.trim()));
  const anyShort = short.some(([, value]) => value.trim());
  if (!anyShort && long.length === 0) return <p className="hint">{empty}</p>;
  return (
    <div className="resume-facts">
      <dl className="resume-fact-row">
        {short.slice(0, 3).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value.trim() || "—"}</dd>
          </div>
        ))}
      </dl>
      <dl className="resume-fact-row">
        {short.slice(3).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value.trim() || "—"}</dd>
          </div>
        ))}
      </dl>
      {long.length > 0 ? (
        <ul className="resume-list">
          {long.map(([label, value]) => (
            <li key={label} className="resume-item">
              <p className="resume-meta">{label}</p>
              <p className="resume-desc">{value}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function ResumeTextSection({
  title,
  value,
  empty,
}: {
  title: string;
  value?: string | null;
  empty: string;
}) {
  const text = value?.trim() ?? "";
  return (
    <section className="settings-block">
      <h2>{title}</h2>
      {text ? (
        <ul className="resume-list">
          <li className="resume-item">
            <p className="resume-desc">{text}</p>
          </li>
        </ul>
      ) : (
        <p className="hint">{empty}</p>
      )}
    </section>
  );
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
        <ResumeItem key={entry.id} entry={entry} />
      ))}
    </ul>
  );
}

/** Display period: `2021-04 ～ 2026-01`, or `2021-04 ～ 至今` when end is empty. */
export function resumePeriod(start: string, end: string | null | undefined): string {
  return `${start} ～ ${end?.trim() ? end.trim() : "至今"}`;
}

function ResumeItem({ entry }: { entry: ResumeEntry }) {
  const willing = Boolean(entry.employer_willing);
  return (
    <li className="resume-item">
      <p className="resume-meta">{resumePeriod(entry.start, entry.end)}</p>
      {entry.description ? <p className="resume-desc">{entry.description}</p> : null}
      <p className={willing ? "resume-meta" : "resume-meta resume-unwilling"}>
        雇主是否愿意协助确认：{willing ? "愿意" : "不方便"}
      </p>
      {willing && entry.employer_phone ? <p className="resume-meta">雇主电话 {entry.employer_phone}</p> : null}
    </li>
  );
}
