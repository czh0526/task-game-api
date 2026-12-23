import { isTaskGameError, type TaskEmployment, type TaskStatus } from "taskgame-client";

export const STATUS_LABEL: Record<TaskStatus, string> = {
  open: "待接单",
  assigning: "待指定",
  active: "进行中",
  in_review: "待确认",
  settled: "已完成",
  cancelled: "已取消",
};

export const URGENCY_LABEL: Record<string, string> = {
  within_3_days: "三天内",
  within_week: "一周内",
  other: "其它时限",
};

export const RECURRENCE_LABEL: Record<string, string> = {
  one_time: "一次性",
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
};

export const EMPLOYMENT_LABEL: Record<string, string> = {
  full_time: "全职",
  part_time: "兼职",
  hourly: "小时工",
  piece_rate: "按件计费",
  other: "其它",
};

// Publishing keywords map to a sensible default employment type. The form
// still lets the publisher override it; only the initial/default value follows
// these rules. First matching group wins when a keyword contains several.
const EMPLOYMENT_KEYWORD_GROUPS: Array<{ keywords: string[]; employment: TaskEmployment }> = [
  { keywords: ["家政", "保洁", "做饭"], employment: "hourly" },
  { keywords: ["维修", "陪诊", "法律服务", "法律顾问"], employment: "piece_rate" },
  { keywords: ["白班", "育儿嫂", "住家"], employment: "full_time" },
  { keywords: ["管家"], employment: "part_time" },
];

/** Infer the default employment type from a publish keyword string. */
export function employmentFromKeyword(keyword: string | null | undefined): TaskEmployment | "" {
  const text = keyword ?? "";
  for (const group of EMPLOYMENT_KEYWORD_GROUPS) {
    if (group.keywords.some((word) => text.includes(word))) return group.employment;
  }
  return "";
}

// Common presets for executor requirements; the field itself is free-form.
export const EXECUTOR_REQUIREMENT_PRESETS: Array<{ value: string; label: string }> = [
  { value: "human", label: "真人" },
  { value: "agent", label: "Agent" },
  { value: "young", label: "年轻人" },
  { value: "female", label: "女孩" },
  { value: "strong_male", label: "强壮的男士" },
  { value: "experienced", label: "有经验" },
];

export function executorRequirementLabel(value: string): string {
  return EXECUTOR_REQUIREMENT_PRESETS.find((item) => item.value === value)?.label ?? value;
}

export function formatTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function formatError(error: unknown): string {
  if (isAbort(error)) return "";
  if (isTaskGameError(error)) {
    return `${error.status} ${error.code}：${error.message}`;
  }
  if (error instanceof Error) {
    if (error.message === "Failed to fetch" || error.message.includes("NetworkError") || error.message.includes("Load failed")) {
      return "无法连接服务。请先在仓库根目录执行 make run，并用本机 Vite 页面打开（默认 http://localhost:5173）。";
    }
    return error.message;
  }
  return "请求失败";
}

const USER_ID = /^[A-Za-z0-9_.:@-]{1,128}$/;

export function validUserId(value: string): boolean {
  return USER_ID.test(value);
}
