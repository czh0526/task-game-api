import { useEffect, useRef, useState } from "react";
import type { Task } from "taskgame-client";
import { isSignedIn } from "../client";
import { useApp } from "../context";
import {
  ELDERLY_ALL,
  ELDERLY_CATEGORIES,
  countElderlyTasks,
  visibleElderlyTasks,
  type ElderlyFilter,
} from "../elderlyCommunity";
import { EMPLOYMENT_LABEL, formatError, formatTime, isAbort } from "../format";
import { authHref, href } from "../route";
import { cx, ErrorNote, Screen, StatusPill } from "../ui";

/** Public elderly-care community section: categories + live demand from the task API. */
export function ElderlyCommunity() {
  const { client, clientError, settings } = useApp();
  const signedIn = isSignedIn(settings);
  const [filter, setFilter] = useState<ElderlyFilter>(ELDERLY_ALL);
  const [pages, setPages] = useState<Record<string, Task[]>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const requestSeq = useRef(0);

  useEffect(() => {
    if (!client) return;
    const seq = ++requestSeq.current;
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all(
      ELDERLY_CATEGORIES.map(async (category) => {
        const page = await client.listTasks({ keyword: category.keyword, limit: 50 }, { signal: ac.signal });
        return [category.id, page.items] as const;
      }),
    )
      .then((entries) => {
        if (ac.signal.aborted || seq !== requestSeq.current) return;
        setPages(Object.fromEntries(entries));
      })
      .catch((err: unknown) => {
        if (isAbort(err) || seq !== requestSeq.current) return;
        setError(formatError(err));
      })
      .finally(() => {
        if (!ac.signal.aborted && seq === requestSeq.current) setLoading(false);
      });
    return () => ac.abort();
  }, [client, reloadToken]);

  const counts = countElderlyTasks(pages);
  const tasks = visibleElderlyTasks(pages, filter);
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const activeCategory = ELDERLY_CATEGORIES.find((category) => category.id === filter);
  const publishHref = (keyword?: string) => {
    const target = keyword ? href.newTaskWithKeyword(keyword) : href.newTask;
    return signedIn ? target : authHref("login", target);
  };

  return (
    <Screen title="老年社区" lede="邻里互助与助老服务专区：陪诊、居家陪护、助餐、保洁、适老维修与法律咨询。" className="home-main elderly-screen">
      <ErrorNote message={clientError ?? error} />

      <div className="portal">
        <nav className="portal-nav" aria-label="频道导航">
          <a href={href.home}>首页</a>
          <a className="on" href={href.elderly}>老年社区</a>
          <span className="portal-nav-spacer" />
          <span className="portal-nav-count">社区需求 {total} 项</span>
        </nav>

        <section className="elderly-hero" aria-label="老年社区介绍">
          <div>
            <span className="elderly-hero-tag">助老 · 邻里互助</span>
            <h2>身边的照护与陪伴，一句话就能约</h2>
            <p>
              发布需求后等待服务者主动接单，有人接单即进入「待指定」，由雇主选定一位服务者；
              服务完成后点「我已完成」，雇主确认即结束。不设资金托管与结算金额，先沟通再上门。
            </p>
            <div className="elderly-hero-actions">
              <a className="portal-publish-btn" href={publishHref()}>
                {signedIn ? "发布助老需求" : "登录后发布需求"}
              </a>
              <a className="btn secondary" href={href.home}>浏览全部需求</a>
            </div>
          </div>
          <div className="elderly-hero-stats">
            <div><strong>{total}</strong><span>社区需求</span></div>
            <div><strong>{tasks.length}</strong><span>当前显示</span></div>
          </div>
        </section>

        <section className="elderly-categories" aria-label="服务分类">
          <div className="portal-section-head">
            <h2>助老服务分类</h2>
            <button type="button" className="elderly-refresh" onClick={() => setReloadToken((value) => value + 1)}>
              {loading ? "刷新中…" : "刷新"}
            </button>
          </div>
          <div className="elderly-category-grid">
            {ELDERLY_CATEGORIES.map((category) => (
              <article
                key={category.id}
                className={cx("elderly-category-card", filter === category.id && "on")}
              >
                <button type="button" className="elderly-category-main" onClick={() => setFilter(filter === category.id ? ELDERLY_ALL : category.id)}>
                  <span className="elderly-category-head">
                    <strong>{category.label}</strong>
                    <em>{counts[category.id] ?? 0} 项</em>
                  </span>
                  <span className="elderly-category-desc">{category.desc}</span>
                  <span className="elderly-category-hint">{category.hint}</span>
                </button>
                <a className="elderly-category-publish" href={publishHref(category.keyword)}>
                  发布此类需求
                </a>
              </article>
            ))}
          </div>
        </section>

        <div className="portal-body">
          <section className="portal-main" aria-label="社区需求列表">
            <div className="portal-section-head">
              <h2>{activeCategory ? `${activeCategory.label}需求` : "社区全部需求"}</h2>
              <span className="section-count">{tasks.length} 项</span>
            </div>
            <div className="elderly-filter-row">
              <button type="button" className={filter === ELDERLY_ALL ? "on" : undefined} onClick={() => setFilter(ELDERLY_ALL)}>
                全部
              </button>
              {ELDERLY_CATEGORIES.map((category) => (
                <button
                  type="button"
                  key={category.id}
                  className={filter === category.id ? "on" : undefined}
                  onClick={() => setFilter(category.id)}
                >
                  {category.label} <span>{counts[category.id] ?? 0}</span>
                </button>
              ))}
            </div>
            {tasks.length > 0 ? (
              <ul className="elderly-task-list">
                {tasks.map((task) => (
                  <li key={task.id}>
                    <a href={href.task(task.id)}>
                      <span className="elderly-task-title">{task.title}</span>
                      <span className="elderly-task-meta">
                        <StatusPill status={task.status} />
                        {task.attributes?.employment ? <em>{EMPLOYMENT_LABEL[task.attributes.employment]}</em> : null}
                        {task.attributes?.location ? <em>{task.attributes.location}</em> : null}
                        <time>{formatTime(task.created_at)}</time>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="portal-cat-empty">{loading ? "正在加载社区需求…" : "这个分类暂时没有需求，可以点上方按钮发布一条。"}</p>
            )}
          </section>

          <aside className="portal-side">
            <section className="portal-side-card">
              <h3>社区怎么用</h3>
              <ul className="portal-guide">
                <li><strong>发布或接单</strong><br />填写服务内容、地点和时限；服务者主动接单，任务进入「待指定」。</li>
                <li><strong>选定与沟通</strong><br />雇主在候选人中选定一人，双方可在任务会话里先确认上门细节。</li>
                <li><strong>完成与确认</strong><br />中选者点「我已完成」，雇主核实后点「确认完成」；待确认阶段不能取消。</li>
              </ul>
            </section>
            <section className="portal-side-card">
              <h3>助老安全提示</h3>
              <p className="portal-side-hint">
                不涉及资金流转与线上付款；上门服务前请核对身份、约定时间与地点，涉及健康和就医事项以专业机构意见为准。
              </p>
              <a className="portal-publish-btn" href={publishHref()}>
                {signedIn ? "发布助老需求" : "登录后发布需求"}
              </a>
            </section>
          </aside>
        </div>
      </div>
    </Screen>
  );
}
