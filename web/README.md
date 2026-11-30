# 家政服务 Web

给雇主和服务者用的本地演示界面。文案是中文，任务 id、状态和字段名保持英文。页面通过 [`sdk/ts`](../sdk/ts)（npm 包名 `taskgame-client`）调用本机 API，不走 registry。独占、竞争、协作和模拟托管都还在，页面上把它们说成专属上门、多人应征和协作上门。

## 运行

终端 1，在仓库根目录启动 API：

```bash
docker compose up -d   # 3 个独立 MySQL 实例（3307/3308/3309）+ Redis（默认 SSE 信号总线）
make run               # etc/taskgame.yaml，API http://127.0.0.1:8891
```

终端 2：

```bash
cd web
npm install
npm run dev
```

浏览器打开 `http://localhost:5137`。未登录也能看到 `#/home` 公开首页：按独占、竞争、协作三类展示最近任务，并提供「按关键字分类」筛选栏——点击关键字后三类任务只显示带该关键字的任务，任务卡片上的 `#关键字` 也可点选。创建任务时在「关键字 keywords」里用逗号或空格分隔即可设置（最多 20 个，每个不超过 64 字节，自动去重）。首页还提供「按任务属性分类」筛选：时限（三天内 / 一周内 / 其它）、周期（一次性 / 每天 / 每周 / 每月）、完成者条件（真人、Agent、年轻人、女孩、强壮的男士、有经验等），任务卡片展示位置、时限、周期和所需完成者。创建任务的「任务属性 attributes」里可填写位置、经纬度（纬度经度要一起填，也可用「使用我的当前位置」）、选择时限与周期、点选或输入完成者条件；报酬额仍由 payment.amount 决定，不重复存储。首页还提供「按距离筛选」：填中心点经纬度与半径即可只看范围内的任务（也可用当前位置），并有排序下拉（最新 / 报酬最高 / 截止最近 / 距离最近）。首页顶部的全文搜索框按回车即可检索标题、描述和关键字（`q`）。这些筛选都通过 `GET /v1/tasks` 的查询参数在服务端对全部任务执行，返回 `total` 命中数，不受单页 100 条限制。筛选条件写进 URL（如 `#/home?q=设计&keyword=design&latitude=39.9&longitude=116.4&radius=10`），刷新或分享链接都能还原；「清除全部筛选」会一次清空。可切换「全部任务」，每类的「查看全部」会带 `?kind=` 跳到任务列表并预选类型。「只看可接」和参与操作需要登录。点右上角「登录 / 注册」进入 `#/login`；注册或登录成功后，Bearer JWT 和用户 id 写进 `localStorage`，之后的任务请求带 `Authorization: Bearer`。Vite 在该端口使用严格模式，端口被占用时直接报错；`npm run preview` 使用 4173。服务只给这些本机源回 CORS 头：`localhost`、`127.0.0.1`、`[::1]` 的端口 5137、5138、4173 和 5173–5185。允许的方法包括 GET、POST、PUT、PATCH 和 DELETE。`POST /v1/register`、`POST /v1/login`、`GET /v1/tasks` 和 `GET /v1/me` 走同一套 CORS。

```bash
cd web
npm install
npm run build
```

`npm run build` 会先编译 `../sdk/ts`，再做类型检查和 Vite 打包。

## 账号

打开页面先注册或登录。密码至少 8 个字符。注册时可以选填昵称，也可以以后再设。服务签发的 JWT 与 `make token` 相同（HS256，`sub` 为 `usr_…`）。顶栏把当前用户显示成昵称（没有昵称时才用用户 id 的后 6 位占位）。「用户信息」里邮箱和用户 id 只读，昵称可以保存和更新。退出登录会清掉本机令牌。密码不能在这一页修改。

「我的履历」（`#/profile`）把姓名、性别、户口所在地排成一行，身份证号、年龄、联系方式排成下一行。年龄不填写，按身份证号里的出生日期计算（18 位取第 7–14 位，15 位按 19YY）。身份证号在自己的页面是完整的，公开档案只显示前 6 位和后 4 位（更短的号码只留首尾）。联系方式、个人介绍、特长说明和其它补充按填写原文公开。个人照片单张不超过 1M，最多 5 张。工作经历只记开始时间、结束时间（空着表示至今）、工作介绍，以及雇主是否愿意协助确认；愿意时再填雇主电话，不愿意则不留电话。服务者档案是 `#/users/{userId}`，需求详情里服务者名字旁的「履历」也进这里。

