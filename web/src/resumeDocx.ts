import type { WorkerProfile } from "taskgame-client";

type PhotoUrl = (photoId: string) => string;

function safeFileName(value: string): string {
  const cleaned = value.replace(/[\\/:*?"<>|\r\n]/g, "_").trim();
  return cleaned.slice(0, 60) || "简历";
}

/** Loads the DOCX builder only when the user actually downloads a resume. */
export async function downloadResumeDocx(profile: WorkerProfile, photoUrl?: PhotoUrl): Promise<void> {
  const { buildResumeBlob } = await import("./resumeDocxDocument");
  const blob = await buildResumeBlob(profile, photoUrl);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${safeFileName(profile.legal_name || profile.nickname || "简历")}的简历.docx`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
