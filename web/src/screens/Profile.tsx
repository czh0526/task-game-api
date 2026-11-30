import { useEffect, useState, type FormEvent } from "react";
import type { FriendList, ResumeEntry, ResumeVerificationRequest, WorkerProfile } from "taskgame-client";
import { useApp } from "../context";
import { formatError, isAbort } from "../format";
import { personLabel } from "../person";
import { bindSigningKeyForSign, canonicalResume, ed25519Available, signPayload } from "../resumeCrypto";
import { PhotoGallery, ResumeList } from "../resumeView";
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

interface PersonalDraft {
  legal_name: string;
  gender: string;
  age: string;
  hukou: string;
  id_number: string;
  contact: string;
  introduction: string;
  specialty: string;
  extra: string;
}

const EMPTY_PERSONAL: PersonalDraft = {
  legal_name: "",
  gender: "",
  age: "",
  hukou: "",
  id_number: "",
  contact: "",
  introduction: "",
  specialty: "",
  extra: "",
};

function personalFromProfile(profile: WorkerProfile): PersonalDraft {
  return {
    legal_name: profile.legal_name ?? "",
    gender: profile.gender ?? "",
    age: profile.age > 0 ? String(profile.age) : "",
    hukou: profile.hukou ?? "",
    id_number: profile.id_number ?? "",
    contact: profile.contact ?? "",
    introduction: profile.introduction ?? "",
    specialty: profile.specialty ?? "",
    extra: profile.extra ?? "",
  };
}

