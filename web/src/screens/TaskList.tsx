import { useEffect, useRef, useState } from "react";
import type { ListTasksQuery, Task, TaskEmployment, TaskStatus } from "taskgame-client";
import { isSignedIn } from "../client";
import { useApp } from "../context";
import { EMPLOYMENT_LABEL, PAYMENT_MODE_LABEL, STATUS_LABEL, formatCredits, formatError, isAbort } from "../format";
import { href, useRoute } from "../route";
import { ErrorNote, Screen, StatusPill } from "../ui";

const STATUSES: TaskStatus[] = ["draft", "open", "active", "in_review", "disputed", "settled", "cancelled"];

type Tab = "all" | "published" | "open" | "mine";

function listQuery(
  status: "" | TaskStatus,
  employment: "" | TaskEmployment,
  tab: Tab,
  cursor?: string,
): ListTasksQuery {
  const query: ListTasksQuery = { limit: 50 };
  if (cursor) query.cursor = cursor;
  if (status) query.status = status;
  if (employment) query.employment = employment;
  if (tab === "open") query.assignable = "me";
  return query;
}

export function TaskList() {
  const { client, clientError, settings } = useApp();
  const signedIn = isSignedIn(settings);
  const route = useRoute();
  const routeEmployment = route.name === "tasks" ? route.employment ?? "" : "";
  const [items, setItems] = useState<Task[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<"" | TaskStatus>("");
  const [employment, setEmployment] = useState<"" | TaskEmployment>(routeEmployment);
  const [tab, setTab] = useState<Tab>("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const requestSeq = useRef(0);

  useEffect(() => {
    setEmployment(routeEmployment);
  }, [routeEmployment]);

  useEffect(() => {
    if (!client) return;
    const seq = ++requestSeq.current;
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    client
      .listTasks(listQuery(status, employment, tab), { signal: ac.signal })
      .then((page) => {
        if (ac.signal.aborted || seq !== requestSeq.current) return;
        setItems(page.items);
        setNextCursor(page.next_cursor || null);
      })
      .catch((err: unknown) => {
        if (isAbort(err) || seq !== requestSeq.current) return;
        setError(formatError(err));
      })
      .finally(() => {
        if (!ac.signal.aborted && seq === requestSeq.current) setLoading(false);
      });
    return () => ac.abort();
  }, [client, status, employment, tab, reloadToken]);

  async function loadMore() {
    if (!client || !nextCursor) return;
    const seq = requestSeq.current;
    const cursor = nextCursor;
    setLoading(true);
    setError(null);
    try {
      const page = await client.listTasks(listQuery(status, employment, tab, cursor));
      if (seq !== requestSeq.current) return;
      setItems((prev) => [...prev, ...page.items]);
      setNextCursor(page.next_cursor || null);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(formatError(err));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }

  const visible = items.filter((task) => matchesTab(task, tab, settings.userId));

  return (
    <Screen
      title="需求列表"
      lede={
        signedIn
          ? "「可接任务」向服务端要 assignable=me。其他页签仍加载市场，再按雇主和参与关系在本地过滤。状态和用工筛选会传给 listTasks。"
          : "公开浏览家政需求；状态和用工筛选会传给 listTasks。登录后可查看可接的单、我发布的和我参与的。"
      }
    >
      <ErrorNote message={client ? error : clientError} />
      <div className="toolbar">
        <div className="tabs" role="tablist">
          {(signedIn
            ? ([
                ["all", "全部"],
                ["published", "我发布的"],
                ["open", "可接任务"],
                ["mine", "我参与的"],
              ] as const)
            : ([["all", "全部"]] as const)
          ).map(([value, label]) => (
            <button key={value} type="button" className={tab === value ? "tab on" : "tab"} onClick={() => setTab(value)}>
              {label}
            </button>
          ))}
        </div>
        <label className="inline">
          状态
          <select
            value={status}
            onChange={(event) => {
              const value = event.target.value;
              setStatus(STATUSES.find((item) => item === value) ?? "");
            }}
          >
            <option value="">全部</option>
            {STATUSES.map((item) => (
              <option key={item} value={item}>
                {STATUS_LABEL[item]} {item}
              </option>
            ))}
          </select>
        </label>
        <label className="inline">
          用工
          <select
            value={employment}
            onChange={(event) => {
              const value = event.target.value;
              setEmployment(value in EMPLOYMENT_LABEL ? (value as TaskEmployment) : "");
            }}
          >
            <option value="">全部</option>
            {Object.entries(EMPLOYMENT_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn ghost" onClick={() => setReloadToken((value) => value + 1)}>
          刷新
        </button>
      </div>

      {visible.length === 0 && !loading ? <p className="empty">这一页没有符合的任务。</p> : null}
      <ul className="task-list">
        {visible.map((task) => (
          <li key={task.id}>
            <a href={href.task(task.id)}>
              <div className="task-top">
                <StatusPill status={task.status} />
                <span className="relation">{relationLabel(task, settings.userId)}</span>
              </div>
              <h2>{task.title}</h2>
              <p className="meta">
                <span>{formatCredits(task.payment.amount)}</span>
                <span>{PAYMENT_MODE_LABEL[task.payment.mode] ?? task.payment.mode}</span>
                <span className="en">{task.payment.mode}</span>
                <code className="mono">{task.id}</code>
              </p>
            </a>
          </li>
        ))}
      </ul>
      <div className="toolbar">
        <button type="button" className="btn secondary" disabled={!nextCursor || loading} onClick={() => void loadMore()}>
          {loading ? "加载中…" : nextCursor ? "加载更多" : "没有更多"}
        </button>
        <a className="btn primary" href={signedIn ? href.newTask : href.login}>
          {signedIn ? "发布需求" : "登录后发布"}
        </a>
      </div>
    </Screen>
  );
}

function matchesTab(task: Task, tab: Tab, userId: string): boolean {
  if (tab === "all" || tab === "open") return true;
  if (tab === "published") return task.publisher_id === userId;
  if (tab === "mine") {
    return (task.executor_ids ?? []).includes(userId);
  }
  if (task.publisher_id === userId) return false;
  if ((task.executor_ids ?? []).includes(userId)) return false;
  return task.status === "open" && (task.executor_ids ?? []).length === 0;
}

function relationLabel(task: Task, userId: string): string {
  if (task.publisher_id === userId) return "我发布";
  if ((task.executor_ids ?? []).includes(userId)) return "我参与";
  return "";
}
