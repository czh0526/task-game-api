import assert from "node:assert/strict";
import test from "node:test";
import {
  ELDERLY_ALL,
  ELDERLY_CATEGORIES,
  countElderlyTasks,
  mergeElderlyTasks,
  visibleElderlyTasks,
} from "../src/elderlyCommunity.ts";
import { employmentFromKeyword } from "../src/format.ts";

test("elderly categories cover care, meals, cleaning, repair and legal help", () => {
  const keywords = ELDERLY_CATEGORIES.map((c) => c.keyword);
  const ids = ELDERLY_CATEGORIES.map((c) => c.id);
  assert.equal(new Set(keywords).size, keywords.length);
  assert.equal(new Set(ids).size, ids.length);
  for (const category of ELDERLY_CATEGORIES) {
    assert.ok(category.label && category.desc && category.hint, category.id);
    if (category.employment) {
      assert.equal(employmentFromKeyword(category.keyword), category.employment, category.keyword);
    }
  }
  assert.deepEqual(keywords, ["陪诊", "居家陪护", "做饭", "保洁", "维修", "法律顾问"]);
});

test("merging category pages deduplicates by id and sorts newest first", () => {
  const a = { id: "tsk_a", created_at: "2026-12-01T10:00:00Z" };
  const b = { id: "tsk_b", created_at: "2026-12-03T10:00:00Z" };
  const c = { id: "tsk_c", created_at: "2026-12-02T10:00:00Z" };
  const merged = mergeElderlyTasks([[a, b], [b, c]]);
  assert.deepEqual(merged.map((task) => task.id), ["tsk_b", "tsk_c", "tsk_a"]);
});

test("counts and filter select only the chosen category", () => {
  const pages = {
    陪诊: [{ id: "t1", created_at: "2026-12-01T10:00:00Z" }],
    做饭: [
      { id: "t2", created_at: "2026-12-02T10:00:00Z" },
      { id: "t3", created_at: "2026-12-03T10:00:00Z" },
    ],
  };
  const counts = countElderlyTasks(pages);
  assert.equal(counts["陪诊"], 1);
  assert.equal(counts["做饭"], 2);
  assert.equal(counts["维修"], 0);
  assert.deepEqual(visibleElderlyTasks(pages, "做饭").map((t) => t.id), ["t3", "t2"]);
  assert.deepEqual(visibleElderlyTasks(pages, ELDERLY_ALL).map((t) => t.id), ["t3", "t2", "t1"]);
});