侧栏和登录页里的「开发快捷身份」仍可切回静态密钥：

`etc/taskgame.yaml` 里的开发密钥：

| 角色 | `X-Api-Key` | 用户 id |
| --- | --- | --- |
| 雇主 | `dev-publisher-key` | `usr_publisher` |
| 服务者 | `dev-executor-key` | `usr_executor` |
| 裁定者 | `dev-arbiter-key` | `usr_arbiter` |

展开后，两个角色按钮会写回对应的 API Key 和用户 id。Base URL、API Key、用户 id 都可以改。第二位服务者没有静态密钥时：

```bash
make token USER_ID=usr_extra
```

把鉴权改成 Bearer，贴上 JWT，用户 id 填 `usr_extra`。`make` 会先回显命令，整段输出可以一起贴，页面会从中取出 JWT。界面上的用户 id 用来决定按钮和默认聊天对象，真正的调用身份仍是密钥或 JWT 的 `sub`，两边要一致。

## 环境变量和 localStorage

| 键 | 作用 |
| --- | --- |
| `VITE_TASKGAME_BASE_URL` | 还没有保存过设置时，作为 Base URL 的初始值 |
| `taskgame.web.settings` | JSON：`baseUrl`、`role`、`authMode`（`apiKey` 或 `bearer`）、`apiKey`、`bearerToken`、`userId`、`email`。没有密钥也没有 JWT 时停在登录页 |

任务详情会读取绑定会话的历史（`GET /chats/{id}/messages`，页内从旧到新）。侧栏没有「会话」。侧栏「设置」是用户信息，不是开发密钥表单。侧栏「邀请」列出 `GET /me/invites?status=pending`。侧栏「好友」可以按用户 id 发申请、处理收到和发出的申请、建分组、改名、排序、删除分组，以及把好友移进分组或未分组。好友、申请、点选、会话标题和参与者都只显示昵称，例如 `阿宁同学`。没有昵称时是 `...` 加用户 id 后 6 位。点别人的昵称会在新标签打开一对一会话（`POST /chats` `{type: direct}`），不要求已经是好友，也不会因此加好友。已经有过会话就打开原来的那条。不能和自己开。分组只属于自己。单击一位好友、未读数字，或点「发消息」，会先 `POST /chats` `{type: direct, user_id}`，再在新的浏览器标签打开 `#/chat/{chatId}`。已经有过一对一会话就打开原来的那条。分组和解除好友仍是旁边的下拉和按钮。有未读时名字旁显示红色数字，只来自 `GET /friends` 的 `unread_count`（这一对的一对一会话）。打开会话并看到消息后会 `POST /chats/{chatId}/read`，好友页随即刷新，数字消失。好友列表大约每 5 秒刷新一次。创建任务的指定人，和任务详情里的再邀请，都可以从好友列表点选用户 id。任务列表的「可接任务」使用 `assignable=me`。创建页可以选择开放、能力门槛或指定人。任务会话仍在任务详情里。

## 三条任务

金额是模拟积分。创建页的报酬模式默认是一次性 `one_shot`，独占和竞争也可以选分阶段 `milestone`。分阶段时先填 `payment.amount` 作为托管总额，再把 1–20 个阶段的 `amount` 拆到与总额相等。每个阶段要有合法 `id` 和验收条件 `condition`，请求不带 `status`。协作任务仍只发送 `one_shot`。注资不变，一次托管全部 `payment.amount`。

任务详情列出各阶段的 id、金额、条件和状态（`pending` / `submitted` / `released` / `disputed`）。执行者从待提交阶段里选择 `milestone_id` 再提交；同一时间只能有一个阶段处于待确认。发布者确认时带上该阶段的 `milestone_id`，只拨付这一阶段，任务回到进行中，直到最后一阶段结算。请对方修改会退回这一阶段的当前提交，阶段回到 `pending`。竞争任务里，某一阶段的第一份提交进入待确认，在确认或退回之前不能再交。

