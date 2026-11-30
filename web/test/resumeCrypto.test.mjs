import assert from "node:assert/strict";
import test from "node:test";
import { canonicalResume } from "../src/resumeCrypto.ts";

test("canonical resume bytes match the server layout", () => {
  const got = canonicalResume({
    entry_id: "rsm_abc",
    worker_user_id: "usr_w",
    role: "clean",
    employer_user_id: "usr_e",
    employer_name: "Li",
    start: "2024-01",
    end: "2024-06",
    description: "weekly",
    signer_user_id: "usr_e",
  });
  const want =
    "taskgame.resume.v1\n" +
    "entry_id\n7\nrsm_abc\n" +
    "worker_user_id\n5\nusr_w\n" +
    "role\n5\nclean\n" +
    "employer_user_id\n5\nusr_e\n" +
    "employer_name\n2\nLi\n" +
    "start\n7\n2024-01\n" +
    "end\n7\n2024-06\n" +
    "description\n6\nweekly\n" +
    "signer_user_id\n5\nusr_e\n";
  assert.equal(got, want);
});

test("description newlines are counted in bytes and do not shift the next field", () => {
  const got = canonicalResume({
    entry_id: "rsm_abc",
    worker_user_id: "usr_w",
    role: "clean",
    employer_user_id: "usr_e",
    employer_name: "Li",
    start: "2024-01",
    end: "",
    description: "a\nb",
    signer_user_id: "usr_e",
  });
  assert.match(got, /description\n3\na\nb\nsigner_user_id\n5\nusr_e\n$/);
});
