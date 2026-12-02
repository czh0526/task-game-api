import assert from "node:assert/strict";
import test from "node:test";
import { cancelReason, nextStep } from "../src/stageLoop.ts";

const task = {
  status: "active",
  publisher_id: "usr_publisher",
};

test("publisher may cancel an open, active or in_review task", () => {
  for (const status of ["open", "active", "in_review"]) {
    assert.equal(cancelReason({ ...task, status }, "usr_publisher"), null);
  }
});

test("publisher may not cancel a settled or cancelled task", () => {
  for (const status of ["settled", "cancelled"]) {
    assert.match(cancelReason({ ...task, status }, "usr_publisher") ?? "", /不能取消/);
  }
});

test("cancel is limited to the publisher and ignores unrelated task fields", () => {
  assert.match(cancelReason(task, "usr_executor") ?? "", /只有雇主/);
  assert.match(cancelReason(task, undefined) ?? "", /只有雇主/);
  assert.equal(cancelReason({ ...task, executor_ids: ["usr_executor"] }, "usr_publisher"), null);
});

test("next step describes the new four-step lifecycle", () => {
  assert.equal(nextStep("open"), "等待服务者接单。");
  assert.equal(nextStep("active"), "服务者进行中，完成后点「我已完成」。");
  assert.equal(nextStep("in_review"), "等待雇主确认完成。");
  assert.equal(nextStep("settled"), "任务已完成。");
  assert.equal(nextStep("cancelled"), "任务已取消。");
  assert.equal(nextStep("unknown"), "查看当前状态。");
});
