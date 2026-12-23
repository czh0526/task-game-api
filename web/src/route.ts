import { useEffect, useState } from "react";
import type { TaskEmployment } from "taskgame-client";

/** Which panel of the auth screen is showing. The hash is the source of truth. */
export type AuthMode = "login" | "register";

export type Route =
  | { name: "home" }
  | { name: "elderly" }
  | { name: "auth"; mode: AuthMode }
  | { name: "tasks"; employment?: TaskEmployment }
  | { name: "myTasks" }
  | { name: "new"; employment?: TaskEmployment; keyword?: string }
  | { name: "task"; id: string }
  | { name: "scores" }
  | { name: "conversation"; id: string }
  | { name: "friends" }
  | { name: "notifications" }
  | { name: "settings" }
  | { name: "profile" }
  | { name: "worker"; id: string };

const EMPLOYMENTS: TaskEmployment[] = ["full_time", "part_time", "hourly", "piece_rate", "other"];

export const href = {
  home: "#/home",
  elderly: "#/elderly",
  login: "#/login",
  /** Auth screen with the 注册 tab selected. `tab` is omitted for 登录. */
  register: "#/login?tab=register",
  tasks: "#/tasks",
  tasksByEmployment: (employment: TaskEmployment) => `#/tasks?employment=${encodeURIComponent(employment)}`,
  /** Signed-in "我的需求" page. A nested path under /tasks would be parsed as a task id. */
  myTasks: "#/my-tasks",
  newTask: "#/tasks/new",
  newTaskWithEmployment: (employment: TaskEmployment) => `#/tasks/new?employment=${encodeURIComponent(employment)}`,
  /** Publish link that preselects a category from the home page. */
  newTaskWithKeyword: (keyword: string, employment?: TaskEmployment) => {
    const params = new URLSearchParams();
    if (employment) params.set("employment", employment);
    params.set("keyword", keyword);
    return `#/tasks/new?${params.toString()}`;
  },
  task: (id: string) => `#/tasks/${encodeURIComponent(id)}`,
  scores: "#/scores",
  conversation: (id: string) => `#/chat/${encodeURIComponent(id)}`,
  friends: "#/friends",
  notifications: "#/notifications",
  settings: "#/settings",
  profile: "#/profile",
  worker: (id: string) => `#/users/${encodeURIComponent(id)}`,
};

export function parseRoute(hash: string): Route {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const question = raw.indexOf("?");
  const path = question >= 0 ? raw.slice(0, question) : raw;
  const query = question >= 0 ? new URLSearchParams(raw.slice(question + 1)) : null;
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const parts = normalized.split("/").filter(Boolean);
  const head = parts[0];
  if (!head) return { name: "home" };
  if (head === "home") return { name: "home" };
  if (head === "elderly") return { name: "elderly" };
  if (head === "login") return { name: "auth", mode: authModeFromQuery(query) };
  if (head === "tasks" && parts[1] === "new") {
    const employment = parseEmployment(query?.get("employment"));
    const keyword = query?.get("keyword")?.trim() || undefined;
    if (employment && keyword) return { name: "new", employment, keyword };
    if (employment) return { name: "new", employment };
    if (keyword) return { name: "new", keyword };
    return { name: "new" };
  }
  if (head === "tasks" && parts[1]) return { name: "task", id: safeDecode(parts[1]) };
  if (head === "tasks") {
    const employment = parseEmployment(query?.get("employment"));
    return employment ? { name: "tasks", employment } : { name: "tasks" };
  }
  if (head === "my-tasks") return { name: "myTasks" };
  if (head === "scores") return { name: "scores" };
  if (head === "chat" && parts[1]) return { name: "conversation", id: safeDecode(parts[1]) };
  if (head === "friends") return { name: "friends" };
  if (head === "notifications") return { name: "notifications" };
  if (head === "settings") return { name: "settings" };
  if (head === "profile") return { name: "profile" };
  if (head === "users" && parts[1]) return { name: "worker", id: safeDecode(parts[1]) };
  return { name: "home" };
}

/**
 * Landing route when the app opens with no hash. Navigation is driven only by
 * the URL, never by sign-in state, so the default is always the public home.
 */
export function defaultHash(): string {
  return href.home;
}

/** Pages that require a signed-in user; an anonymous visit shows a login gate. */
export function isProtectedRoute(route: Route): boolean {
  return (
    route.name === "tasks" ||
    route.name === "myTasks" ||
    route.name === "new" ||
    route.name === "scores" ||
    route.name === "conversation" ||
    route.name === "friends" ||
    route.name === "notifications" ||
    route.name === "settings" ||
    route.name === "profile"
  );
}

/**
 * Hash to open after sign-in. A login link may carry `?next=<hash>` so that
 * e.g. a visitor reading a public task detail returns there after logging in.
 * Only same-app hashes (starting with "#/") are honoured; anything else is
 * ignored to avoid open redirects. Defaults to the public home.
 */
export function afterLoginHash(hash: string = window.location.hash): string {
  return safeNext(hash) ?? href.home;
}

/**
 * Hash for the auth screen on `mode`, keeping a safe `next` from `hash`.
 * Tab switches write this so refresh and back/forward stay on the same tab.
 */
export function authHref(mode: AuthMode, hash = ""): string {
  const params = new URLSearchParams();
  const next = hash ? safeNext(hash) : null;
  if (next) params.set("next", next);
  if (mode === "register") params.set("tab", "register");
  const text = params.toString();
  return text ? `${href.login}?${text}` : href.login;
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => {
    if (!window.location.hash) {
      // Decide the landing page before the first render. Child screen effects
      // (e.g. Home writing "#/home") run before this hook's effect, so waiting
      // until an effect would let them overwrite the redirect.
      const next = defaultHash();
      window.history.replaceState(null, "", next);
      return parseRoute(next);
    }
    return parseRoute(window.location.hash);
  });
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

function authModeFromQuery(query: URLSearchParams | null): AuthMode {
  return query?.get("tab") === "register" ? "register" : "login";
}

/** Same-app `next` hash, or null when missing or unsafe (open-redirect guard). */
function safeNext(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const question = raw.indexOf("?");
  if (question < 0) return null;
  const next = new URLSearchParams(raw.slice(question + 1)).get("next");
  if (next && next.startsWith("#/") && !next.startsWith("//")) return next;
  return null;
}

function parseEmployment(value: string | null | undefined): TaskEmployment | undefined {
  return EMPLOYMENTS.find((employment) => employment === value);
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
