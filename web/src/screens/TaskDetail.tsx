import { useEffect, useState, type ReactNode } from "react";
import { createIdempotencyKey, type Message, type Task } from "taskgame-client";
import { Avatar } from "../Avatar";
import { isSignedIn } from "../client";
import { useApp } from "../context";
import { subscribeSignal } from "../eventStream";
import {
  EMPLOYMENT_LABEL,
  RECURRENCE_LABEL,
  STATUS_LABEL,
  URGENCY_LABEL,
  formatError,
  formatTime,
  isAbort,
} from "../format";
import { SenderName, UserRef } from "../names";
import { href } from "../route";
import { cancelReason, nextStep } from "../stageLoop";
import { stageTone, viewerHint, viewerLabel, viewerRole } from "../taskDetailView";
import { Button, ErrorNote, IdText, Screen, StatusPill, cx } from "../ui";

export function TaskDetail({ id }: { id: string }) {
  const { client, clientError, settings } = useApp();
  const signedIn = isSignedIn(settings);
  const [task, setTask] = useState<Task | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [chatText, setChatText] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [chatNote, setChatNote] = useState<string | null>(null);
  const [wasUnselected, setWasUnselected] = useState(false);

  // Stream frames carry no task payload; re-read the task so status changes
  // made by the other side show up without a manual refresh.
  useEffect(() => subscribeSignal(() => setReloadToken((value) => value + 1)), []);

  useEffect(() => {
    if (!client) return;
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    client
      .getTask(id, { signal: ac.signal })
      .then((next) => {
        if (!ac.signal.aborted) setTask(next);
      })
      .catch((err: unknown) => {
        if (isAbort(err)) return;
        setError(formatError(err));
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [client, id, reloadToken]);

  useEffect(() => {
    if (!client || !signedIn || !task?.chat_id) return;
    const ac = new AbortController();
    const chatId = task.chat_id;
    setChatNote(null);
    client
      .listMessages(chatId, { limit: 50 }, { signal: ac.signal })
      .then((page) => {
        if (!ac.signal.aborted) setMessages(page.items);
      })
      .catch((err: unknown) => {
        if (isAbort(err)) return;
        setMessages([]);
        setChatNote(formatError(err));
      });
    return () => ac.abort();
  }, [client, signedIn, task?.chat_id, task?.updated_at]);

  // The award writes an unselected row for every losing accepter. Check once
  // per (task, viewer) so a losing viewer sees why they can no longer act.
  useEffect(() => {
    const me = settings.userId;
    if (!client || !signedIn || !me || !task || task.status === "open" || task.status === "assigning") {
      setWasUnselected(false);
      return;
    }
    const ac = new AbortController();
    const taskId = task.id;
    client
      .listNotifications({ task_id: taskId, limit: 20 }, { signal: ac.signal })
      .then((page) => {
        if (!ac.signal.aborted) {
          setWasUnselected(page.items.some((note) => note.type === "task.unselected" && note.user_id === me));
        }
      })
      .catch((err: unknown) => {
        if (!isAbort(err)) setWasUnselected(false);
      });
    return () => ac.abort();
  }, [client, signedIn, task?.id, task?.status, settings.userId]);

  async function run(name: string, fn: () => Promise<Task>) {
    setPending(name);
    setError(null);
    try {
      const next = await fn();
      setTask(next);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setPending(null);
    }
  }

  if (!client) {
    return (
      <Screen title="任务详情">
        <ErrorNote message={clientError} />
      </Screen>
    );
  }
  if (loading && !task) {
    return (
      <Screen title="任务详情">
        <p className="empty">正在读取 {id} …</p>
      </Screen>
    );
  }
  if (!task) {
    return (
      <Screen title="任务详情">
        <ErrorNote message={error ?? "没有读到任务"} />
        <a className="btn secondary" href={href.tasks}>
          返回列表
        </a>
      </Screen>
    );
  }

  const me = settings.userId;
  const canAccept = acceptReason(task, me) === null;
  const canAward = awardReason(task, me) === null;
  const canComplete = completeReason(task, me) === null;
  const canConfirm = confirmReason(task, me) === null;
  const canCancel = cancelReason(task, me) === null;
  const operationCount = Number(canAccept) + Number(canComplete) + Number(canConfirm) + Number(canCancel);
  const role = viewerRole(task, me);
  const tone = stageTone(task.status);

  const award = async (userId: string) => {
    setPending(`award:${userId}`);
    setError(null);
    try {
      await client.awardTask(task.id, userId);
      // The stream frame has no task payload, so let the effect re-read it.
      setReloadToken((value) => value + 1);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setPending(null);
    }
  };

  return (
    <Screen title={task.title} className="task-detail-page">
      <div className="task-top">
        <StatusPill status={task.status} />
        <IdText value={task.id} />
        <a className="btn ghost" href={href.tasks}>
          返回列表
        </a>
      </div>
      <ErrorNote message={error} />

      <section className={cx("card", "task-hero", `tone-${tone}`)}>
        <div className="hero-main">
          <span className="hero-eyebrow">当前状态</span>
          <div className="hero-status">
            <strong>{STATUS_LABEL[task.status]}</strong>
            <span className="en">{task.status}</span>
          </div>
          <p className="hero-hint">{viewerHint(task, me)}</p>
          {wasUnselected ? (
            <p className="hero-unselected">
              你接单了这个任务，但发布者已选定其他服务者。
              <a href={`${href.notifications}?task=${encodeURIComponent(task.id)}`}>查看通知中心</a>
            </p>
          ) : null}
          <p className="hero-sub">流程：{nextStep(task.status)}</p>
        </div>
        <div className="hero-identity">
          <span className="identity-tag">{viewerLabel(role)}</span>
          <span className="identity-id">{me ? <UserRef userId={me} nameOnly /> : "未登录"}</span>
        </div>
      </section>

      <section className="card task-brief">
        <div className="section-head">
          <h2>任务描述</h2>
          <span className="section-count">执行前请先读完</span>
        </div>
        {task.description ? (
          <p className="task-brief-body">{task.description}</p>
        ) : (
          <p className="hint">雇主没有填写描述。执行前请在任务会话中确认具体要求。</p>
        )}
      </section>

      <div className="task-layout">
        <section className="card task-actions-card">
          <div className="section-head">
            <h2>你现在可以做</h2>
            <span className="section-count">{signedIn ? operationCount : "登录后可操作"}</span>
          </div>
          {!signedIn ? (
            <div className="op-empty">
              <p>登录后即可查看当前状态属于你的操作，并与对方沟通。</p>
              <a className="btn primary" href={`${href.login}?next=${encodeURIComponent(href.task(task.id))}`}>
                登录 / 注册
              </a>
            </div>
          ) : operationCount === 0 ? (
            <div className="op-empty">
              <span className="op-check" aria-hidden="true">✓</span>
              <p>当前没有需要你执行的操作。</p>
              <p className="hint">{viewerHint(task, me)}</p>
              {(task.status === "open" || task.status === "assigning") && (task.executor_ids ?? []).includes(me) ? (
                <p className="hint">已接单，等待发布者选定。</p>
              ) : null}
            </div>
          ) : (
            <div className="op-list">
              {canAccept ? (
                <Operation title="接单" description="接下这项家政需求，成为服务者。" primary>
                  <Button
                    type="button"
                    kind="primary"
                    pending={pending === "accept"}
                    disabled={pending !== null}
                    onClick={() =>
                      void run("accept", () => client.acceptTask(task.id, { idempotencyKey: createIdempotencyKey("accept") }))
                    }
                  >
                    接单
                  </Button>
                </Operation>
              ) : null}

              {canComplete ? (
                <Operation title="我已完成" description="完成服务后点这里，任务会进入待确认状态。" primary>
                  <Button
                    type="button"
                    kind="primary"
                    pending={pending === "complete"}
                    disabled={pending !== null}
                    onClick={() =>
                      void run("complete", () => client.completeTask(task.id, { idempotencyKey: createIdempotencyKey("complete") }))
                    }
                  >
                    我已完成
                  </Button>
                </Operation>
              ) : null}

              {canConfirm ? (
                <Operation title="确认完成" description="确认服务已完成，任务状态变为已完成。" primary>
                  <Button
                    type="button"
                    kind="primary"
                    pending={pending === "confirm"}
                    disabled={pending !== null}
                    onClick={() =>
                      void run("confirm", () => client.confirmTask(task.id, { idempotencyKey: createIdempotencyKey("confirm") }))
                    }
                  >
                    确认完成
                  </Button>
                </Operation>
              ) : null}

              {canCancel ? (
                <Operation title="取消任务" description="终止这项任务，任务状态变为已取消。" danger>
                  <Button
                    type="button"
                    kind="danger"
                    pending={pending === "cancel"}
                    disabled={pending !== null}
                    onClick={() => {
                      if (!window.confirm("确定取消这项任务吗？")) return;
                      void run("cancel", () => client.cancelTask(task.id, { idempotencyKey: createIdempotencyKey("cancel") }));
                    }}
                  >
                    取消任务
                  </Button>
                </Operation>
              ) : null}
            </div>
          )}
        </section>

        <aside className="card task-summary">
          <div className="section-head">
            <h2>需求速览</h2>
          </div>
          <div className="summary-grid">
            <Fact label="雇主" value={<UserRef userId={task.publisher_id} nameOnly />} />
            <Fact
              label={task.status === "open" || task.status === "assigning" ? "申请人" : "服务者"}
              value={
                (task.executor_ids ?? []).length === 0 ? (
                  task.status === "open" || task.status === "assigning" ? "暂无服务者接单" : "等待接单"
                ) : (
                  <span className="person-list">
                    {(task.executor_ids ?? []).map((userId) => (
                      <WorkerChip key={userId} userId={userId} />
                    ))}
                  </span>
                )
              }
            />
            <Fact label="位置" value={task.attributes?.location || "—"} />
            <Fact label="时限" value={URGENCY_LABEL[task.attributes?.urgency ?? "other"] ?? "—"} />
            <Fact label="周期" value={RECURRENCE_LABEL[task.attributes?.recurrence ?? "one_time"] ?? "—"} />
            <Fact
              label="用工类型"
              value={task.attributes?.employment ? EMPLOYMENT_LABEL[task.attributes.employment] ?? task.attributes.employment : "—"}
            />
            <Fact label="创建时间" value={formatTime(task.created_at)} />
            <Fact label="更新时间" value={formatTime(task.updated_at)} />
          </div>
          {(task.keywords ?? []).length > 0 ? (
            <div className="summary-tags">
              {(task.keywords ?? []).map((keyword) => (
                <span key={keyword} className="card-keyword">#{keyword}</span>
              ))}
            </div>
          ) : null}
        </aside>
      </div>

      {(task.status === "open" || task.status === "assigning") && canAward ? (
        <section className="card task-candidates">
          <div className="section-head">
            <h2>接单候选人</h2>
            <span className="section-count">选定后任务开始</span>
          </div>
          {(task.executor_ids ?? []).length === 0 ? (
            <p className="empty">暂无服务者接单</p>
          ) : (
            <ul className="candidate-list">
              {(task.executor_ids ?? []).map((userId) => (
                <li key={userId} className="candidate-row">
                  <WorkerChip userId={userId} />
                  <Button
                    type="button"
                    kind="primary"
                    pending={pending === `award:${userId}`}
                    disabled={pending !== null}
                    onClick={() => void award(userId)}
                  >
                    选定
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {task.chat_id ? (
        <Panel title="需求沟通" badge="雇主与服务者">
          <p className="hint">接单后自动创建，雇主与服务者可以在这里沟通。会话绑定 <IdText value={task.chat_id} />。</p>
          {!signedIn ? (
            <p className="hint">登录后可以查看消息并参与讨论。</p>
          ) : (
            <>
              {chatNote ? <p className="hint">{chatNote}</p> : null}
              {messages.length === 0 && !chatNote ? <p className="hint">还没有消息。</p> : null}
              <ul className="plain chat-inline">
                {messages.map((message) => (
                  <li key={message.id}>
                    <div className="chat-inline-head">
                      <Avatar userId={message.sender_id} className="bubble-avatar" />
                      <SenderName userId={message.sender_id} nameOnly />
                      <time dateTime={message.created_at}>{formatTime(message.created_at)}</time>
                    </div>
                    <div>{message.text || message.attachment_ref}</div>
                  </li>
                ))}
              </ul>
              <div className="chat-send">
                <input
                  aria-label="发一条消息"
                  value={chatText}
                  maxLength={8000}
                  placeholder="发一条消息…"
                  onChange={(event) => setChatText(event.target.value)}
                />
                <Button
                  type="button"
                  pending={pending === "chat"}
                  disabled={pending !== null || !chatText.trim()}
                  onClick={() =>
                    void (async () => {
                      if (!task.chat_id) return;
                      setPending("chat");
                      setError(null);
                      try {
                        const message = await client.postMessage(
                          task.chat_id,
                          { type: "text", text: chatText.trim() },
                          { idempotencyKey: createIdempotencyKey("task-chat") },
                        );
                        setMessages((prev) => [...prev, message]);
                        setChatText("");
                      } catch (err) {
                        setError(formatError(err));
                      } finally {
                        setPending(null);
                      }
                    })()
                  }
                >
                  发送
                </Button>
              </div>
            </>
          )}
        </Panel>
      ) : null}
    </Screen>
  );
}

/** A single, focused action. Only rendered when it is legal for the current viewer. */
function Operation({
  title,
  description,
  primary,
  danger,
  children,
}: {
  title: string;
  description: string;
  primary?: boolean;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cx("op", primary && "op-primary", danger && "op-danger")}>
      <div className="op-head">
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
      <div className="op-body">{children}</div>
    </div>
  );
}

/** Collapsible secondary information, with a badge telling what is inside. */
function Panel({
  title,
  badge,
  open = false,
  children,
}: {
  title: string;
  badge?: ReactNode;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="card task-panel" open={open}>
      <summary>
        <span className="panel-title">{title}</span>
        {badge ? <span className="panel-badge">{badge}</span> : null}
        <span className="panel-arrow" aria-hidden="true">⌄</span>
      </summary>
      <div className="panel-body">{children}</div>
    </details>
  );
}

function Fact({ label, value, raw }: { label: string; value: ReactNode; raw?: string }) {
  return (
    <div className="summary-item">
      <span className="fact-label">{label}</span>
      <strong title={raw}>{value}</strong>
    </div>
  );
}

function acceptReason(task: Task, me: string): string | null {
  if (!me) return "请在左侧填写当前用户 id";
  if (me === task.publisher_id) return "雇主不能接单自己的任务";
  if ((task.executor_ids ?? []).includes(me)) return "你已经接单过";
  if (task.status !== "open" && task.status !== "assigning") return "只有待接单或待指定的任务可以接单";
  return null;
}

function awardReason(task: Task, me: string): string | null {
  if (!me) return "请在左侧填写当前用户 id";
  if (me !== task.publisher_id) return "只有雇主可以选定服务者";
  if (task.status !== "open" && task.status !== "assigning") return "只有待接单或待指定的任务可以选定服务者";
  return null;
}

function completeReason(task: Task, me: string): string | null {
  if (!me) return "请在左侧填写当前用户 id";
  if (!(task.executor_ids ?? []).includes(me)) return "只有服务者可以标记完成";
  if (task.status !== "active") return "只有进行中的任务可以标记完成";
  return null;
}

function confirmReason(task: Task, me: string): string | null {
  if (me !== task.publisher_id) return "只有雇主可以确认完成";
  if (task.status !== "in_review") return "只有待确认状态可以确认完成";
  return null;
}

/** Nickname only; clicking the name still opens the user card. */
function WorkerChip({ userId }: { userId: string }) {
  return <UserRef userId={userId} nameOnly />;
}
