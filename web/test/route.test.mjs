import assert from "node:assert/strict";
import test from "node:test";
import { afterLoginHash, authHref, defaultHash, href, isProtectedRoute, parseRoute } from "../src/route.ts";

test("empty hash lands on the homepage", () => {
  assert.deepEqual(parseRoute(""), { name: "home" });
  assert.deepEqual(parseRoute("#/"), { name: "home" });
  assert.equal(href.home, "#/home");
  assert.equal(href.elderly, "#/elderly");
  assert.deepEqual(parseRoute("#/elderly"), { name: "elderly" });
  assert.equal(isProtectedRoute({ name: "elderly" }), false);
  assert.deepEqual(parseRoute("#/login"), { name: "auth", mode: "login" });
  assert.equal(href.login, "#/login");
});

test("login and register hashes select the matching auth tab", () => {
  assert.equal(href.register, "#/login?tab=register");
  assert.deepEqual(parseRoute("#/login"), { name: "auth", mode: "login" });
  assert.deepEqual(parseRoute("#/login?tab=register"), { name: "auth", mode: "register" });
  assert.deepEqual(parseRoute("#/login?tab=login"), { name: "auth", mode: "login" });
  assert.deepEqual(parseRoute("#/login?tab=nope"), { name: "auth", mode: "login" });

  const next = encodeURIComponent("#/tasks/task_123");
  assert.deepEqual(parseRoute(`#/login?next=${next}&tab=register`), { name: "auth", mode: "register" });
  assert.equal(authHref("login"), "#/login");
  assert.equal(authHref("register"), "#/login?tab=register");
  assert.equal(authHref("register", `#/login?next=${next}`), `#/login?next=${next}&tab=register`);
  assert.equal(authHref("login", `#/login?next=${next}&tab=register`), `#/login?next=${next}`);
  assert.equal(authHref("register", `#/login?next=${encodeURIComponent("https://evil.example")}`), "#/login?tab=register");
  assert.equal(authHref("register", `#/login?next=${encodeURIComponent("//evil.example")}`), "#/login?tab=register");
});

test("default landing page is always the public home", () => {
  assert.equal(defaultHash(), "#/home");
  assert.deepEqual(parseRoute(defaultHash()), { name: "home" });
});

test("protected routes are defined by the URL, not sign-in state", () => {
  assert.equal(isProtectedRoute({ name: "home" }), false);
  assert.equal(isProtectedRoute({ name: "task", id: "t1" }), false);
  assert.equal(isProtectedRoute({ name: "auth", mode: "login" }), false);
  assert.equal(isProtectedRoute({ name: "auth", mode: "register" }), false);
  assert.equal(isProtectedRoute({ name: "tasks" }), true);
  assert.equal(isProtectedRoute({ name: "new" }), true);
  assert.equal(isProtectedRoute({ name: "friends" }), true);
  assert.equal(isProtectedRoute({ name: "conversation", id: "c1" }), true);
  assert.equal(isProtectedRoute({ name: "settings" }), true);
  assert.equal(isProtectedRoute({ name: "profile" }), true);
  assert.equal(isProtectedRoute({ name: "worker", id: "usr_a" }), false);
  assert.equal(isProtectedRoute({ name: "scores" }), true);
});

test("after-login redirect honours a safe next hash", () => {
  assert.equal(afterLoginHash("#/login"), "#/home");
  assert.equal(afterLoginHash("#/login?tab=register"), "#/home");
  const next = encodeURIComponent("#/tasks/task_123");
  assert.equal(afterLoginHash(`#/login?next=${next}`), "#/tasks/task_123");
  assert.equal(afterLoginHash(`#/login?tab=register&next=${next}`), "#/tasks/task_123");
  // Off-site or malformed next values fall back to the public home.
  assert.equal(afterLoginHash(`#/login?next=${encodeURIComponent("https://evil.example")}`), "#/home");
  assert.equal(afterLoginHash(`#/login?next=${encodeURIComponent("//evil.example")}`), "#/home");
});