承接策略可选开放、能力门槛或指定人。任务详情会显示提交、下一步、截止时间、请对方修改、取消、协商和（裁定者登录时）裁定。分别结算的席位仍用「退回该席」和「确认拨付」。

1. **exclusive**：发布者创建并注资，执行者接受、提交，发布者确认。确认体是 `{}`，结束后状态为 `settled`。
2. **competitive**：`settlement_rule` 固定 `winner_take_all`。两个执行者都接受并提交后，发布者先不带 `submission_id` 确认。400 的 `message` 交给 SDK 的 `submissionIdsFromConfirmError`，页面按 `created_at` 顺序列出 id，选定后再确认。
3. **collaborative**：`on_dropout` 固定 `replace`。各席 `share_bps` 合计 10000。执行者接受时选择展开后的 `role_id`。退出后该席回到 `open`，佣金和能力分为 0。再用同一个 `role_id` 接受，就是补位。协作任务不能分阶段。

   创建页按「角色 × 人数」填写，同一种角色不用逐行加席。每一行是一种角色：显示名称、可选基础 id、人数。未勾选「手动调整各席 share_bps」时，请求发送角色模板：`quantity` 是人数，`share_bps` 是这一角色的合计（各角色相加为 10000，人数不乘进去）。服务端按人数展开；除不尽时，多出来的基点加在该角色最后几席。人数为 1 时席位 id 就是基础 id，大于 1 时是 `design_1`…`design_4`。例如 4×设计（基础 id `design`）和 2×文案（`copy`）展开成 `design_1`…`design_4` 与 `copy_1`、`copy_2`。10000 先在全部席位间均分，再按角色合计交给服务端，预览和结算一致。基础 id 留空时，名称若已是合法 slug 就用名称，否则按顺序用 `role`、`role2`、`role3`。勾选手动调整后，请求改为逐席的扁平 `roles[]`（省略 `quantity`），合计仍须是 10000。

分阶段（独占或竞争）：创建时选 `milestone`，注资仍是全额。接受后按阶段提交、确认。确认体带 `milestone_id`。还有未拨付阶段时状态回到 `active`。最后一阶段确认后才是 `settled`。请对方修改只退回当前待确认的阶段。

积分页读 `GET /v1/users/{userId}/scores` 的 `integrity` 和 `ability`。

## Run

```bash
docker compose up -d   # 3 independent MySQL cells on 3307/3308/3309 + Redis (default SSE bus)
make run               # etc/taskgame.yaml, API on http://127.0.0.1:8891
cd web && npm install && npm run dev
```

Open `http://localhost:5137` for the public homepage: visitors can browse exclusive, competitive, and collaborative housekeeping demands without signing in. `#/profile` edits personal details and work history. Age is calculated from the ID number. A work entry can record whether the employer is willing to help confirm it, and a phone number only when they are. `#/users/{userId}` shows the same compact profile with a masked ID. Use 「登录 / 注册」 in the header to reach `#/login`; after signing in with email and password, the JWT and user id are stored in `localStorage` and sent as Bearer. Nickname is optional at register and can be saved later on 设置 (`#/settings`). Email is shown there and is read-only. The collapsed「开发快捷身份」panel still switches `dev-publisher-key` (`usr_publisher`) and `dev-executor-key` (`usr_executor`). Connection settings live in `taskgame.web.settings`. Optional `VITE_TASKGAME_BASE_URL` applies only before that key exists. The left nav has no sessions entry. Friends, requests, the friend picker, chat headers, and participant labels show the nickname alone. A missing nickname falls back to `...` plus the last 6 characters of the user id. Clicking someone else's nickname opens that pair's direct chat in a new tab. Friendship is not required and is not created. The same chat id is reused. Double-click a friend (or use 发消息) to open `#/chat/{chatId}` in a new browser tab. That page loads `GET /chats/{id}` and `GET /chats/{id}/messages`. The task detail page still has the task chat.

Exclusive and competitive tasks can use `payment.mode = milestone`. The create form keeps `payment.amount` as the escrow total and checks that stage amounts sum to it. Collaborative creates stay `one_shot`. After funding, the task page submits, confirms, and revises one `milestone_id` at a time.
