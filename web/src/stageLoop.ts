/** Pure status-flow helpers for the task detail screen. The server decides the outcome. */

export interface CancelTaskView {
  status: string;
  publisher_id: string;
}

/**
 * Mirrors engine.CancelTask: the publisher may cancel an open, active or
 * in_review task. Returns null only when the server should accept.
 */
export function cancelReason(task: CancelTaskView, me: string | undefined): string | null {
  if (!me || me !== task.publisher_id) return "只有雇主可以取消";
  if (task.status === "open" || task.status === "active" || task.status === "in_review") return null;
  return "这个状态不能取消";
}

/** One sentence describing the next step for each status. */
export function nextStep(status: string): string {
  switch (status) {
    case "open":
      return "等待接单与选定。";
    case "active":
      return "服务者进行中，完成后点「我已完成」。";
    case "in_review":
      return "等待雇主确认完成。";
    case "settled":
      return "任务已完成。";
    case "cancelled":
      return "任务已取消。";
    default:
      return "查看当前状态。";
  }
}
