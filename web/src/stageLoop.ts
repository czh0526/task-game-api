/** Milestone submit / confirm / revise choices. The server still decides the outcome. */

export interface StageMilestone {
  id: string;
  amount: number;
  condition: string;
  status?: string;
}

export interface StageSubmission {
  id: string;
  status: string;
  milestone_id?: string | null;
}

export interface StageTask {
  status: string;
  payment: {
    mode: string;
    amount: number;
    milestones?: StageMilestone[];
  };
  submissions?: StageSubmission[];
}

export interface ConfirmBody {
  milestone_id?: string;
}

export interface InviteTask {
  status: string;
  publisher_id: string;
  executor_ids?: string[];
  assignee_policy?: { type?: string; user_ids?: string[] };
}

/**
 * The assignee list can be replaced only by the publisher, on a specific-policy
 * task that is still open. Mirrors the server's SetAssignees guard.
 */
export function canEditAssignees(me: string | undefined, task: InviteTask): boolean {
  return (
    !!me &&
    me === task.publisher_id &&
    task.status === "open" &&
    task.assignee_policy?.type === "specific"
  );
}

/** Mirrors the server's hasInviteCapacity: the task-wide invite action exists only while the single executor slot is free. */
export function canInviteTask(me: string | undefined, task: InviteTask): boolean {
  if (!me || me !== task.publisher_id) return false;
  if (task.status !== "open" && task.status !== "active") return false;
  return (task.executor_ids ?? []).length === 0;
}

/** Fields needed to mirror the server's CancelTask guards without SDK types. */
export interface CancelTaskView {
  status: string;
  publisher_id: string;
  submissions?: Array<{ status?: string }>;
  escrow?: { frozen?: number };
}

function cancelFrozenReason(task: CancelTaskView): string | null {
  if ((task.escrow?.frozen ?? 0) > 0) {
    return "托管资金已冻结，请走协商或裁定";
  }
  return null;
}

/**
 * Mirrors engine.CancelTask. A task cannot be cancelled once any work has been
 * submitted -- including a submission the publisher sent back for revision,
 * because it stays on file as superseded. Returns null only if the server should accept.
 */
export function cancelReason(task: CancelTaskView, me: string | undefined): string | null {
  if (!me || me !== task.publisher_id) return "只有雇主可以取消";
  if (task.status === "draft" || task.status === "open") return cancelFrozenReason(task);
  if (task.status === "active") {
    if ((task.submissions ?? []).length > 0) {
      return "已经有完成通知，不能取消；请发起结算或请对方返工";
    }
    return cancelFrozenReason(task);
  }
  if (task.status === "in_review" || task.status === "disputed") {
    return "请改用返工、结算、协商或裁定";
  }
  return "这个状态不能取消";
}

/** Same comma/whitespace splitting used by the invite forms. */
export function inviteUserIds(raw: string): string[] {
  return [...new Set(raw.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean))];
}

export function milestoneSubmitBlock(task: StageTask): string | null {
  if (task.payment.mode !== "milestone") return null;
  const stages = task.payment.milestones ?? [];
  if (stages.some((milestone) => milestone.status === "submitted")) {
    return "已有阶段在待结算。发起结算或请对方返工后，任务回到进行中才能通知下一阶段完成。";
  }
  if (!stages.some((milestone) => (milestone.status ?? "pending") === "pending")) {
    return "没有待完成的阶段";
  }
  if (task.status !== "active") return "分阶段任务只有进行中可以通知完成";
  return null;
}

export function milestoneConfirmBlock(task: StageTask): string | null {
  if (task.payment.mode !== "milestone" || task.status !== "in_review") return null;
  const awaiting = (task.payment.milestones ?? []).filter((milestone) => milestone.status === "submitted");
  if (awaiting.length === 0) return "没有待结算的阶段";
  return null;
}

export function milestoneNextStep(task: StageTask): string | null {
  if (task.payment.mode !== "milestone") return null;
  if (task.status === "draft" || task.status === "settled" || task.status === "cancelled" || task.status === "disputed") {
    return null;
  }
  const stages = task.payment.milestones ?? [];
  const submitted = stages.filter((milestone) => milestone.status === "submitted");
  const pending = stages.filter((milestone) => (milestone.status ?? "pending") === "pending");
  if (task.status === "in_review" && submitted[0]) {
    const stage = submitted[0];
    return `等待雇主结算阶段 ${stage.id}（${stage.amount} 积分）。发起结算只拨付这一阶段，任务会回到进行中。`;
  }
  if (task.status === "active" && pending.length > 0) {
    return `等待服务者通知完成阶段：${pending.map((milestone) => milestone.id).join("、")}。同一时间只能有一个阶段处于待结算。`;
  }
  if (task.status === "open") return "等待服务者接单。注资已经包含全部分阶段金额。";
  return null;
}

export function currentSubmissionsForMilestone<T extends StageSubmission>(
  task: { payment: { mode: string }; submissions?: T[] },
  milestoneId: string | undefined,
): T[] {
  const current = (task.submissions ?? []).filter((submission) => submission.status === "current");
  if (task.payment.mode !== "milestone" || !milestoneId) return current;
  return current.filter((submission) => submission.milestone_id === milestoneId);
}

/** Body for confirm. A string is a client-side error and must not be sent. */
export function confirmTaskBody(task: StageTask, milestoneId: string): ConfirmBody | string {
  const body: ConfirmBody = {};
  if (task.payment.mode === "milestone") {
    const awaiting = (task.payment.milestones ?? []).filter((milestone) => milestone.status === "submitted");
    const stageId = milestoneId.trim() || awaiting[0]?.id || "";
    if (!stageId || !awaiting.some((milestone) => milestone.id === stageId)) return "请选择待结算的阶段";
    body.milestone_id = stageId;
  }
  return body;
}

/** `{}` for one_shot. A string is a client-side error and must not be sent. */
export function submitMilestoneField(task: StageTask, selected: string): { milestone_id?: string } | string {
  if (task.payment.mode !== "milestone") return {};
  const block = milestoneSubmitBlock(task);
  if (block) return block;
  const id = selected.trim();
  const pending = (task.payment.milestones ?? []).some(
    (milestone) => milestone.id === id && (milestone.status ?? "pending") === "pending",
  );
  if (!pending) return "请选择一个待完成的阶段";
  return { milestone_id: id };
}
