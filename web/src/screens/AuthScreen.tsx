import { LoginForm } from "../LoginForm";
import { authHref, type AuthMode } from "../route";
import { Screen } from "../ui";

/** Standalone sign-in page. The gate modal reuses the same form via LoginForm. */
export function AuthScreen({ mode }: { mode: AuthMode }) {
  return (
    <Screen
      title={mode === "register" ? "注册家政服务" : "登录家政服务"}
      lede="用邮箱和密码进入。成功后签发的 JWT 与现有 Bearer 鉴权相同（HS256，sub 为用户 id），并保存在这台浏览器里。登录后可以直接发布任务。"
    >
      <LoginForm
        mode={mode}
        onModeChange={(next) => {
          if (next === mode) return;
          window.location.hash = authHref(next, window.location.hash);
        }}
      />
    </Screen>
  );
}
