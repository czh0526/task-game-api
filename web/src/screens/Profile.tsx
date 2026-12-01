import { useEffect, useState, type FormEvent } from "react";
import type { ResumeEntry, WorkerProfile } from "taskgame-client";
import { useApp } from "../context";
import { formatError, isAbort } from "../format";
import { ageFromID, ageLabel } from "../idAge";
import { PhotoGallery, ResumeList, resumePeriod } from "../resumeView";
import { href } from "../route";
import { Button, ErrorNote, Field, OkNote, Screen } from "../ui";

interface Draft {
  start: string;
  end: string;
  description: string;
  employer_willing: boolean;
  employer_phone: string;
}

const EMPTY: Draft = { start: "", end: "", description: "", employer_willing: false, employer_phone: "" };

interface PersonalDraft {
  legal_name: string;
  gender: string;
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
    hukou: profile.hukou ?? "",
    id_number: profile.id_number ?? "",
    contact: profile.contact ?? "",
    introduction: profile.introduction ?? "",
    specialty: profile.specialty ?? "",
    extra: profile.extra ?? "",
  };
}

function employerPhoneError(phone: string): string | null {
  const value = phone.trim().replace(/ /g, "");
  if (/^1[3-9]\d{9}$/.test(value) || /^0\d{2,3}-?\d{7,8}$/.test(value)) return null;
  return "雇主电话请填中国大陆手机号（1 开头的 11 位）或座机（0 加区号和号码，可以带一个短横线）。";
}