test("employment query preselects publish and list views", () => {
  assert.deepEqual(parseRoute("#/tasks?employment=full_time"), { name: "tasks", employment: "full_time" });
  assert.deepEqual(parseRoute("#/tasks?employment=part_time"), { name: "tasks", employment: "part_time" });
  assert.deepEqual(parseRoute("#/tasks?employment=hourly"), { name: "tasks", employment: "hourly" });
  assert.deepEqual(parseRoute("#/tasks?employment=piece_rate"), { name: "tasks", employment: "piece_rate" });
  assert.deepEqual(parseRoute("#/tasks?employment=other"), { name: "tasks", employment: "other" });
  assert.deepEqual(parseRoute("#/tasks/new?employment=full_time"), { name: "new", employment: "full_time" });
  assert.deepEqual(parseRoute("#/tasks/new?employment=part_time"), { name: "new", employment: "part_time" });
  assert.deepEqual(parseRoute("#/tasks/new?employment=hourly"), { name: "new", employment: "hourly" });
  assert.deepEqual(parseRoute("#/tasks?employment=unknown"), { name: "tasks" });
  assert.equal(href.tasksByEmployment("full_time"), "#/tasks?employment=full_time");
  assert.equal(href.newTaskWithEmployment("part_time"), "#/tasks/new?employment=part_time");
});

test("publish dropdown categories preselect the keyword field", () => {
  assert.deepEqual(parseRoute(`#/tasks/new?keyword=${encodeURIComponent("保洁")}`), { name: "new", keyword: "保洁" });
  assert.deepEqual(parseRoute("#/tasks/new?employment=hourly&keyword=design"), {
    name: "new",
    employment: "hourly",
    keyword: "design",
  });
  assert.deepEqual(parseRoute("#/tasks/new?keyword=%20%20"), { name: "new" });
  assert.equal(href.newTaskWithKeyword("保洁"), `#/tasks/new?keyword=${encodeURIComponent("保洁")}`);
  assert.equal(
    href.newTaskWithKeyword("保洁", "hourly"),
    `#/tasks/new?employment=hourly&keyword=${encodeURIComponent("保洁")}`,
  );
});

test("existing task routes still parse", () => {
  assert.deepEqual(parseRoute("#/tasks/new"), { name: "new" });
  assert.deepEqual(parseRoute("#/tasks/task_123"), { name: "task", id: "task_123" });
  assert.deepEqual(parseRoute("#/friends"), { name: "friends" });
  assert.deepEqual(parseRoute("#/profile"), { name: "profile" });
  assert.deepEqual(parseRoute("#/users/usr_worker"), { name: "worker", id: "usr_worker" });
});

test("my-tasks route is protected and can be resumed after login", () => {
  assert.equal(href.myTasks, "#/my-tasks");
  assert.deepEqual(parseRoute("#/my-tasks"), { name: "myTasks" });
  assert.deepEqual(parseRoute(href.myTasks), { name: "myTasks" });
  assert.equal(isProtectedRoute({ name: "myTasks" }), true);
  const next = encodeURIComponent(href.myTasks);
  assert.equal(afterLoginHash(`#/login?next=${next}`), "#/my-tasks");
});

test("notification center route is protected and has a stable href", () => {
  assert.equal(href.notifications, "#/notifications");
  assert.deepEqual(parseRoute("#/notifications"), { name: "notifications" });
  assert.deepEqual(parseRoute(href.notifications), { name: "notifications" });
  assert.deepEqual(parseRoute("#/notifications?task=tsk_1"), { name: "notifications" });
  // Unknown trailing segments are ignored, as with the other hash routes.
  assert.deepEqual(parseRoute("#/notifications/unknown"), { name: "notifications" });
  assert.equal(isProtectedRoute({ name: "notifications" }), true);
  // A safe next hash can send a signed-out visitor to the notification center.
  const next = encodeURIComponent(href.notifications);
  assert.equal(afterLoginHash(`#/login?next=${next}`), "#/notifications");
});
