import { useEffect, useState, type FormEvent } from "react";
import type { FriendList, ResumeEntry, ResumeVerificationRequest, WorkerProfile } from "taskgame-client";
import { useApp } from "../context";
import { formatError, isAbort } from "../format";
import { personLabel } from "../person";
import {
  canonicalResume,
  downloadKeyBackup,
  ed25519Available,
  generateSigningKey,
  importSigningKey,
  loadSigningKey,
  signPayload,
  type StoredSigningKey,
} from "../resumeCrypto";
import { ResumeList } from "../resumeView";
import { href } from "../route";
import { Button, ErrorNote, Field, OkNote, Screen } from "../ui";

interface Draft {
  role: string;
  employer_name: string;
  employer_user_id: string;
  start: string;
  end: string;
  description: string;
}

const EMPTY: Draft = { role: "", employer_name: "", employer_user_id: "", start: "", end: "", description: "" };

export function Profile() {
  const { client, clientError, settings } = useApp();
  const [profile, setProfile] = useState<WorkerProfile | null>(null);
  const [skill, setSkill] = useState("");
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const [inbox, setInbox] = useState<ResumeVerificationRequest[]>([]);
  const [outbox, setOutbox] = useState<ResumeVerificationRequest[]>([]);
  const [friends, setFriends] = useState<Array<{ id: string; label: string }>>([]);
  const [localKey, setLocalKey] = useState<StoredSigningKey | null>(null);
  const [cryptoOk, setCryptoOk] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setLocalKey(loadSigningKey(settings.userId));
    void ed25519Available().then(setCryptoOk);
  }, [settings.userId]);

  useEffect(() => {
    if (!client) return;
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      client.getMyProfile({ signal: ac.signal }),
      client.listResumeVerificationRequests({ box: "inbox" }, { signal: ac.signal }),
      client.listResumeVerificationRequests({ box: "outbox" }, { signal: ac.signal }),
      client.listFriends({ signal: ac.signal }).catch(() => null),
    ])
      .then(([mine, incoming, outgoing, friendList]) => {
        if (ac.signal.aborted) return;
        setProfile(mine);
        setSkill(mine.skill_description ?? "");
        setInbox(incoming.items ?? []);
        setOutbox(outgoing.items ?? []);
        setFriends(friendList ? friendOptions(friendList) : []);
      })
      .catch((err: unknown) => {
        if (isAbort(err)) return;
        setError(resumeError(err));
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [client, settings.userId]);

  async function reload() {
    if (!client) return;
    const [mine, incoming, outgoing] = await Promise.all([
      client.getMyProfile(),
      client.listResumeVerificationRequests({ box: "inbox" }),
      client.listResumeVerificationRequests({ box: "outbox" }),
    ]);
    setProfile(mine);
    setSkill(mine.skill_description ?? "");
    setInbox(incoming.items ?? []);
    setOutbox(outgoing.items ?? []);
  }

  async function onSaveSkill(event: FormEvent) {
    event.preventDefault();
    if (!client) return;
    setPending(true);
    setError(null);
    setNote(null);
    try {
      const next = await client.updateMyProfile({ skill_description: skill.trim() });
      setProfile(next);
      setSkill(next.skill_description ?? "");
      setNote("技能描述已保存。");
    } catch (err) {
      setError(resumeError(err));
    } finally {
      setPending(false);
    }
  }

  async function onGenerateKey() {
    if (!client) return;
    const serverKey = profile?.signing_key?.public_key ?? "";
    if (serverKey && localKey && serverKey !== localKey.public_key) {
      if (!window.confirm("账号上登记的公钥和本机私钥不是一对。生成新密钥会换绑公钥，已经签过的履历仍然有效。继续？")) return;
    }
    setPending(true);
    setError(null);
    setNote(null);
    try {
      const key = await generateSigningKey(settings.userId);
      await client.putMySigningKey({ alg: "Ed25519", public_key: key.public_key });
      setLocalKey(key);
      await reload();
      setNote("已生成本机签名密钥，并把公钥登记到账号。请马上导出备份。");
    } catch (err) {
      setError(resumeError(err));
    } finally {
      setPending(false);
    }
  }

  async function onImportKey(file: File) {
    if (!client) return;
    setPending(true);
    setError(null);
    setNote(null);
    try {
      const key = await importSigningKey(settings.userId, await file.text());
      await client.putMySigningKey({ alg: "Ed25519", public_key: key.public_key });
      setLocalKey(key);
      await reload();
      setNote("已导入私钥，并重新登记公钥。");
    } catch (err) {
      setError(err instanceof Error ? err.message : resumeError(err));
    } finally {
      setPending(false);
    }
  }

  function beginEdit(entry: ResumeEntry) {
    setEditing(entry.id);
    setDraft({
      role: entry.role,
      employer_name: entry.employer_name,
      employer_user_id: entry.employer_user_id,
      start: entry.start,
      end: entry.end,
      description: entry.description,
    });
    setNote(null);
    setError(null);
  }

  async function onSaveEntry(event: FormEvent) {
    event.preventDefault();
    if (!client) return;
    setPending(true);
    setError(null);
    setNote(null);
    const body = {
      role: draft.role.trim(),
      employer_name: draft.employer_name.trim(),
      employer_user_id: draft.employer_user_id.trim(),
      start: draft.start,
      end: draft.end,
      description: draft.description.trim(),
    };
    try {
      if (editing) await client.updateResumeEntry(editing, body);
      else await client.createResumeEntry(body);
      setDraft(EMPTY);
      setEditing(null);
      await reload();
      setNote(editing ? "履历已更新。内容有变化时，原来的签名会失效。" : "已添加一条未核验的履历。");
    } catch (err) {
      setError(resumeError(err));
    } finally {
      setPending(false);
    }
  }

  async function onDelete(entryId: string) {
    if (!client) return;
    if (!window.confirm("删除这条工作履历？已有的签名也会一起删除。")) return;
    setPending(true);
    setError(null);
    try {
      await client.deleteResumeEntry(entryId);
      if (editing === entryId) {
        setEditing(null);
        setDraft(EMPTY);
      }
      await reload();
    } catch (err) {
      setError(resumeError(err));
    } finally {
      setPending(false);
    }
  }

  async function onRequest(entry: ResumeEntry) {
    if (!client) return;
    const employer = entry.employer_user_id.trim();
    if (!employer) {
      setError("请先在这条履历里填写前雇主的用户 id，保存后再请求核验。");
      return;
    }
    setPending(true);
    setError(null);
    setNote(null);
    try {
      await client.createResumeVerificationRequest(entry.id, { employer_user_id: employer });
      await reload();
      setNote("已发给前雇主。对方在「待我核验」里签名后，这里会变成已核验。");
    } catch (err) {
      setError(resumeError(err));
    } finally {
      setPending(false);
    }
  }

  async function onSign(request: ResumeVerificationRequest) {
    if (!client) return;
    setPending(true);
    setError(null);
    setNote(null);
    try {
      const local = canonicalResume({
        entry_id: request.entry_id,
        worker_user_id: request.worker_user_id,
        role: request.role,
        employer_user_id: request.employer_user_id,
        employer_name: request.employer_name,
        start: request.start,
        end: request.end ?? "",
        description: request.description ?? "",
        signer_user_id: settings.userId,
      });
      if (!request.content_matches || local !== request.payload) {
        setError("履历内容和待签名原文不一致。请让对方重新发起核验。");
        return;
      }
      const signature = await signPayload(settings.userId, request.payload);
      await client.signResumeVerificationRequest(request.id, { signature });
      await reload();
      setNote("已用本机私钥签名。对方的履历会显示已核验。");
    } catch (err) {
      setError(resumeError(err));
    } finally {
      setPending(false);
    }
  }

  async function onDecline(requestId: string) {
    if (!client) return;
    setPending(true);
    setError(null);
    try {
      await client.declineResumeVerificationRequest(requestId);
      await reload();
    } catch (err) {
      setError(resumeError(err));
    } finally {
      setPending(false);
    }
  }

  if (!client) {
    return (
      <Screen title="我的履历">
        <ErrorNote message={clientError} />
      </Screen>
    );
  }

  const serverKey = profile?.signing_key?.public_key ?? "";
  const keyAligned = !serverKey || !localKey || serverKey === localKey.public_key;
  const pendingInbox = inbox.filter((item) => item.status === "pending");

  return (
    <Screen
      title="我的履历"
      lede="写清你会做的家政，以及做过哪些工作。前雇主用自己的密钥为一条经历签名后，别人就能核验它没有被改过。"
    >
      {loading ? <p className="hint">正在读取履历…</p> : null}
      <p className="hint">
        公开档案在 <a href={href.worker(settings.userId)}>这里</a>。雇主在需求里点服务者的名字，也能看到同样的内容。
      </p>
      <ErrorNote message={error} />
      <OkNote message={note} />

      <section className="settings-block">
        <h2>技能描述</h2>
        <form className="form" onSubmit={onSaveSkill}>
          <Field label="我会做的事" hint="例如：住家育儿、日常保洁、老人陪护。最长 2000 字。留空表示先不写。">
            <textarea value={skill} rows={4} maxLength={2000} onChange={(event) => setSkill(event.target.value)} />
          </Field>
          <Button type="submit" kind="primary" pending={pending} disabled={pending}>
            保存技能
          </Button>
        </form>
      </section>

      <section className="settings-block">
        <h2>签名密钥</h2>
        <p className="hint">
          私钥只保存在这台浏览器里，服务器只登记公钥。换电脑或清空站点数据前，请先导出备份。没有私钥就无法为别人的履历签名。
        </p>
        {!cryptoOk ? <p className="hint">当前浏览器不支持 Ed25519，无法生成或核验签名。请换一个较新的浏览器。</p> : null}
        <p className="hint">
          本机私钥：{localKey ? `已保存（公钥 ${localKey.public_key.slice(0, 12)}…）` : "还没有"}
          {" · "}
          账号公钥：{serverKey ? `${serverKey.slice(0, 12)}…` : "未登记"}
          {keyAligned ? "" : " · 本机私钥和账号公钥不是一对，签名前请重新登记或导入备份。"}
        </p>
        <div className="who-actions">
          <Button type="button" kind="primary" pending={pending} disabled={pending || !cryptoOk} onClick={() => void onGenerateKey()}>
            {localKey ? "重新生成" : "生成签名密钥"}
          </Button>
          <Button type="button" kind="secondary" disabled={!localKey} onClick={() => localKey && downloadKeyBackup(localKey)}>
            导出备份
          </Button>
          <label className="btn secondary">
            导入备份
            <input
              type="file"
              accept="application/json,.json"
              hidden
              disabled={pending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void onImportKey(file);
              }}
            />
          </label>
        </div>
      </section>

      <section className="settings-block">
        <h2>待我核验</h2>
        <p className="hint">以前的同事或雇员请你证明这段经历。签名前请核对内容。签名用的是本机私钥。</p>
        {pendingInbox.length === 0 ? <p className="hint">没有待处理的核验请求。</p> : null}
        <ul className="resume-list">
          {pendingInbox.map((request) => (
            <li key={request.id} className="resume-item">
              <div className="resume-item-head">
                <strong>{request.role || "履历"}</strong>
                <span className="verify-badge">待签名</span>
              </div>
              <p className="resume-meta">
                {personLabel(request.worker_nickname, request.worker_user_id)} · {request.employer_name} · {request.start}
                {request.end ? ` – ${request.end}` : " – 至今"}
              </p>
              {request.description ? <p className="resume-desc">{request.description}</p> : null}
              {!request.content_matches ? <p className="hint">对方已经改过这条履历，现在不能签。</p> : null}
              <div className="who-actions">
                <Button
                  type="button"
                  kind="primary"
                  pending={pending}
                  disabled={pending || !request.content_matches || !localKey}
                  onClick={() => void onSign(request)}
                >
                  签名确认
                </Button>
                <Button type="button" kind="ghost" disabled={pending} onClick={() => void onDecline(request.id)}>
                  拒绝
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="settings-block">
        <h2>工作履历</h2>
        <ResumeList entries={profile?.resume ?? []} />
        <ul className="resume-actions">
          {(profile?.resume ?? []).map((entry) => (
            <li key={entry.id}>
              <span>{entry.role}</span>
              <Button type="button" kind="ghost" disabled={pending} onClick={() => beginEdit(entry)}>
                编辑
              </Button>
              <Button type="button" kind="ghost" disabled={pending} onClick={() => void onRequest(entry)}>
                请求核验
              </Button>
              <Button type="button" kind="danger" disabled={pending} onClick={() => void onDelete(entry.id)}>
                删除
              </Button>
            </li>
          ))}
        </ul>
        <form className="form" onSubmit={onSaveEntry}>
          <h3>{editing ? "编辑这条履历" : "添加一条履历"}</h3>
          <Field label="服务项目" hint="例如日常保洁、月嫂、老人陪护。">
            <input value={draft.role} maxLength={40} onChange={(event) => setDraft({ ...draft, role: event.target.value })} />
          </Field>
          <Field label="雇主称呼" hint="写在履历上的名字，可以是家庭称呼，不必和对方昵称相同。">
            <input
              value={draft.employer_name}
              maxLength={80}
              onChange={(event) => setDraft({ ...draft, employer_name: event.target.value })}
            />
          </Field>
          <Field label="前雇主用户 id" hint="对方必须是本站用户。可以从好友里选，也可以自己粘贴 id。核验时会用到。">
            <input
              value={draft.employer_user_id}
              spellCheck={false}
              onChange={(event) => setDraft({ ...draft, employer_user_id: event.target.value })}
            />
          </Field>
          {friends.length > 0 ? (
            <Field label="从好友选择" hint="选中后会填入上面的用户 id。">
              <select
                value=""
                onChange={(event) => {
                  if (event.target.value) setDraft({ ...draft, employer_user_id: event.target.value });
                }}
              >
                <option value="">不选</option>
                {friends.map((friend) => (
                  <option key={friend.id} value={friend.id}>
                    {friend.label}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field label="开始月份" hint="YYYY-MM。">
            <input type="month" value={draft.start} onChange={(event) => setDraft({ ...draft, start: event.target.value })} />
          </Field>
          <Field label="结束月份" hint="留空表示至今。">
            <input type="month" value={draft.end} onChange={(event) => setDraft({ ...draft, end: event.target.value })} />
          </Field>
          <Field label="工作说明" hint="做了什么、多久上门。最长 1000 字。未签名的条目会标成未核验。">
            <textarea
              rows={3}
              maxLength={1000}
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
          </Field>
          <div className="who-actions">
            <Button type="submit" kind="primary" pending={pending} disabled={pending}>
              {editing ? "保存修改" : "添加履历"}
            </Button>
            {editing ? (
              <Button
                type="button"
                kind="ghost"
                onClick={() => {
                  setEditing(null);
                  setDraft(EMPTY);
                }}
              >
                取消编辑
              </Button>
            ) : null}
          </div>
        </form>
      </section>

      {outbox.length > 0 ? (
        <section className="settings-block">
          <h2>我发出的核验</h2>
          <ul className="resume-list">
            {outbox.map((request) => (
              <li key={request.id} className="resume-item">
                <p className="resume-meta">
                  {request.role} · 发给 {personLabel(request.employer_nickname, request.employer_user_id)} · {requestStatus(request.status)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Screen>
  );
}

function requestStatus(status: string): string {
  switch (status) {
    case "pending":
      return "待对方签名";
    case "signed":
      return "已签名";
    case "declined":
      return "已拒绝";
    case "cancelled":
      return "已取消";
    case "stale":
      return "内容已变化，需要重发";
    default:
      return status;
  }
}

function friendOptions(list: FriendList): Array<{ id: string; label: string }> {
  const rows = [...list.ungrouped, ...list.groups.flatMap((group) => group.friends)];
  return rows.map((friend) => ({ id: friend.user_id, label: personLabel(friend.nickname, friend.user_id) }));
}

function resumeError(error: unknown): string {
  const message = formatError(error);
  if (message.includes("skill description")) return "技能描述最长 2000 字，不能包含控制字符。";
  if (message.includes("role must")) return "服务项目需要 1 到 40 个字。";
  if (message.includes("employer name")) return "雇主称呼需要 1 到 80 个字。";
  if (message.includes("description must")) return "工作说明最长 1000 字。";
  if (message.includes("start must")) return "开始月份请写成 YYYY-MM，例如 2024-03。";
  if (message.includes("end must not")) return "结束月份不能早于开始月份。";
  if (message.includes("end must")) return "结束月份请写成 YYYY-MM，或留空表示至今。";
  if (message.includes("different user")) return "前雇主必须是另一个平台用户。";
  if (message.includes("not a platform user")) return "找不到这位前雇主。请确认对方已经在本站注册。";
  if (message.includes("at most 30")) return "最多保存 30 条工作履历。";
  if (message.includes("signing key")) return "请先生成签名密钥，并把公钥登记到账号。";
  if (message.includes("does not verify") || message.includes("这台浏览器还没有")) return message.includes("这台浏览器") ? message : "签名无法通过核验。请确认用的是已登记的私钥。";
  if (message.includes("changed") || message.includes("not pending")) return "这条履历已经改过，或请求已经结束。请让服务者重新发起核验。";
  return message;
}
