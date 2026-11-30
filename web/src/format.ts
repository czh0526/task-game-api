import { isTaskGameError, submissionIdsFromConfirmError, type TaskKind, type TaskStatus } from "taskgame-client";

export const STATUS_LABEL: Record<TaskStatus, string> = {
  draft: "草稿",
  open: "待接单",
  active: "进行中",
  in_review: "待结算",
  disputed: "争议中",
  settled: "已结算",
  cancelled: "已取消",
};

export const KIND_LABEL: Record<TaskKind, string> = {
  exclusive: "专属上门",
  competitive: "多人应征",
  collaborative: "协作上门",
};

export const ASSIGNEE_POLICY_LABEL: Record<string, string> = {
  specific: "指定服务者",
  criteria: "按条件接单",
  open: "开放接单",
};

export const ROLE_STATUS_LABEL: Record<string, string> = {
  open: "空席",
  filled: "已入席",
  dropped: "已退出",
  submitted: "已通知完成",
  settled: "已拨付",
  refunded: "已退回",
  disputed: "争议中",
};

export const SETTLEMENT_MODE_LABEL: Record<string, string> = {
  per_seat: "分别结算",
  unified: "统一结算",
};

export const ENTRY_LABEL: Record<string, string> = {
  hold: "托管",
  release: "拨付",
  refund: "退回",
  freeze: "冻结",
  unfreeze: "解冻",
};

export const PAYMENT_MODE_LABEL: Record<string, string> = {
  one_shot: "一次性",
  milestone: "分阶段",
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

export const MILESTONE_STATUS_LABEL: Record<string, string> = {
  pending: "待完成",
  submitted: "待结算",
  released: "已拨付",
  disputed: "争议中",
};

export function formatCredits(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return "—";
  return `${amount.toLocaleString("zh-CN")} 积分`;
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

export function confirmFailure(error: unknown): { text: string; submissionIds?: string[] } {
  const submissionIds = submissionIdsFromConfirmError(error);
  if (submissionIds) {
    return {
      text: "竞争任务有多份提交。确认需要 submission_id，任务保持 in_review，托管不动。下面按接口 message 的 created_at 顺序列出。",
      submissionIds,
    };
  }
  return { text: formatError(error) };
}

export function parseIntStrict(value: string): number | null {
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const number = Number(trimmed);
  if (!Number.isSafeInteger(number)) return null;
  return number;
}

const USER_ID = /^[A-Za-z0-9_.:@-]{1,128}$/;

export function validUserId(value: string): boolean {
  return USER_ID.test(value);
}
