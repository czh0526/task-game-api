import { useEffect, useState } from "react";
import {
  createIdempotencyKey,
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
  employmentFromKeyword,
  URGENCY_LABEL,
  formatError,
} from "../format";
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
}

export function CreateTask() {
  const { client, clientError, settings } = useApp();
  const route = useRoute();
  const routeEmployment = route.name === "new" ? route.employment ?? "" : "";
  const routeKeyword = route.name === "new" ? route.keyword ?? "" : "";
  const [form, setForm] = useState<FormState>(() => ({
    title: "",
    description: "",
    keywords: routeKeyword,
    location: "",
    latitude: "",
    longitude: "",
    urgency: "other",
    recurrence: "one_time",
    employment: routeEmployment || employmentFromKeyword(routeKeyword),
    executorRequirements: "",
  }));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState<Task | null>(null);

  // The publish screen is reused when the hash changes from one dropdown
  // category to another, so the initial state alone cannot follow the URL.
  useEffect(() => {
    if (route.name !== "new") return;
    setForm((prev) => {
      const employment = routeEmployment || employmentFromKeyword(routeKeyword);
      if (prev.keywords === routeKeyword && prev.employment === employment) return prev;
      return { ...prev, keywords: routeKeyword, employment };
    });
  }, [route.name, routeKeyword, routeEmployment]);

  function patch(partial: Partial<FormState>) {
    setCreated(null);
    setForm((prev) => ({ ...prev, ...partial }));
  }

  function fillExample() {
    patch({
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

  async function onCreate() {
    if (!client) return;
    const built = buildTask(form);
    if (typeof built === "string") {
      setError(built);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const task = await client.createTask(built, { idempotencyKey: createIdempotencyKey("create") });
      setCreated(task);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setPending(false);
    }
  }

  const actingAsPublisher = settings.userId === PRESETS.publisher.userId && settings.authMode === "apiKey" && settings.apiKey === PRESETS.publisher.apiKey;

  return (
    <Screen title="发布需求" lede="发布一项家政需求。创建后任务直接开放，等待服务者主动接单。">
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
            onChange={(event) => {
              const keywords = event.target.value;
              patch({ keywords, employment: employmentFromKeyword(keywords) || form.employment });
            }}
          />
        </Field>

        <div className="card">
          <h2>任务属性 attributes</h2>
          <p className="hint">这些属性用于首页展示与筛选。</p>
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

        <div className="toolbar">
          <Button type="submit" kind="primary" pending={pending} disabled={!client || pending}>
            发布需求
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
          <OkNote message="已发布，等待服务者接单。" />
          <div className="toolbar">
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
  if (!title) return "请填写标题";
  if (!description) return "请填写说明";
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
  return { title, description, keywords, attributes };
}
