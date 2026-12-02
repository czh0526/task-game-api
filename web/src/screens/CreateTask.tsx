import { useState } from "react";
import {
  createIdempotencyKey,
  type AssigneePolicy,
  type Task,
  type TaskCreate,
  type TaskEmployment,
  type TaskRecurrence,
  type TaskUrgency,
} from "taskgame-client";
import { useApp } from "../context";
import {
  EMPLOYMENT_LABEL,
  EXECUTOR_REQUIREMENT_PRESETS,
  RECURRENCE_LABEL,
  URGENCY_LABEL,
  formatError,
  parseIntStrict,
  validUserId,
} from "../format";
import { InvitePicker } from "../friends";
import {
  EXAMPLE_MILESTONES,
  MAX_MILESTONES,
  buildPayment,
  defaultMilestones,
  evenMilestoneAmounts,
  milestoneSumLabel,
  nextMilestoneId,
  remainderAmount,
} from "../paymentForm";
import type { MilestoneDraft, PaymentModeName } from "../paymentForm";
import { href, useRoute } from "../route";
import { PRESETS } from "../settings";
import { Button, ErrorNote, Field, OkNote, Screen, StatusPill } from "../ui";

interface FormState {
  title: string;
  description: string;
  keywords: string;
  location: string;
  latitude: string;
  longitude: string;
  urgency: TaskUrgency;
  recurrence: TaskRecurrence;
  employment: TaskEmployment | "";
  executorRequirements: string;
  amount: string;
  deadline: string;
  quality: string;
  reviewHours: string;
  policy: "open" | "specific" | "criteria";
  policyUsers: string;
  minAbility: string;
  paymentMode: PaymentModeName;
  milestones: MilestoneDraft[];
}