export function Profile() {
  const { client, clientError, settings } = useApp();
  const [profile, setProfile] = useState<WorkerProfile | null>(null);
  const [personal, setPersonal] = useState<PersonalDraft>(EMPTY_PERSONAL);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const [inbox, setInbox] = useState<ResumeVerificationRequest[]>([]);
  const [outbox, setOutbox] = useState<ResumeVerificationRequest[]>([]);
  const [friends, setFriends] = useState<Array<{ id: string; label: string }>>([]);
  const [cryptoOk, setCryptoOk] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    void ed25519Available().then(setCryptoOk);
  }, []);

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
        setPersonal(personalFromProfile(mine));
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
    setPersonal(personalFromProfile(mine));
    setInbox(incoming.items ?? []);
    setOutbox(outgoing.items ?? []);
  }

  async function onSavePersonal(event: FormEvent) {
    event.preventDefault();
    if (!client) return;
    const ageText = personal.age.trim();
    const age = ageText === "" ? 0 : Number(ageText);
    if (!Number.isInteger(age) || age < 0 || age > 120) {
      setError("年龄请填 1 到 120 的整数，或留空。");
      return;
    }
    setPending(true);
    setError(null);
    setNote(null);
    try {
      const next = await client.updateMyProfile({
        legal_name: personal.legal_name.trim(),
        gender: personal.gender,
        age,
        hukou: personal.hukou.trim(),
        id_number: personal.id_number.trim(),
        contact: personal.contact.trim(),
        introduction: personal.introduction.trim(),
        specialty: personal.specialty.trim(),
        extra: personal.extra.trim(),
      });
      setProfile(next);
      setPersonal(personalFromProfile(next));
      setNote("个人资料已保存。工作经历上的签名没有改变。");
    } catch (err) {
      setError(resumeError(err));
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
      await bindSigningKeyForSign(client, settings.userId);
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

  const pendingInbox = inbox.filter((item) => item.status === "pending");

  return (
    <Screen
      title="我的履历"
      lede="填写个人资料，并按段写工作经历。前雇主只为某一段经历签名。改个人资料不会让已经核验过的经历失效。这里能看到完整身份证号；公开档案里只显示部分数字。"
    >
      {loading ? <p className="hint">正在读取履历…</p> : null}
      <p className="hint">
        公开档案在 <a href={href.worker(settings.userId)}>这里</a>。雇主在需求里点服务者的名字，也能看到同样的内容。
      </p>
      <ErrorNote message={error} />
      <OkNote message={note} />

      <section className="settings-block">
        <h2>个人资料</h2>
        <form className="form" onSubmit={onSavePersonal}>
          <Field label="姓名" hint="履历上的姓名，和顶栏昵称分开。最长 40 字。">
            <input value={personal.legal_name} maxLength={40} onChange={(event) => setPersonal({ ...personal, legal_name: event.target.value })} />
          </Field>
          <Field label="性别">
            <select value={personal.gender} onChange={(event) => setPersonal({ ...personal, gender: event.target.value })}>
              <option value="">未填</option>
              <option value="男">男</option>
              <option value="女">女</option>
            </select>
          </Field>
          <Field label="年龄" hint="1 到 120。留空表示先不写。">
            <input
              inputMode="numeric"
              value={personal.age}
              onChange={(event) => setPersonal({ ...personal, age: event.target.value.replace(/[^\d]/g, "") })}
            />
          </Field>
          <Field label="户口所在地" hint="最长 80 字。">
            <input value={personal.hukou} maxLength={80} onChange={(event) => setPersonal({ ...personal, hukou: event.target.value })} />
          </Field>
          <Field label="身份证号" hint="15 位或 18 位。只有你自己的履历页显示完整号码，公开档案会打码。">
            <input
              value={personal.id_number}
              maxLength={18}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setPersonal({ ...personal, id_number: event.target.value })}
            />
          </Field>
          <Field label="联系方式" hint="电话或其它联系方式，公开档案会按你填写的原文显示。最长 80 字。">
            <input value={personal.contact} maxLength={80} onChange={(event) => setPersonal({ ...personal, contact: event.target.value })} />
          </Field>
          <Field label="个人介绍" hint="最长 2000 字。">
            <textarea rows={4} maxLength={2000} value={personal.introduction} onChange={(event) => setPersonal({ ...personal, introduction: event.target.value })} />
          </Field>
          <Field label="特长说明" hint="会做的家政，例如住家育儿、日常保洁、老人陪护。最长 2000 字。">
            <textarea rows={4} maxLength={2000} value={personal.specialty} onChange={(event) => setPersonal({ ...personal, specialty: event.target.value })} />
          </Field>
          <Field label="其它补充" hint="最长 2000 字。">
            <textarea rows={3} maxLength={2000} value={personal.extra} onChange={(event) => setPersonal({ ...personal, extra: event.target.value })} />
          </Field>
          <Button type="submit" kind="primary" pending={pending} disabled={pending}>
            保存个人资料
          </Button>
        </form>
      </section>

      <section className="settings-block">
        <h2>履历照片</h2>
        <p className="hint">
          可以上传 JPG、PNG 或 GIF。单张不超过 1M，最多 5 张。不上传也可以保存个人资料和工作经历。头像仍在「用户信息」里单独设置。照片不参与前雇主签名。
        </p>
        <PhotoGallery
          userId={settings.userId}
          photos={profile?.photos ?? []}
          editable
          onChanged={reload}
          onError={setError}
        />
      </section>

      {!cryptoOk ? (
        <p className="hint">当前浏览器不能做 Ed25519 签名。请换一个较新的浏览器后再确认别人的履历。</p>
      ) : null}

      <section className="settings-block">
        <h2>待我核验</h2>
        <p className="hint">
          以前的同事或雇员请你证明这段经历。核对内容后点签名确认。签名用的是这台浏览器里自动准备的密钥，私钥不会上传。
        </p>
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
                  disabled={pending || !request.content_matches || !cryptoOk}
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
        <h2>工作经历</h2>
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
  if (message.includes("legal name")) return "姓名最长 40 个字，不能包含控制字符。";
  if (message.includes("gender")) return "性别请选男或女，或留空。";
  if (message.includes("age must")) return "年龄请填 1 到 120 的整数，或留空。";
  if (message.includes("hukou")) return "户口所在地最长 80 个字。";
  if (message.includes("id number")) return "身份证号请填 15 位数字，或 18 位数字（最后一位可以是 X）。";
  if (message.includes("contact must")) return "联系方式最长 80 个字。";
  if (message.includes("introduction")) return "个人介绍最长 2000 字，不能包含控制字符。";
  if (message.includes("specialty")) return "特长说明最长 2000 字，不能包含控制字符。";
  if (message.includes("extra note")) return "其它补充最长 2000 字，不能包含控制字符。";
  if (message.includes("role must")) return "服务项目需要 1 到 40 个字。";
  if (message.includes("employer name")) return "雇主称呼需要 1 到 80 个字。";
  if (message.includes("description must")) return "工作说明最长 1000 字。";
  if (message.includes("start must")) return "开始月份请写成 YYYY-MM，例如 2024-03。";
  if (message.includes("end must not")) return "结束月份不能早于开始月份。";
  if (message.includes("end must")) return "结束月份请写成 YYYY-MM，或留空表示至今。";
  if (message.includes("different user")) return "前雇主必须是另一个平台用户。";
  if (message.includes("not a platform user")) return "找不到这位前雇主。请确认对方已经在本站注册。";
  if (message.includes("at most 30")) return "最多保存 30 条工作履历。";
  if (message.includes("signing key")) return "这台浏览器还没准备好签名密钥，请刷新后再试。";
  if (message.includes("does not verify") || message.includes("这台浏览器还没有")) return message.includes("这台浏览器") ? message : "签名无法通过核验。请确认用的是已登记的私钥。";
  if (message.includes("changed") || message.includes("not pending")) return "这条履历已经改过，或请求已经结束。请让服务者重新发起核验。";
  return message;
}
