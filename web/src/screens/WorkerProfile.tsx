import { useEffect, useState } from "react";
import type { WorkerProfile } from "taskgame-client";
import { useApp } from "../context";
import { formatError, isAbort } from "../format";
import { personLabel } from "../person";
import { href } from "../route";
import { PersonalFacts, PhotoGallery, ResumeList } from "../resumeView";
import { ErrorNote, Screen } from "../ui";

/** Public worker page: personal details, photos, and work history. */
export function WorkerProfileScreen({ userId }: { userId: string }) {
  const { client, settings } = useApp();
  const [profile, setProfile] = useState<WorkerProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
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

  const title = personLabel(profile?.nickname, userId);
  return (
    <Screen
      title={title}
      lede="个人资料和分段工作经历。身份证号在这里只显示部分数字。雇主愿意协助确认时，会留下电话。"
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
          <section className="settings-block">
            <h2>个人照片</h2>
            <PhotoGallery userId={userId} photos={profile.photos ?? []} />
          </section>
          <section className="settings-block">
            <h2>个人资料</h2>
            <PersonalFacts profile={profile} empty="这位服务者还没有填写个人资料。" />
          </section>
          <section className="settings-block">
            <h2>工作经历</h2>
            <ResumeList entries={profile.resume ?? []} />
          </section>
        </>
      ) : null}
    </Screen>
  );
}
