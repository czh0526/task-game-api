import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ListTasksQuery, Task, TaskEmployment, TaskStatus } from "taskgame-client";
import { isSignedIn } from "../client";
import { useApp } from "../context";
import { EMPLOYMENT_LABEL, STATUS_LABEL, formatError, isAbort } from "../format";
import { href } from "../route";
import { ErrorNote, Screen, StatusPill } from "../ui";

const PUBLISHED_STATUSES: TaskStatus[] = ["open", "assigning", "active", "in_review", "settled", "cancelled"];
const APPLIED_STATUSES: TaskStatus[] = ["open", "assigning", "active", "in_review"];
const SORTS = [
  ["recent", "最新发布"],
  ["deadline_asc", "截止时间最近"],
] as const;

type Tab = "published" | "available" | "applied";
type Sort = "" | "recent" | "deadline_asc";

const TABS: Array<[Tab, string]> = [
  ["published", "我发布的"],
  ["available", "我能接的"],
  ["applied", "我申请接的"],
];

const RELATION_LABEL: Record<Tab, string> = {
  published: "我发布",
  available: "可接",
  applied: "我申请",
};

function statusesFor(tab: Tab): TaskStatus[] {
  return tab === "applied" ? APPLIED_STATUSES : PUBLISHED_STATUSES;
}

function listQuery(
  tab: Tab,
  q: string,
  status: "" | TaskStatus,
  employment: "" | TaskEmployment,
  keyword: string,
  sort: Sort,
  cursor?: string,
): ListTasksQuery {
  const query: ListTasksQuery = { scope: tab, limit: 50 };
  if (q) query.q = q;
  // scope=available 由服务端强制 open/assigning，不传 status。
  if (status && tab !== "available") query.status = status;
  if (employment) query.employment = employment;
  if (keyword) query.keyword = keyword;
  if (sort) query.sort = sort;
  if (cursor) query.cursor = cursor;
  return query;
}

export function MyTasks() {
  const { client, clientError, settings } = useApp();
  const signedIn = isSignedIn(settings);
  const [tab, setTab] = useState<Tab>("published");
  const [qDraft, setQDraft] = useState("");
  const [q, setQ] = useState("");
  const [keywordDraft, setKeywordDraft] = useState("");
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState<"" | TaskStatus>("");
  const [employment, setEmployment] = useState<"" | TaskEmployment>("");
  const [sort, setSort] = useState<Sort>("");
  const [items, setItems] = useState<Task[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const requestSeq = useRef(0);

  useEffect(() => {
    if (!client) return;
    const seq = ++requestSeq.current;
    const ac = new AbortController();
    setItems([]);
    setNextCursor(null);
    setLoading(true);
    setError(null);
    client
      .listTasks(listQuery(tab, q, status, employment, keyword, sort), { signal: ac.signal })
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
  }, [client, tab, q, status, employment, keyword, sort, reloadToken]);

  async function loadMore() {
    if (!client || !nextCursor) return;
    const seq = requestSeq.current;
    const cursor = nextCursor;
    setLoading(true);
    setError(null);
    try {
      const page = await client.listTasks(listQuery(tab, q, status, employment, keyword, sort, cursor));
      if (seq !== requestSeq.current) return;
      setItems((prev) => [...prev, ...page.items]);
      setNextCursor(page.next_cursor || null);
    } catch (err) {
      if (!isAbort(err) && seq === requestSeq.current) setError(formatError(err));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }

  function changeTab(next: Tab) {
    setTab(next);
    // 切页时丢弃上一页签的状态，避免把已结束状态带给仅列进行中的「我申请接的」。
    setStatus("");
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQ(qDraft.trim());
    setKeyword(keywordDraft.trim());
  }

  function clearFilters() {
    setQDraft("");
    setQ("");
    setKeywordDraft("");
    setKeyword("");
    setStatus("");
    setEmployment("");
    setSort("");
  }

  return (
    <Screen
      title="我的需求"
      lede="「我发布的」是我发布的需求；「我能接的」是待接单或待指定且我还没申请的需求；「我申请接的」只列我申请过且仍在进行中的需求。可按标题/描述全文、精确关键字、状态、用工和排序检索。"
    >
      <ErrorNote message={client ? error : clientError} />
      <div className="toolbar">
        <div className="tabs" role="tablist">
          {TABS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={tab === value ? "tab on" : "tab"}
              onClick={() => changeTab(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="btn ghost" onClick={() => setReloadToken((value) => value + 1)}>
          刷新
        </button>
      </div>

      <form className="toolbar my-tasks-search" onSubmit={onSubmit}>
        <label className="inline">
          全文
          <input
            value={qDraft}
            onChange={(event) => setQDraft(event.target.value)}
            placeholder="标题 / 描述 / 关键字"
          />
        </label>
        <label className="inline">
          精确关键字
          <input
            value={keywordDraft}
            onChange={(event) => setKeywordDraft(event.target.value)}
            placeholder="keyword"
          />
        </label>
        {tab !== "available" ? (
          <label className="inline">
            状态
            <select
              value={status}
              onChange={(event) => {
                const value = event.target.value;
                setStatus(statusesFor(tab).find((item) => item === value) ?? "");
              }}
            >
              <option value="">全部</option>
              {statusesFor(tab).map((item) => (
                <option key={item} value={item}>
                  {STATUS_LABEL[item]} {item}
                </option>
              ))}
            </select>
          </label>
        ) : null}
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
        <label className="inline">
          排序
          <select
            value={sort}
            onChange={(event) => {
              const value = event.target.value;
              setSort(SORTS.find(([item]) => item === value)?.[0] ?? "");
            }}
          >
            <option value="">默认</option>
            {SORTS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn secondary">
          搜索
        </button>
        <button type="button" className="btn ghost" onClick={clearFilters}>
          清空
        </button>
      </form>

      {items.length === 0 && !loading ? <p className="empty">没有符合条件的任务。</p> : null}
      <ul className="task-list">
        {items.map((task) => (
          <li key={task.id}>
            <a href={href.task(task.id)}>
              <div className="task-top">
                <StatusPill status={task.status} />
                <span className="relation">{RELATION_LABEL[tab]}</span>
              </div>
              <h2>{task.title}</h2>
              <p className="meta">
                <span>{task.attributes?.employment ? EMPLOYMENT_LABEL[task.attributes.employment] : "用工未指定"}</span>
                <span>{STATUS_LABEL[task.status]}</span>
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