export function CreateTask() {
  const { client, clientError, settings } = useApp();
  const route = useRoute();
  const routeEmployment = route.name === "new" ? route.employment ?? "" : "";
  const [form, setForm] = useState<FormState>(() => ({
    title: "",
    description: "",
    keywords: "",
    location: "",
    latitude: "",
    longitude: "",
    urgency: "other",
    recurrence: "one_time",
    employment: routeEmployment,
    executorRequirements: "",
    amount: "500",
    deadline: defaultDeadlineLocal(),
    quality: "达到书面验收标准",
    reviewHours: "72",
    policy: "open",
    policyUsers: "",
    minAbility: "0",
    paymentMode: "one_shot",
    milestones: [],
  }));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"create" | "fund" | null>(null);
  const [created, setCreated] = useState<Task | null>(null);

  function patch(partial: Partial<FormState>) {
    setCreated(null);
    setForm((prev) => ({ ...prev, ...partial }));
  }

  function fillExample() {
    patch({
      amount: "500",
      deadline: defaultDeadlineLocal(),
      quality: "达到书面验收标准",
      reviewHours: "72",
      ...(form.paymentMode === "milestone" ? { milestones: EXAMPLE_MILESTONES.map((row) => ({ ...row })) } : {}),
      title: "翻译发布说明",
      description: "把 v0.1 发布说明从中文译成英文。",
      location: "远程",
      urgency: "within_week",
      executorRequirements: "human, experienced",
    });
  }

  function toggleRequirement(value: string) {
    const current = form.executorRequirements
      .split(/[\s,，、]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    const next = current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
    patch({ executorRequirements: next.join(", ") });
  }

  function updateMilestone(index: number, partial: Partial<MilestoneDraft>) {
    setCreated(null);
    setForm((prev) => ({
      ...prev,
      milestones: prev.milestones.map((row, i) => (i === index ? { ...row, ...partial } : row)),
    }));
  }

  function removeMilestone(index: number) {
    setCreated(null);
    setForm((prev) => ({ ...prev, milestones: prev.milestones.filter((_, i) => i !== index) }));
  }

  function addMilestone() {
    setCreated(null);
    setForm((prev) => {
      if (prev.milestones.length >= MAX_MILESTONES) return prev;
      return {
        ...prev,
        milestones: [
          ...prev.milestones,
          { id: nextMilestoneId(prev.milestones), amount: remainderAmount(prev.amount, prev.milestones), condition: "" },
        ],
      };
    });
  }

  function splitMilestones() {
    const amount = parseIntStrict(form.amount);
    if (amount === null || amount < 0 || form.milestones.length === 0) {
      setError("金额需要是非负整数，才能均分到各阶段");
      return;
    }
    const parts = evenMilestoneAmounts(amount, form.milestones.length);
    setError(null);
    setCreated(null);
    setForm((prev) => ({
      ...prev,
      milestones: prev.milestones.map((row, index) => ({ ...row, amount: String(parts[index] ?? 0) })),
    }));
  }

  async function onCreate() {
    if (!client) return;
    const built = buildTask(form);
    if (typeof built === "string") {
      setError(built);
      return;
    }
    setPending("create");
    setError(null);
    try {
      const task = await client.createTask(built, { idempotencyKey: createIdempotencyKey("create") });
      setCreated(task);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setPending(null);
    }
  }

  async function onFund() {
    if (!client || !created) return;
    setPending("fund");
    setError(null);
    try {
      const task = await client.fundTask(created.id, { idempotencyKey: createIdempotencyKey("fund") });
      setCreated(task);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setPending(null);
    }
  }

  const actingAsPublisher = settings.userId === PRESETS.publisher.userId && settings.authMode === "apiKey" && settings.apiKey === PRESETS.publisher.apiKey;
  const milestoneMode = form.paymentMode === "milestone";
  const sumLine = milestoneSumLabel(form.amount, form.milestones);

  return (
    <Screen title="发布需求" lede="发布一项家政需求。创建后状态是 draft。注资把 payment.amount 放进托管，状态变为 open。分阶段需求同样一次注资全部金额。">
      <ErrorNote message={client ? error : clientError} />
      {!actingAsPublisher ? (
        <p className="banner warn">
          当前调用身份是 <code className="mono">{settings.userId || "未填写"}</code>
          。任务的 publisher_id 以密钥对应的用户为准。演示三条路径时，先在左侧切换到雇主开发密钥。
        </p>
      ) : null}

      <div className="tabs">
        <button type="button" className="btn ghost" onClick={fillExample}>
          填入示例
        </button>
      </div>

      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          void onCreate();
        }}
      >
        <Field label="标题 title">
          <input value={form.title} maxLength={200} onChange={(event) => patch({ title: event.target.value })} required />
        </Field>
        <Field label="说明 description">
          <textarea value={form.description} rows={4} maxLength={20000} onChange={(event) => patch({ description: event.target.value })} required />
        </Field>
        <Field
          label="关键字 keywords"
          hint="用逗号或空格分隔，用于首页按关键字分类。最多 20 个，每个不超过 64 字节，自动去重。"
        >
          <input
            value={form.keywords}
            placeholder="设计, 文案, 前端"
            onChange={(event) => patch({ keywords: event.target.value })}
          />
        </Field>

        <div className="card">
          <h2>任务属性 attributes</h2>
          <p className="hint">这些属性用于首页展示与筛选。报酬额仍由上面的 payment.amount 决定。</p>
          <div className="form-grid">
            <Field label="位置 location" hint="例如「远程」「北京」，最多 128 字节">
              <input value={form.location} placeholder="远程" onChange={(event) => patch({ location: event.target.value })} />
            </Field>
            <Field label="纬度 latitude" hint="经度纬度要一起填，首页才能按距离筛选">
              <input
                type="number"
                step="any"
                min={-90}
                max={90}
                placeholder="39.9042"
                value={form.latitude}
                onChange={(event) => patch({ latitude: event.target.value })}
              />
            </Field>
            <Field label="经度 longitude">
              <input
                type="number"
                step="any"
                min={-180}
                max={180}
                placeholder="116.4074"
                value={form.longitude}
                onChange={(event) => patch({ longitude: event.target.value })}
              />
            </Field>
            <Field label="坐标定位">
              <button
                type="button"
                className="btn secondary"
                onClick={() => {
                  if (!navigator.geolocation) return;
                  navigator.geolocation.getCurrentPosition(
                    (pos) => patch({ latitude: pos.coords.latitude.toFixed(4), longitude: pos.coords.longitude.toFixed(4) }),
                    () => {},
                  );
                }}
              >
                使用我的当前位置
              </button>
            </Field>
            <Field label="完成时限 urgency">
              <select value={form.urgency} onChange={(event) => patch({ urgency: event.target.value as TaskUrgency })}>
                {Object.entries(URGENCY_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="重复周期 recurrence">
              <select value={form.recurrence} onChange={(event) => patch({ recurrence: event.target.value as TaskRecurrence })}>
                {Object.entries(RECURRENCE_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="用工类型" hint="全职或兼职，用于「找全职 / 找兼职」筛选">
              <select
                value={form.employment}
                onChange={(event) => patch({ employment: event.target.value as TaskEmployment | "" })}
              >
                <option value="">未指定</option>
                {Object.entries(EMPLOYMENT_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field
            label="完成者条件 executor_requirements"
            hint="点击常用标签或自行输入，用逗号或空格分隔。最多 20 个，自动去重。"
          >
            <input
              value={form.executorRequirements}
              placeholder="human, experienced"
              onChange={(event) => patch({ executorRequirements: event.target.value })}
            />
          </Field>
          <div className="preset-chips">
            {EXECUTOR_REQUIREMENT_PRESETS.map((item) => {
              const selected = form.executorRequirements
                .split(/[\s,，、]+/)
                .map((s) => s.trim())
                .filter(Boolean)
                .includes(item.value);
              return (
                <button
                  key={item.value}
                  type="button"
                  className={selected ? "preset-chip on" : "preset-chip"}
                  onClick={() => toggleRequirement(item.value)}
                  title={item.value}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="form-grid">
          <Field
            label="金额 payment.amount"
            hint={milestoneMode ? "模拟积分。这是托管总额，各阶段 amount 相加必须等于它" : "模拟积分，一次性拨付"}
          >
            <input value={form.amount} inputMode="numeric" onChange={(event) => patch({ amount: event.target.value })} required />
          </Field>
          <Field label="验收截止 acceptance.deadline">
            <input type="datetime-local" value={form.deadline} onChange={(event) => patch({ deadline: event.target.value })} required />
          </Field>
          <Field label="复核时限 review_hours" hint="默认 72，范围 1–2160">
            <input value={form.reviewHours} inputMode="numeric" onChange={(event) => patch({ reviewHours: event.target.value })} />
          </Field>
        </div>
        <Field label="验收标准 acceptance.quality">
          <input value={form.quality} maxLength={2000} onChange={(event) => patch({ quality: event.target.value })} required />
        </Field>
        <fieldset>
          <legend>谁可以接 assignee_policy</legend>
          {(
            [
              ["open", "开放"],
              ["criteria", "能力门槛"],
              ["specific", "指定人"],
            ] as const
          ).map(([value, label]) => (
            <label className="choice" key={value}>
              <input
                type="radio"
                name="policy"
                value={value}
                checked={form.policy === value}
                onChange={() => patch({ policy: value })}
              />
              <span>
                {label} <span className="en">{value}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {form.policy === "specific" ? (
          <>
            <InvitePicker
              value={form.policyUsers}
              onChange={(next) => patch({ policyUsers: next })}
              label="指定用户"
            />
            <p className="hint">按昵称选择，注资后会给他们发邀请。</p>
          </>
        ) : null}
        {form.policy === "criteria" ? (
          <Field label="最低能力分 min_ability" hint="接任务时能力分必须达到这个数。">
            <input value={form.minAbility} inputMode="numeric" onChange={(event) => patch({ minAbility: event.target.value })} />
          </Field>
        ) : null}
        <fieldset>
          <legend>报酬方式 payment.mode</legend>
          {(
            [
              ["one_shot", "一次性"],
              ["milestone", "分阶段"],
            ] as const
          ).map(([value, label]) => (
            <label className="choice" key={value}>
              <input
                type="radio"
                name="payment_mode"
                value={value}
                checked={form.paymentMode === value}
                onChange={() => {
                  if (value === "milestone" && form.milestones.length === 0) {
                    patch({ paymentMode: value, milestones: defaultMilestones(form.amount) });
                    return;
                  }
                  patch({ paymentMode: value });
                }}
              />
              <span>
                {label} <span className="en">{value}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {milestoneMode ? (
          <div className="card">
            <h2>分阶段 milestones</h2>
            <p className="hint">
              先填报酬总额，再把金额拆到 1–20 个阶段。每个阶段需要 id（<code className="mono">[A-Za-z0-9_-]</code>，任务内唯一）、amount（非负整数）和 condition（必填，最多 500 字节）。请求不带 status，服务端记为 pending。阶段合计必须等于 payment.amount。增加阶段时，还没分完的差额会填进新行。确认时只拨付该阶段，注资仍是总额这一笔。
            </p>
            <p className={sumLine.matched ? "hint" : "banner warn"}>{sumLine.text}</p>
            {form.milestones.map((row, index) => (
              <div className="milestone-row" key={index}>
                <Field label="阶段 id">
                  <input
                    value={row.id}
                    maxLength={64}
                    spellCheck={false}
                    placeholder="m1"
                    onChange={(event) => updateMilestone(index, { id: event.target.value })}
                  />
                </Field>
                <Field label="金额 amount">
                  <input
                    value={row.amount}
                    inputMode="numeric"
                    onChange={(event) => updateMilestone(index, { amount: event.target.value })}
                  />
                </Field>
                <Field label="条件 condition">
                  <input
                    value={row.condition}
                    maxLength={500}
                    placeholder="这一阶段怎样算完成"
                    onChange={(event) => updateMilestone(index, { condition: event.target.value })}
                  />
                </Field>
                <Button type="button" kind="ghost" disabled={form.milestones.length <= 1} onClick={() => removeMilestone(index)}>
                  移除
                </Button>
              </div>
            ))}
            <div className="toolbar">
              <Button type="button" kind="secondary" disabled={form.milestones.length >= MAX_MILESTONES} onClick={addMilestone}>
                增加阶段
              </Button>
              <Button type="button" kind="ghost" onClick={splitMilestones}>
                按报酬均分
              </Button>
            </div>
          </div>
        ) : null}

        <div className="toolbar">
          <Button type="submit" kind="primary" pending={pending === "create"} disabled={!client || pending !== null}>
            创建草稿
          </Button>
        </div>
      </form>

      {created ? (
        <div className="card result">
          <div className="task-top">
            <StatusPill status={created.status} />
          </div>
          <h2>{created.title}</h2>
          <p>
            <code className="mono">{created.id}</code>
          </p>
          <OkNote message={created.status === "draft" ? "草稿已创建，可以注资。" : `当前状态 ${created.status}。`} />
          <div className="toolbar">
            <Button type="button" kind="primary" pending={pending === "fund"} disabled={created.status !== "draft" || pending !== null} onClick={() => void onFund()}>
              注资
            </Button>
            <a className="btn secondary" href={href.task(created.id)}>
              打开详情
            </a>
          </div>
        </div>
      ) : null}
    </Screen>
  );
}

function splitTags(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[\s,，、]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

function buildTask(form: FormState): TaskCreate | string {
  const title = form.title.trim();
  const description = form.description.trim();
  const quality = form.quality.trim();
  if (!title) return "请填写标题";
  if (!description) return "请填写说明";
  if (!quality) return "请填写验收标准";
  const keywords = splitTags(form.keywords);
  if (keywords.length > 20) return "关键字最多 20 个";
  if (keywords.some((item) => new TextEncoder().encode(item).length > 64)) return "每个关键字不超过 64 字节";
  const executorRequirements = splitTags(form.executorRequirements);
  if (executorRequirements.length > 20) return "完成者条件最多 20 个";
  if (executorRequirements.some((item) => new TextEncoder().encode(item).length > 64)) return "每个完成者条件不超过 64 字节";
  if (new TextEncoder().encode(form.location.trim()).length > 128) return "位置不超过 128 字节";
  const hasLat = form.latitude.trim() !== "";
  const hasLng = form.longitude.trim() !== "";
  if (hasLat !== hasLng) return "经纬度需要一起填写";
  let latitude: number | undefined;
  let longitude: number | undefined;
  if (hasLat) {
    latitude = Number(form.latitude);
    longitude = Number(form.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return "经纬度格式不正确";
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return "经纬度超出范围";
  }
  const attributes = {
    location: form.location.trim(),
    ...(latitude !== undefined ? { latitude, longitude } : {}),
    urgency: form.urgency,
    recurrence: form.recurrence,
    ...(form.employment ? { employment: form.employment } : {}),
    executor_requirements: executorRequirements,
  };
  const payment = buildPayment({
    mode: form.paymentMode,
    amountText: form.amount,
    milestones: form.milestones,
  });
  if (typeof payment === "string") return payment;
  const reviewHours = parseIntStrict(form.reviewHours);
  if (reviewHours === null || reviewHours < 1 || reviewHours > 2160) return "review_hours 需要是 1 到 2160 的整数";
  let deadline: string;
  try {
    deadline = localInputToRfc3339(form.deadline);
  } catch (error) {
    return error instanceof Error ? error.message : "截止时间无效";
  }
  const acceptance = { deadline, quality, review_hours: reviewHours };
  let assignee_policy: AssigneePolicy;
  if (form.policy === "specific") {
    const userIds = form.policyUsers
      .split(/[\s,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (userIds.length === 0) return "指定人需要至少一个用户 id";
    if (userIds.some((id) => !validUserId(id))) return "user_ids 里有无效的用户 id";
    assignee_policy = { type: "specific", user_ids: userIds };
  } else if (form.policy === "criteria") {
    const minAbility = parseIntStrict(form.minAbility);
    if (minAbility === null || minAbility < 0) return "min_ability 需要是非负整数";
    assignee_policy = { type: "criteria", min_ability: minAbility };
  } else {
    assignee_policy = { type: "open" };
  }
  return { title, description, keywords, attributes, payment, acceptance, assignee_policy };
}

function defaultDeadlineLocal(): string {
  const date = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function localInputToRfc3339(value: string): string {
  if (!value) throw new Error("请填写验收截止时间");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("截止时间无效");
  if (date.getTime() <= Date.now()) throw new Error("验收截止时间需要晚于现在");
  return date.toISOString();
}
