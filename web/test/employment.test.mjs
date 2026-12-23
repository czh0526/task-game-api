import assert from "node:assert/strict";
import test from "node:test";
import { employmentFromKeyword } from "../src/format.ts";

test("household and cooking keywords default to hourly", () => {
  for (const keyword of ["家政", "保洁", "做饭", "家政, 做饭"]) {
    assert.equal(employmentFromKeyword(keyword), "hourly", keyword);
  }
});

test("repair, escort and legal keywords default to piece rate", () => {
  for (const keyword of ["维修", "陪诊", "法律服务", "法律顾问"]) {
    assert.equal(employmentFromKeyword(keyword), "piece_rate", keyword);
  }
});

test("daytime, nanny and live-in keywords default to full time", () => {
  for (const keyword of ["白班", "育儿嫂", "住家"]) {
    assert.equal(employmentFromKeyword(keyword), "full_time", keyword);
  }
});

test("housekeeper keyword defaults to part time", () => {
  assert.equal(employmentFromKeyword("管家"), "part_time");
});

test("unknown or empty keywords leave employment untouched", () => {
  for (const keyword of ["", "设计", "前端", undefined, null]) {
    assert.equal(employmentFromKeyword(keyword), "", String(keyword));
  }
});

test("the first matching group wins for mixed keywords", () => {
  assert.equal(employmentFromKeyword("做饭, 白班"), "hourly");
  assert.equal(employmentFromKeyword("白班, 管家"), "full_time");
});
