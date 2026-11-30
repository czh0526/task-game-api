import { useEffect, useState } from "react";
import type { WorkerProfile } from "taskgame-client";
import { useApp } from "../context";
import { formatError, isAbort } from "../format";
import { personLabel } from "../person";
import { href } from "../route";
import { ResumeList } from "../resumeView";
import { ErrorNote, Screen } from "../ui";

/** Public worker page: skill description and resume, including signature status. */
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
      lede="技能描述和工作履历。标成「已核验」的经历由前雇主用自己的密钥签名，任何人都可以再核验一次。"
    >
      {self ? (
        <p className="hint">
          这是你的公开档案。<a href={href.profile}>编辑技能与履历</a>
        </p>
      ) : null}
      {loading ? <p className="hint">正在读取档案…</p> : null}
      <ErrorNote message={error} />
      {profile ? (
        <>
          <section className="settings-block">
            <h2>技能描述</h2>
            <p className="resume-skill">{profile.skill_description || "这位服务者还没有填写技能描述。"}</p>
          </section>
          <section className="settings-block">
            <h2>工作履历</h2>
            <ResumeList entries={profile.resume ?? []} />
          </section>
        </>
      ) : null}
    </Screen>
  );
}
