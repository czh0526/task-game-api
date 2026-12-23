import type { Task, TaskEmployment } from "taskgame-client";

/** A service category in the elderly community section. */
export interface ElderlyCategory {
  id: string;
  label: string;
  /** Exact keyword used both to query tasks and to prefill the publish form. */
  keyword: string;
  employment?: TaskEmployment;
  desc: string;
  hint: string;
}

export const ELDERLY_CATEGORIES: ElderlyCategory[] = [
  {
    id: "陪诊",
    label: "陪诊就医",
    keyword: "陪诊",
    employment: "piece_rate",
    desc: "陪同挂号、候诊、取药与复诊。",
    hint: "按次约单 · 先讲清医院与时间",
  },
  {
    id: "居家陪护",
    label: "居家陪护",
    keyword: "居家陪护",
    desc: "老人日常照料、助行助浴与看护。",
    hint: "住家 / 白班 · 先面谈照护内容",
  },
  {
    id: "做饭",
    label: "助餐做饭",
    keyword: "做饭",
    employment: "hourly",
    desc: "软食营养餐、买菜做饭与餐后收拾。",
    hint: "按小时 · 可写明忌口与口味",
  },
  {
    id: "保洁",
    label: "居家保洁",
    keyword: "保洁",
    employment: "hourly",
    desc: "居所打扫、收纳整理与定期清洁。",
    hint: "按小时 · 可注明清洁范围",
  },
  {
    id: "维修",
    label: "适老维修",
    keyword: "维修",
    employment: "piece_rate",
    desc: "水电小修、扶手安装与家居设施检修。",
    hint: "按件计费 · 先确认配件费用",
  },
  {
    id: "法律顾问",
    label: "法律咨询",
    keyword: "法律顾问",
    employment: "piece_rate",
    desc: "赡养、房产、继承与合同等咨询。",
    hint: "按件计费 · 不涉及代理收费",
  },
];

export const ELDERLY_ALL = "all";
export type ElderlyFilter = typeof ELDERLY_ALL | (typeof ELDERLY_CATEGORIES)[number]["id"];

/** Merge per-category pages, deduplicating by id and showing newest first. */
export function mergeElderlyTasks(pages: Task[][]): Task[] {
  const seen = new Set<string>();
  const out: Task[] = [];
  for (const page of pages) {
    for (const task of page) {
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      out.push(task);
    }
  }
  return out.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
}

/** Count tasks for every category so the cards can show live demand. */
export function countElderlyTasks(pages: Record<string, Task[]>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const category of ELDERLY_CATEGORIES) {
    counts[category.id] = (pages[category.id] ?? []).length;
  }
  return counts;
}

/** Tasks currently visible for the selected category. */
export function visibleElderlyTasks(pages: Record<string, Task[]>, filter: ElderlyFilter): Task[] {
  if (filter === ELDERLY_ALL) return mergeElderlyTasks(Object.values(pages));
  return [...(pages[filter] ?? [])].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
}