export function Profile() {
  const { client, clientError, settings } = useApp();
  const [profile, setProfile] = useState<WorkerProfile | null>(null);
  const [personal, setPersonal] = useState<PersonalDraft>(EMPTY_PERSONAL);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!client) return;
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    client
      .getMyProfile({ signal: ac.signal })
      .then((mine) => {
        if (ac.signal.aborted) return;
        setProfile(mine);
        setPersonal(personalFromProfile(mine));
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
    const mine = await client.getMyProfile();
    setProfile(mine);
    setPersonal(personalFromProfile(mine));
  }

  async function onSavePersonal(event: FormEvent) {
    event.preventDefault();
    if (!client) return;
    setPending(true);
    setError(null);
    setNote(null);
    try {
      const next = await client.updateMyProfile({
        legal_name: personal.legal_name.trim(),
        gender: personal.gender,
        age: 0,
        hukou: personal.hukou.trim(),
        id_number: personal.id_number.trim(),
        contact: personal.contact.trim(),
        introduction: personal.introduction.trim(),
        specialty: personal.specialty.trim(),
        extra: personal.extra.trim(),
      });
      setProfile(next);
      setPersonal(personalFromProfile(next));
      setNote("个人资料已保存。年龄按身份证号计算。");
    } catch (err) {
      setError(resumeError(err));
    } finally {
      setPending(false);
    }
  }

  function beginEdit(entry: ResumeEntry) {
    setEditing(entry.id);
    setDraft({
      start: entry.start,
      end: entry.end,
      description: entry.description,
      employer_willing: Boolean(entry.employer_willing),
      employer_phone: entry.employer_willing ? entry.employer_phone : "",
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
    if (draft.employer_willing) {
      const phoneError = employerPhoneError(draft.employer_phone);
      if (phoneError) {
        setError(phoneError);
        setPending(false);
        return;
      }
    }
    const body = {
      start: draft.start,
      end: draft.end,
      description: draft.description.trim(),
      employer_willing: draft.employer_willing,
      employer_phone: draft.employer_willing ? draft.employer_phone.trim().replace(/ /g, "") : "",
    };
    const wasEditing = Boolean(editing);
    try {
      if (editing) await client.updateResumeEntry(editing, body);
      else await client.createResumeEntry(body);
      setDraft(EMPTY);
      setEditing(null);
      await reload();
      setNote(wasEditing ? "工作经历已更新。" : "已添加一条工作经历。");
    } catch (err) {
      setError(resumeError(err));
    } finally {
      setPending(false);
    }
  }

  async function onDelete(entryId: string) {
    if (!client) return;
    if (!window.confirm("删除这条工作经历？")) return;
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

  if (!client) {
    return (
      <Screen title="我的履历">
        <ErrorNote message={clientError} />
      </Screen>
    );
  }

  const previewAge = ageLabel(ageFromID(personal.id_number));

  return (
    <Screen
      title="我的履历"
      lede="填写个人资料，并按段写工作经历。年龄根据身份证号计算。这里能看到完整身份证号；公开档案里只显示部分数字。"
      className="resume-page"
    >
      {loading ? <p className="hint">正在读取履历…</p> : null}
      <p className="hint">
        公开档案在 <a href={href.worker(settings.userId)}>这里</a>。雇主在需求里点服务者的名字，也能看到同样的内容。
      </p>
      <ErrorNote message={error} />
      <OkNote message={note} />

      <section className="settings-block">
        <h2>个人资料</h2>
        <form className="form resume-form" onSubmit={onSavePersonal}>
          <div className="form-grid">
            <Field label="姓名">
              <input value={personal.legal_name} maxLength={40} onChange={(event) => setPersonal({ ...personal, legal_name: event.target.value })} />
            </Field>
            <Field label="性别">
              <select value={personal.gender} onChange={(event) => setPersonal({ ...personal, gender: event.target.value })}>
                <option value="">未填</option>
                <option value="男">男</option>
                <option value="女">女</option>
              </select>
            </Field>
            <Field label="户口所在地">
              <input value={personal.hukou} maxLength={80} onChange={(event) => setPersonal({ ...personal, hukou: event.target.value })} />
            </Field>
          </div>
          <div className="form-grid">
            <Field label="身份证号" hint="15 位或 18 位。公开档案会打码。">
              <input
                value={personal.id_number}
                maxLength={18}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setPersonal({ ...personal, id_number: event.target.value })}
              />
            </Field>
            <Field label="年龄" hint="按身份证号计算，不用填写。">
              <div className="age-readout">{previewAge || "—"}</div>
            </Field>
            <Field label="联系方式" hint="公开档案按原文显示。">
              <input value={personal.contact} maxLength={80} onChange={(event) => setPersonal({ ...personal, contact: event.target.value })} />
            </Field>
          </div>
          <Field label="个人介绍">
            <textarea rows={2} maxLength={2000} value={personal.introduction} onChange={(event) => setPersonal({ ...personal, introduction: event.target.value })} />
          </Field>
          <Field label="特长说明" hint="会做的家政，例如住家育儿、日常保洁、老人陪护。">
            <textarea rows={2} maxLength={2000} value={personal.specialty} onChange={(event) => setPersonal({ ...personal, specialty: event.target.value })} />
          </Field>
          <Field label="其它补充">
            <textarea rows={2} maxLength={2000} value={personal.extra} onChange={(event) => setPersonal({ ...personal, extra: event.target.value })} />
          </Field>
          <Button type="submit" kind="primary" pending={pending} disabled={pending}>
            保存个人资料
          </Button>
        </form>
      </section>

      <section className="settings-block">
        <h2>个人照片</h2>
        <p className="hint">可以上传 JPG、PNG 或 GIF。较大的照片会自动缩小，保存后单张不超过 1M，最多 5 张。不上传也可以保存其它资料。头像仍在「用户信息」里单独设置。</p>
        <PhotoGallery
          userId={settings.userId}
          photos={profile?.photos ?? []}
          editable
          onChanged={reload}
          onError={setError}
        />
      </section>

      <section className="settings-block">
        <h2>工作经历</h2>
        <ResumeList entries={profile?.resume ?? []} />
        <ul className="resume-actions">
          {(profile?.resume ?? []).map((entry) => (
            <li key={entry.id}>
              <span>{resumePeriod(entry.start, entry.end)}</span>
              <Button type="button" kind="ghost" disabled={pending} onClick={() => beginEdit(entry)}>
                编辑
              </Button>
              <Button type="button" kind="danger" disabled={pending} onClick={() => void onDelete(entry.id)}>
                删除
              </Button>
            </li>
          ))}
        </ul>
        <form className="form resume-form" onSubmit={onSaveEntry}>
          <h3>{editing ? "编辑这条工作经历" : "添加一条工作经历"}</h3>
          <div className="resume-dates">
            <Field label="开始时间">
              <input type="month" value={draft.start} onChange={(event) => setDraft({ ...draft, start: event.target.value })} />
            </Field>
            <label className="field">
              <span className="resume-end-label">
                结束时间
                <small>留空表示至今</small>
              </span>
              <input type="month" value={draft.end} onChange={(event) => setDraft({ ...draft, end: event.target.value })} />
            </label>
          </div>
          <Field label="工作介绍">
            <textarea
              rows={2}
              maxLength={1000}
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
          </Field>
          <label className="check-line">
            <input
              type="checkbox"
              checked={draft.employer_willing}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  employer_willing: event.target.checked,
                  employer_phone: event.target.checked ? draft.employer_phone : "",
                })
              }
            />
            雇主是否愿意协助确认
          </label>
          {draft.employer_willing ? (
            <Field label="雇主电话" hint="愿意协助确认时必填。手机号或座机都可以。">
              <input
                value={draft.employer_phone}
                inputMode="tel"
                autoComplete="off"
                onChange={(event) => setDraft({ ...draft, employer_phone: event.target.value })}
              />
            </Field>
          ) : null}
          <div className="who-actions">
            <Button type="submit" kind="primary" pending={pending} disabled={pending}>
              {editing ? "保存修改" : "添加工作经历"}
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
    </Screen>
  );
}

function resumeError(error: unknown): string {
  const message = formatError(error);
  if (message.includes("413")) return "照片太大，请换一张更小的图";
  if (message.includes("legal name")) return "姓名最长 40 个字，不能包含控制字符。";
  if (message.includes("gender")) return "性别请选男或女，或留空。";
  if (message.includes("hukou")) return "户口所在地最长 80 个字。";
  if (message.includes("id number")) return "身份证号请填 15 位数字，或 18 位数字（最后一位可以是 X）。";
  if (message.includes("contact must")) return "联系方式最长 80 个字。";
  if (message.includes("introduction")) return "个人介绍最长 2000 字，不能包含控制字符。";
  if (message.includes("specialty")) return "特长说明最长 2000 字，不能包含控制字符。";
  if (message.includes("extra note")) return "其它补充最长 2000 字，不能包含控制字符。";
  if (message.includes("description must")) return "工作介绍最长 1000 字。";
  if (message.includes("employer phone")) return "雇主电话请填中国大陆手机号（1 开头的 11 位）或座机（0 加区号和号码，可以带一个短横线）。";
  if (message.includes("start must")) return "开始时间请写成 YYYY-MM，例如 2024-03。";
  if (message.includes("end must not")) return "结束时间不能早于开始时间。";
  if (message.includes("end must")) return "结束时间请写成 YYYY-MM，或留空表示至今。";
  if (message.includes("at most 30")) return "最多保存 30 条工作经历。";
  return message;
}
