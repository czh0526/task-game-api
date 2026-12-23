/**
 * Task detail page: turn (status, viewer) into a plain-language "what now".
 * Pure functions only, so the wording can be tested without rendering React.
 */

export type ViewerRole = "guest" | "publisher" | "executor" | "observer";

export interface TaskViewTask {
  status: string;
  publisher_id: string;
  executor_ids?: string[];
}

export type StageTone = "neutral" | "ok" | "info" | "warn" | "bad";

/** Which side of the task is the viewer on? */
export function viewerRole(task: TaskViewTask, me: string | undefined): ViewerRole {
  if (!me) return "guest";
  if (me === task.publisher_id) return "publisher";
  if ((task.executor_ids ?? []).includes(me)) return "executor";
  return "observer";
}

/** One sentence telling the viewer whose turn it is and what happens next. */
export function viewerHint(task: TaskViewTask, me: string | undefined): string {
  const role = viewerRole(task, me);
  switch (task.status) {
    case "open":
      if (role === "publisher") return "任务已发布，等待服务者接单，发布者选定后开始。";
      if (role === "executor") return "已接单，等待发布者选定。";
      return "任务正在招募服务者，选定后开始。";
    case "assigning":
      if (role === "publisher") return "已有人接单，等你选定服务者后开始。";
      if (role === "executor") return "已接单，等待发布者选定。";
      return "已有服务者接单，等待发布者选定。";
    case "active":
      if (role === "publisher") return "任务进行中，服务者正在处理，完成后由你确认。";
      if (role === "executor") return "任务进行中。完成后点「我已完成」。";
      return "任务进行中，服务者正在处理，完成后将进入待确认。";
    case "in_review":
      if (role === "publisher") return "服务者已标记完成，等待你确认；这个阶段不能取消。";
      if (role === "executor") return "你已标记完成，正在等待雇主确认。";
      return "等待雇主确认完成。";
    case "settled":
      return "任务已完成。";
    case "cancelled":
      return "任务已取消。";
    default:
      return "查看任务信息和参与记录。";
  }
}

/** Colour cue for the status banner; matches the status pill palette. */
export function stageTone(status: string): StageTone {
  switch (status) {
    case "open":
    case "settled":
      return "ok";
    case "assigning":
    case "active":
      return "info";
    case "in_review":
      return "warn";
    default:
      return "neutral";
  }
}

/** Short label for the viewer's relationship to the task. */
export function viewerLabel(role: ViewerRole): string {
  switch (role) {
    case "publisher":
      return "雇主";
    case "executor":
      return "服务者";
    case "observer":
      return "围观者";
    case "guest":
      return "未登录";
  }
}
