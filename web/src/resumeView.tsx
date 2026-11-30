import { useState } from "react";
import type { ResumeEntry } from "taskgame-client";
import { personLabel } from "./person";
import { canonicalResume, verifyPayload } from "./resumeCrypto";
import { Button } from "./ui";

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
