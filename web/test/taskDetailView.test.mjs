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

test("publisher open hint keeps offering invites after someone accepts", () => {
  assert.equal(viewerHint(base, "usr_a"), "等待服务者接单。你可以邀请合适的人参与。");
  const accepted = { ...base, executor_ids: ["usr_b"] };
  assert.equal(viewerHint(accepted, "usr_a"), "等待服务者接单。你可以邀请合适的人参与。");
});

test("hint tells the publisher and the executor whose turn it is", () => {
  assert.match(viewerHint({ ...base, status: "draft" }, "usr_a"), /注资/);
  assert.match(viewerHint({ ...base, status: "draft" }, "usr_b"), /雇主/);
  assert.match(viewerHint({ ...base, status: "open" }, "usr_a"), /等待服务者接单/);
  assert.match(viewerHint({ ...base, status: "open" }, "usr_b"), /接单/);
  assert.match(viewerHint({ ...base, status: "active" }, "usr_a"), /发起结算/);
  assert.match(viewerHint({ ...base, status: "in_review" }, "usr_a"), /发起结算/);
  assert.match(viewerHint({ ...base, status: "in_review" }, "usr_b"), /等待雇主发起结算/);
  assert.match(viewerHint({ ...base, status: "disputed" }, "usr_a"), /协商方案/);
  assert.match(viewerHint({ ...base, status: "settled" }, "usr_a"), /已结算/);
  assert.match(viewerHint({ ...base, status: "cancelled" }, "usr_a"), /已取消/);
});

test("status tone and viewer labels are stable", () => {
  assert.equal(stageTone("in_review"), "warn");
  assert.equal(stageTone("disputed"), "bad");
  assert.equal(stageTone("draft"), "neutral");
  assert.equal(viewerLabel("publisher"), "雇主");
  assert.equal(viewerLabel("guest"), "未登录");
});
