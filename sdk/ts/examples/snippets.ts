/**
 * Typechecked samples for docs/client-ts.md.
 * These functions are not a live script. examples/exclusive.mjs calls a server.
 */
import {
  TaskGameClient,
  apiKey,
  bearer,
  isTaskGameError,
  verifyWebhookSignature,
  parseWebhookEnvelope,
  type TaskCreate,
} from "../dist/index.js";

export async function registerAndLogin(email: string, password: string): Promise<TaskGameClient> {
  const anon = new TaskGameClient({ baseUrl: "http://127.0.0.1:8891" });
  const session = await anon.register({ email, password });
  const authed = anon.withAuth(bearer(session.access_token));
  const me = await authed.me();
  if (me.id !== session.user.id) {
    throw new Error("token subject did not match the registered user");
  }
  const named = await authed.updateMe({ nickname: "阿宁" });
  if (named.nickname !== "阿宁" || named.id !== me.id) {
    throw new Error("profile update did not keep the same user");
  }
  return authed;
}

export function clients(publisherJwt: string, executorJwt: string): { publisher: TaskGameClient; executor: TaskGameClient } {
  const publisher = new TaskGameClient({
    baseUrl: "http://127.0.0.1:8891",
    auth: bearer(publisherJwt),
  });
  return { publisher, executor: publisher.withAuth(bearer(executorJwt)) };
}

export function taskBody(deadline: string): TaskCreate {
  return {
    title: "Translate release notes",
    description: "Translate the v0.1 notes from Chinese to English.",
    payment: { mode: "one_shot", amount: 500 },
    acceptance: {
      deadline,
      quality: "Meets the written acceptance bar",
      review_hours: 72,
    },
    assignee_policy: { type: "open" },
  };
}

/** In milestone mode each confirm releases one milestone. */
export function milestoneBody(deadline: string): TaskCreate {
  const body = taskBody(deadline);
  return {
    ...body,
    payment: {
      mode: "milestone",
      amount: 500,
      milestones: [
        { id: "draft", amount: 200, condition: "Draft delivered" },
        { id: "final", amount: 300, condition: "Final copy delivered" },
      ],
    },
  };
}

export async function confirmMilestone(publisher: TaskGameClient, taskId: string, milestoneId: string) {
  return publisher.confirmTask(taskId, { milestone_id: milestoneId });
}

export async function readWebhook(secret: string, rawBody: string, signature: string | null) {
  const ok = await verifyWebhookSignature(secret, rawBody, signature ?? "");
  if (!ok) return undefined;
  return parseWebhookEnvelope(rawBody);
}

export function explainAuth(apiKeyValue: string): TaskGameClient {
  return new TaskGameClient({
    baseUrl: "http://127.0.0.1:8891/v1",
    auth: apiKey(apiKeyValue),
  });
}

export function errorCode(error: unknown): string | undefined {
  if (!isTaskGameError(error)) return undefined;
  return `${error.status} ${error.code}`;
}
