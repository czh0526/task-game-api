import { useCallback, useEffect, useRef, useState } from "react";
import { createIdempotencyKey, type NotificationRecord, type NotificationType } from "taskgame-client";
import { useApp } from "../context";
import { subscribeSignal } from "../eventStream";
import { formatError, formatTime, isAbort } from "../format";
import { UserRef } from "../names";
import { notifyUnreadRefresh } from "../readSync";
import { href } from "../route";
import { Button, ErrorNote, IdText, Screen, cx } from "../ui";

const PAGE_SIZE = 50;

const META: Record<NotificationType, { text: string; actorLabel: string; tone: string }> = {
  "task.applied": { text: "有人接了你的任务", actorLabel: "接单者", tone: "info" },
  "task.awarded": { text: "你被选中了", actorLabel: "发布者", tone: "ok" },
  "task.unselected": { text: "你接单了，但这次没有中选", actorLabel: "发布者", tone: "warn" },
};

/** `?task=tsk_…` narrows the list; linked from the task detail page. */
function taskFromHash(): string | null {
  const question = window.location.hash.indexOf("?");
  if (question < 0) return null;
  return new URLSearchParams(window.location.hash.slice(question + 1)).get("task")?.trim() || null;
}

export function Notifications() {
  const { client, clientError } = useApp();
  const [taskFilter, setTaskFilter] = useState<string | null>(taskFromHash);
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleCache = useRef(titles);
  titleCache.current = titles;
  const fetching = useRef(new Set<string>());

  useEffect(() => {
    const onChange = () => setTaskFilter(taskFromHash());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  // Notification rows carry ids only: re-read each task title once, deduped.
  const loadTitles = useCallback(
    async (ids: string[], signal?: AbortSignal) => {
      if (!client) return;
      const missing = [...new Set(ids)].filter(
        (id) => id && !titleCache.current[id] && !fetching.current.has(id),
      );
      if (missing.length === 0) return;
      for (const id of missing) fetching.current.add(id);
      const found = await Promise.all(
        missing.map(async (id) => {
          try {
            const task = await client.getTask(id, { signal });
            return [id, task.title] as const;
          } catch {
            return [id, ""] as const;
          } finally {
            fetching.current.delete(id);
          }
        }),
      );
      if (signal?.aborted) return;
      setTitles((prev) => {
        const next = { ...prev };
        for (const [id, title] of found) if (title) next[id] = title;
        return next;
      });
    },
    [client],
  );

  const query = useCallback(
    (cursor?: string) => ({
      limit: PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
      ...(taskFilter ? { task_id: taskFilter } : {}),
    }),
    [taskFilter],
  );

  const reload = useCallback(
    async (signal?: AbortSignal) => {
      if (!client) return;
      const [page, count] = await Promise.all([
        client.listNotifications(query(), { signal }),
        client.getNotificationUnreadCount({ signal }).catch(() => null),
      ]);
      if (signal?.aborted) return;
      setItems(page.items);
      setNextCursor(page.next_cursor ?? null);
      if (count) setUnread(count.unread_count);
      void loadTitles(page.items.map((note) => note.task_id), signal);
    },
    [client, loadTitles, query],
  );

  useEffect(() => {
    if (!client) return;
    const ac = new AbortController();
    const run = () => {
      reload(ac.signal).catch((err: unknown) => {
        if (!isAbort(err)) setError(formatError(err));
      });
    };
    run();
    const stopSignal = subscribeSignal(run);
    const onShow = () => {
      if (document.visibilityState === "visible") run();
    };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      ac.abort();
      stopSignal();
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, [client, reload]);

  async function mark(ids: string[] | null) {
    if (!client) return;
    setBusy(true);
    setError(null);
    try {
      await client.markNotificationsRead(
        ids ? { ids } : { all: true },
        { idempotencyKey: createIdempotencyKey(ids ? "read-one" : "read-all") },
      );
      notifyUnreadRefresh();
      const now = new Date().toISOString();
      setItems((prev) =>
        prev.map((note) =>
          !note.read_at && (!ids || ids.includes(note.id)) ? { ...note, read_at: now } : note,
        ),
      );
      setUnread((prev) => (ids ? Math.max(0, prev - ids.length) : 0));
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  async function loadMore() {
    if (!client || !nextCursor) return;
    setBusy(true);
    setError(null);
    try {
      const page = await client.listNotifications(query(nextCursor));
      setItems((prev) => [...prev, ...page.items]);
      setNextCursor(page.next_cursor ?? null);
      void loadTitles(page.items.map((note) => note.task_id));
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen title="通知中心" lede="接单、选定与落选的通知都在这里。点击一条通知会打开对应任务并自动标为已读。">
      {!client ? (
        <ErrorNote message={clientError} />
      ) : (
        <>
          <div className="notify-toolbar">
            <span className="notify-count">
              未读 <strong>{unread}</strong> 条
            </span>
            <Button
              type="button"
              kind="primary"
              pending={busy}
              disabled={busy || items.length === 0 || items.every((note) => Boolean(note.read_at))}
              onClick={() => void mark(null)}
            >
              全部标为已读
            </Button>
          </div>
          {taskFilter ? (
            <p className="hint">
              仅显示任务 <IdText value={taskFilter} /> 的通知 · <a href={href.notifications}>查看全部通知</a>
            </p>
          ) : null}
          <ErrorNote message={error} />
          {items.length === 0 ? (
            <p className="empty">还没有通知</p>
          ) : (
            <ul className="notify-list">
              {items.map((note) => {
                const meta = META[note.type];
                const title = titles[note.task_id] || note.task_id;
                return (
                  <li key={note.id} className={cx("notify-item", !note.read_at && "notify-unread")}>
                    <a
                      className="notify-open"
                      href={href.task(note.task_id)}
                      onClick={() => {
                        if (!note.read_at) void mark([note.id]);
                      }}
                    >
                      <span className={cx("notify-icon", `notify-${meta.tone}`)} aria-hidden="true">
                        <NotifyIcon type={note.type} />
                      </span>
                      <span className="notify-body">
                        <strong>{meta.text}</strong>
                        <span className="notify-task">{title}</span>
                        <time dateTime={note.created_at}>{formatTime(note.created_at)}</time>
                      </span>
                      {!note.read_at ? <span className="notify-dot" title="未读" aria-label="未读" /> : null}
                    </a>
                    <div className="notify-actor">
                      {meta.actorLabel}：<UserRef userId={note.actor_user_id} nameOnly />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {nextCursor ? (
            <div className="notify-more">
              <Button type="button" onClick={() => void loadMore()} pending={busy} disabled={busy}>
                加载更多
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Screen>
  );
}

function NotifyIcon({ type }: { type: NotificationType }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (type === "task.applied") {
    return (
      <svg {...common}>
        <circle cx="10" cy="8" r="3.2" />
        <path d="M3.5 19c.5-3.2 2.7-5 6.5-5 1.4 0 2.7.3 3.6 1" />
        <path d="M19 5.5v6M16 8.5h6" />
      </svg>
    );
  }
  if (type === "task.awarded") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="m8 12 2.8 2.8L16 9.5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 12h7" />
    </svg>
  );
}
