import assert from "node:assert/strict";
import test from "node:test";
import { stageTone, viewerHint, viewerLabel, viewerRole } from "../src/taskDetailView.ts";

const base = {
  status: "open",
  publisher_id: "usr_a",
  executor_ids: [],
};

test("viewer role follows identity before and after acceptance", () => {
  assert.equal(viewerRole(base, undefined), "guest");
  assert.equal(viewerRole(base, "usr_a"), "publisher");
  assert.equal(viewerRole(base, "usr_b"), "observer");
  assert.equal(viewerRole({ ...base, executor_ids: ["usr_b"] }, "usr_b"), "executor");
  assert.equal(viewerRole({ ...base, executor_ids: ["usr_b"] }, "usr_c"), "observer");
});

test("open task waits for applicants and the publisher's selection", () => {
  assert.equal(viewerHint(base, "usr_a"), "任务已发布，等待服务者接单，发布者选定后开始。");
  assert.equal(viewerHint(base, "usr_b"), "任务正在招募服务者，选定后开始。");
  assert.equal(viewerHint({ ...base, executor_ids: ["usr_b"] }, "usr_b"), "已接单，等待发布者选定。");
});

test("assigning task waits for the publisher's selection", () => {
  const accepted = { ...base, status: "assigning", executor_ids: ["usr_b"] };
  assert.equal(viewerHint(accepted, "usr_a"), "已有人接单，等你选定服务者后开始。");
  assert.equal(viewerHint(accepted, "usr_b"), "已接单，等待发布者选定。");
  assert.equal(viewerHint(accepted, "usr_c"), "已有服务者接单，等待发布者选定。");
});

test("hint tells the publisher and the executor whose turn it is", () => {
  assert.equal(viewerHint({ ...base, status: "active" }, "usr_a"), "任务进行中，服务者正在处理，完成后由你确认。");
  const accepted = { ...base, executor_ids: ["usr_b"] };
  assert.equal(viewerHint({ ...accepted, status: "active" }, "usr_b"), "任务进行中。完成后点「我已完成」。");
  assert.equal(viewerHint({ ...base, status: "active" }, "usr_c"), "任务进行中，服务者正在处理，完成后将进入待确认。");
  assert.equal(viewerHint({ ...base, status: "in_review" }, "usr_a"), "服务者已标记完成，等待你确认；这个阶段不能取消。");
  assert.equal(viewerHint({ ...accepted, status: "in_review" }, "usr_b"), "你已标记完成，正在等待雇主确认。");
  assert.equal(viewerHint({ ...base, status: "in_review" }, "usr_c"), "等待雇主确认完成。");
  assert.equal(viewerHint({ ...base, status: "settled" }, "usr_a"), "任务已完成。");
  assert.equal(viewerHint({ ...base, status: "cancelled" }, "usr_a"), "任务已取消。");
  assert.equal(viewerHint({ ...base, status: "unknown" }, "usr_a"), "查看任务信息和参与记录。");
});

test("status tone and viewer labels are stable", () => {
  assert.equal(stageTone("open"), "ok");
  assert.equal(stageTone("assigning"), "info");
  assert.equal(stageTone("active"), "info");
  assert.equal(stageTone("in_review"), "warn");
  assert.equal(stageTone("settled"), "ok");
  assert.equal(stageTone("cancelled"), "neutral");
  assert.equal(viewerLabel("publisher"), "雇主");
  assert.equal(viewerLabel("executor"), "服务者");
  assert.equal(viewerLabel("observer"), "围观者");
  assert.equal(viewerLabel("guest"), "未登录");
});
