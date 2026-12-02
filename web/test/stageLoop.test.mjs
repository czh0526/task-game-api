import assert from "node:assert/strict";
import test from "node:test";
import {
  canEditAssignees,
  canInviteTask,
  cancelReason,
  confirmTaskBody,
  currentSubmissionsForMilestone,
  inviteUserIds,
  milestoneConfirmBlock,
  milestoneSubmitBlock,
  submitMilestoneField,
} from "../src/stageLoop.ts";

const stages = [
  { id: "m1", amount: 200, condition: "draft", status: "released" },
  { id: "m2", amount: 300, condition: "final", status: "submitted" },
];

const submissions = [
  { id: "sub_old", status: "current", milestone_id: "m1", executor_id: "usr_executor" },
  { id: "sub_new", status: "current", milestone_id: "m2", executor_id: "usr_executor" },
];

test("submit requires a pending stage and blocks while one is in review", () => {
  const task = {
    status: "in_review",
    payment: { mode: "milestone", amount: 500, milestones: stages },
    submissions,
  };
  assert.match(milestoneSubmitBlock(task) ?? "", /待结算/);
  assert.match(submitMilestoneField(task, "m1"), /待结算/);

  const open = {
    ...task,
    status: "active",
    payment: {
      mode: "milestone",
      amount: 500,
      milestones: [
        { id: "m1", amount: 200, condition: "draft", status: "released" },
        { id: "m2", amount: 300, condition: "final", status: "pending" },
      ],
    },
  };
  assert.equal(milestoneSubmitBlock(open), null);
  assert.deepEqual(submitMilestoneField(open, "m2"), { milestone_id: "m2" });
  assert.equal(submitMilestoneField(open, "m1"), "请选择一个待完成的阶段");
  assert.deepEqual(submitMilestoneField({ ...open, payment: { mode: "one_shot", amount: 500 } }, ""), {});
});

test("milestone submit stays blocked until the task is active again", () => {
  const task = {
    status: "in_review",
    payment: {
      mode: "milestone",
      amount: 500,
      milestones: [{ id: "m1", amount: 500, condition: "only", status: "submitted" }],
    },
  };
  assert.match(milestoneSubmitBlock(task) ?? "", /待结算/);
  assert.match(milestoneSubmitBlock(task) ?? "", /进行中/);
});

test("confirm releases only the submitted stage and ignores an older current submission", () => {
  const task = {
    status: "in_review",
    payment: { mode: "milestone", amount: 500, milestones: stages },
    submissions,
  };
  assert.deepEqual(confirmTaskBody(task, "m2"), { milestone_id: "m2" });
  assert.deepEqual(confirmTaskBody(task, ""), { milestone_id: "m2" });
  assert.equal(confirmTaskBody(task, "m1"), "请选择待结算的阶段");
  assert.deepEqual(currentSubmissionsForMilestone(task, "m2"), [submissions[1]]);
});

test("one_shot confirm keeps an empty body", () => {
  const oneShot = {
    status: "in_review",
    payment: { mode: "one_shot", amount: 500 },
    submissions: [{ id: "sub_only", status: "current", milestone_id: null }],
  };
  assert.deepEqual(confirmTaskBody(oneShot, ""), {});
  assert.deepEqual(confirmTaskBody(oneShot, ""), confirmTaskBody(oneShot, "sub_only"));
});

test("confirm block follows the submitted stage", () => {
  const task = {
    status: "in_review",
    payment: { mode: "milestone", amount: 500, milestones: stages },
  };
  assert.equal(milestoneConfirmBlock(task), null);
  assert.equal(
    milestoneConfirmBlock({
      ...task,
      payment: {
        ...task.payment,
        milestones: stages.map((stage) => ({ ...stage, status: "pending" })),
      },
    }),
    "没有待结算的阶段",
  );
  assert.equal(milestoneConfirmBlock({ ...task, status: "active" }), null);
});

test("task invite is offered only to the publisher while the single executor slot is free", () => {
  const publisher = "usr_publisher";
  const task = { status: "open", publisher_id: publisher, executor_ids: [] };
  assert.equal(canInviteTask(publisher, task), true);
  assert.equal(canInviteTask(publisher, { ...task, status: "active" }), true);
  assert.equal(canInviteTask(publisher, { ...task, executor_ids: ["usr_executor"] }), false);
  assert.equal(canInviteTask(publisher, { ...task, status: "draft" }), false);
  assert.equal(canInviteTask(publisher, { ...task, status: "in_review" }), false);
  assert.equal(canInviteTask("usr_other", task), false);
  assert.equal(canInviteTask(undefined, task), false);
});

test("invite user ids split on commas and whitespace and deduplicate", () => {
  assert.deepEqual(inviteUserIds(" usr_a, usr_b  usr_a,,usr_c "), ["usr_a", "usr_b", "usr_c"]);
  assert.deepEqual(inviteUserIds("  ,,\t\n "), []);
  assert.deepEqual(inviteUserIds("usr_a"), ["usr_a"]);
});

test("cancel button follows the server: a submission returned for revision still blocks cancel", () => {
  const task = {
    status: "active",
    publisher_id: "usr_publisher",
    submissions: [{ id: "sub_1", status: "superseded" }],
  };
  assert.match(cancelReason(task, "usr_publisher") ?? "", /已经有完成通知/);
  assert.equal(cancelReason({ ...task, submissions: [] }, "usr_publisher"), null);
  assert.equal(cancelReason({ ...task, status: "open" }, "usr_publisher"), null);
  assert.equal(cancelReason({ ...task, status: "draft" }, "usr_publisher"), null);
  assert.match(cancelReason({ ...task, status: "in_review" }, "usr_publisher") ?? "", /返工|结算/);
  assert.match(cancelReason({ ...task, status: "disputed" }, "usr_publisher") ?? "", /协商|裁定/);
  assert.match(cancelReason({ ...task, status: "settled" }, "usr_publisher") ?? "", /不能取消/);
  assert.match(cancelReason(task, "usr_executor") ?? "", /只有雇主/);
});

test("frozen escrow blocks cancel even before work starts", () => {
  const task = { status: "active", publisher_id: "usr_publisher", submissions: [] };
  assert.equal(cancelReason(task, "usr_publisher"), null);
  assert.match(cancelReason({ ...task, escrow: { frozen: 100 } }, "usr_publisher") ?? "", /冻结/);
  assert.match(
    cancelReason({ ...task, status: "draft", escrow: { frozen: 100 } }, "usr_publisher") ?? "",
    /冻结/,
  );
  assert.equal(cancelReason({ ...task, escrow: { frozen: 0 } }, "usr_publisher"), null);
});

test("assignee list is editable only by the publisher on an open specific task", () => {
  const base = {
    status: "open",
    publisher_id: "usr_pub",
    assignee_policy: { type: "specific", user_ids: ["usr_a"] },
  };
  assert.equal(canEditAssignees("usr_pub", base), true);
  assert.equal(canEditAssignees("usr_other", base), false);
  assert.equal(canEditAssignees(undefined, base), false);
  assert.equal(canEditAssignees("usr_pub", { ...base, status: "active" }), false);
  assert.equal(canEditAssignees("usr_pub", { ...base, status: "in_review" }), false);
  assert.equal(
    canEditAssignees("usr_pub", { ...base, assignee_policy: { type: "open" } }),
    false,
  );
});
