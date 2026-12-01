import { useEffect, useState } from "react";
import type { WorkerProfile } from "taskgame-client";
import { useApp } from "../context";
import { formatError, isAbort } from "../format";
import { personLabel } from "../person";
import { downloadResumeDocx } from "../resumeDocx";
import { href } from "../route";
import { PersonalFacts, PhotoGallery, ResumeList, ResumeTextSection } from "../resumeView";
import { Button, ErrorNote, Screen } from "../ui";

/** Public worker page: personal details, photos, and work history. */
export function WorkerProfileScreen({ userId }: { userId: string }) {
  const { client, settings } = useApp();
  const [profile, setProfile] = useState<WorkerProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const self = settings.userId === userId;

  useEffect(() => {
    if (!client) return;
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    client
      .getUserProfile(userId, { signal: ac.signal })
      .then((next) => {
        if (!ac.signal.aborted) setProfile(next);
      })
      .catch((err: unknown) => {
        if (isAbort(err)) return;
        setError(formatError(err));
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [client, userId]);

  async function onDownload() {
    if (!client || !profile || downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      await downloadResumeDocx(profile, (photoId) => client.getResumePhoto(userId, photoId));
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : "下载简历失败");
    } finally {
      setDownloading(false);
    }
  }

  const title = personLabel(profile?.nickname, userId);
  return (
    <Screen
      title={title}
      lede="基本信息和分段工作经历。身份证号在这里只显示部分数字。雇主愿意协助确认时，会留下电话。"
      className="resume-page"
    >
      {self ? (
        <p className="hint">
          这是别人看到的档案，身份证号已打码。<a href={href.profile}>回到我的履历可看完整号码并修改</a>
        </p>
      ) : null}
      {loading ? <p className="hint">正在读取档案…</p> : null}
      <ErrorNote message={error} />
      {profile ? (
        <>
          <div className="resume-download-bar">
            <Button type="button" kind="primary" pending={downloading} onClick={() => void onDownload()}>
              下载简历（Word）
            </Button>
          </div>
          <ErrorNote message={downloadError} />
          <section className="settings-block">
            <h2>个人照片</h2>
            <PhotoGallery userId={userId} photos={profile.photos ?? []} />
          </section>
          <section className="settings-block">
            <h2>基本信息</h2>
            <PersonalFacts
              profile={profile}
              empty="这位服务者还没有填写基本信息。"
              longLabels={["其它补充"]}
            />
          </section>
          <ResumeTextSection
            title="个人介绍"
            value={profile.introduction}
            empty="这位服务者还没有填写个人介绍。"
          />
          <ResumeTextSection
            title="特长说明"
            value={profile.specialty}
            empty="这位服务者还没有填写特长说明。"
          />
          <section className="settings-block">
            <h2>工作经历</h2>
            <ResumeList entries={profile.resume ?? []} />
          </section>
        </>
      ) : null}
    </Screen>
  );
}
