# AIE1903 Project 4 — 工作流讲解、初步方案与三人分工

> 更新日期：2026-12-02
> 依据：会议演示的自动化招聘工作流、GitHub `vr200707/AIE1903` 上 Project 1–3
> 的现有实现，以及本仓库 `main` 分支代码。

## 0. TL;DR

Project 4 不是从零重做招聘系统，而是在 Project 1–3 已经建好的“候选人档案、题库
生成、视频面试报告、双录屏分析”之上，加一层**招聘流程编排与协作层**：把候选人
从录入、简历评审、题目反馈迭代、AI 预面试，一路推进到真人面试预约，让流程能够
在满足条件后自动进入下一阶段，并用邮件/通知把 reviewer 和候选人串起来。

一句话目标：

> 在现有全栈系统上实现一条可演示、可复现、可解释的
> “候选人录入 → AI 简历评审 → 自动出题 → 题目反馈迭代 → AI 预面试评估 →
> 真人面试预约”半自动招聘流水线。

## 1. 项目讲解说明

### 1.1 要解决什么问题

前三个项目已经证明系统能做好三件“局部”的事：

1. 把 CV 变成结构化、可溯源的候选人档案，并给出证据状态和评分。
2. 从档案生成候选人专属的面试题，委员会审核后让候选人录视频，再做带时间戳的
   AI 点评。
3. 对候选人的研究汇报/教学演示做双录屏对齐和基于图像证据的评审。

Project 4 要解决的是这些能力之间的**衔接问题**：现在每一步都要人手动点下一步，
reviewer 之间没有统一的提交与汇总，候选人提交之后也没有自动进入预约真人面试的
通道。Project 4 把这些步骤串成一条有状态、有规则、可追溯的工作流。

### 1.2 完整流程

```text
候选人录入（手动新建 / 邮件进入）
        │
        ▼
AI 生成简历总结报告
        │
        ▼
Reviewer 邮件评审（多人分别提交）
        │
        ▼
所有 reviewer 提交且均为通过类结果 → 自动推进
        │
        ▼
AI 根据 CV 生成一面题库（默认约 5 题）
        │
        ▼
Reviewer 对题目提出修改/删除意见
        │
        ▼
AI 根据反馈重新生成题库
        │
        ▼
候选人完成 AI 预面试（当前用模拟提交，未来接真实录屏）
        │
        ▼
生成 AI 面试评估报告
        │
        ▼
一面通过 → 选择时间并匹配可用面试官
        │
        ▼
完成真人面试预约
```

### 1.3 每个环节的含义

| 环节 | 业务含义 | 当前状态 |
| --- | --- | --- |
| 候选人录入 | 手动上传/新建候选人，或从邮件进入 | 手动创建入口可演示；邮件进入待补 |
| AI 简历评审 | 基于 P1 档案生成总结报告，多位 reviewer 查看并提交意见 | P1 已有档案和评分，P4 要加“多人评审”和汇总 |
| 自动流转 | 两位 reviewer 都提交并通过后，无需人工触发即进入下一阶段 | P4 核心新增：流程状态机 |
| 一面题库生成 | 复用 P2 的题目生成能力，从 CV/档案生成约 5 道题 | 已具备，P4 要接到流程里并支持反馈迭代 |
| 题目反馈迭代 | reviewer 提出删除/修改意见，AI 重新生成 | P2 已有增删改，P4 要加“反馈驱动重生成”和版本记录 |
| AI 预面试 | 候选人提交回答，系统生成评估报告，指出缺点/改进点 | 演示先用模拟提交；真实录屏可复用 P2/P3 能力 |
| 真人面试预约 | 用户选时间，系统匹配可用面试官 | 目前缺教师/面试官名录和可用时间匹配，P4 要建最小可用模型 |

## 2. 前三个项目能复用什么

| Project 4 需要 | 复用现有能力 | 新增内容 |
| --- | --- | --- |
| 候选人录入 | P1 `/api/upload`、`/api/analyze`、`/api/profile` | 流程“案例/岗位”包装层、手动新建表单 |
| AI 简历总结 | P1 六模块档案、`/api/score`、`overall_evaluation` | 面向 reviewer 的总结报告视图和评审意见模型 |
| 多人评审 | P2 委员会审核题目的交互模式 | reviewer 身份、评审记录、汇总规则、邮件通知 |
| 一面题库生成 | P2 `POST /api/interview/question-sets` | 流程内自动触发、默认 5 题、版本管理 |
| 题目反馈迭代 | P2 题目 edit/delete/approve/publish | 反馈对象、按反馈重新生成、v1/v2 版本历史 |
| AI 预面试 | P2 视频上传/转写/逐题评析/报告 | 文本模拟提交路径、预面试通过判定 |
| 真人面试预约 | 无直接对应 | 面试官名录、可用时间段、匹配与预约 API/页面 |
| 录制与视觉分析 | P3 `/api/seminars` 双录屏与视觉证据 | 后续可选项，当前演示不强制接入 |
| 持久化与异步 | P2 `InterviewStore` SQLite、P3 原子 JSON/任务队列模式 | 新建 `WorkflowStore` 和统一任务状态模型 |

结论：**P4 的主要工作量在流程编排、评审/反馈/预约的数据模型和对应页面**，而不是
重新实现 AI 抽取、题目生成或视频分析。

## 3. 初步方案

### 3.1 演示优先的范围界定

为了在课程演示中稳定跑通，P4 第一版采用以下边界：

- 持久化沿用现有 SQLite 模式，单进程运行，不引入生产级鉴权、队列和数据库。
- 邮件用**可观测的本地 outbox**：未配置 SMTP 时把邮件写到
  `.cache/mail_outbox/` 并在 UI 展示“已发送/预览”，配置 SMTP 后走真实发送。
  这样避免演示时邮箱账号复用和 reviewer 身份混乱。
- AI 预面试第一版用**文本模拟提交**：候选人逐题输入答案，后端调 LLM 生成报告。
  真实录屏分析作为增强项，直接复用 P2 的视频分析链路。
- 真人面试预约第一版建**最小可用面试官目录和可用时间段**，用种子 JSON/CSV 导入，
  不做完整日历系统。
- reviewer 数量、通过阈值、自动流转条件做成配置项，默认 2 人全部通过。

### 3.2 总体架构

```text
Next.js 前端（recruitment 流程页面）
        │ /api/recruitment/*（Next 代理）
        ▼
FastAPI workflow_api.py
        │
        ├── workflow_service.py   流程状态机与自动流转
        ├── workflow_store.py     SQLite 持久化
        ├── notifications.py      邮件 outbox / SMTP
        ├── review_service.py     AI 简历总结 + reviewer 评审汇总
        ├── question_feedback.py  题目反馈与重生成
        ├── preinterview.py       AI 预面试提交与报告
        └── scheduling.py         面试官目录、可用时间与预约
        │
        ▼
复用 app/interview_*、app/api.py、app/llm.py、app/scorer.py
```

建议把 P4 的实体集中在 `/api/recruitment` 前缀下，避免和已有 `/api/interview`、
`/api/seminars` 产生语义冲突。内部通过 service 层调用现有函数，不复制
`interview_questions.generate_question_set` 等核心逻辑。

### 3.3 流程状态机

```text
created
  → resume_review        （简历总结生成，reviewer 收到通知）
  → question_generation  （所有 reviewer 提交且均为通过类结果，自动流转）
  → question_review      （一面题库已生成，反馈开启）
  → pre_interview        （题库定稿/发布，候选人开始作答）
  → scheduling           （预面试报告通过，进入真人面试预约）
  → scheduled            （成功匹配并预约面试官）

终态：completed / rejected / on_hold
```

自动流转规则：

- `resume_review → question_generation`：`required_reviewers` 全部提交，且
  `decision ∈ {pass, pass_with_concerns}`。
- `question_generation → question_review`：题库生成成功且至少 1 道题保留。
- `question_review → pre_interview`：题库被发布，或人工确认定稿。
- `pre_interview → scheduling`：预面试报告状态为通过，或 reviewer 人工放行。
- `scheduling → scheduled`：系统匹配到可用时间段并成功预约。

任何失败都回到原状态并写 `warnings`/`error`，不静默跳过。

### 3.4 数据模型草案

核心实体：

| 实体 | 关键字段 | 说明 |
| --- | --- | --- |
| `recruitment_case` | `case_id`、`profile_id`、`role_context`、`status`、`required_reviewers`、`timeline_json` | 一次招聘流程的主实体，绑定 P1 档案 |
| `review` | `review_id`、`case_id`、`reviewer_email`、`decision`、`comments`、`created_at` | 每人一条评审记录 |
| `question_feedback` | `case_id`、`question_set_id`、`question_id`、`action`、`comment` | 题目级反馈，action 为 keep/edit/delete |
| `pre_interview` | `case_id`、`question_set_id`、`submission_json`、`report_json`、`status` | 模拟提交或未来视频引用 |
| `interviewer` | `interviewer_id`、`name`、`email`、`department`、`expertise` | 面试官名录 |
| `availability_slot` | `interviewer_id`、`start_at`、`end_at`、`status` | 可用/已预约/不可用 |
| `booking` | `case_id`、`interviewer_id`、`slot_id`、`booked_at` | 预约结果 |

`decision` 枚举建议：`pass`、`pass_with_concerns`、`on_hold`、`reject`。只有前两个
属于“通过类结果”。评审不通过时流程进入 `on_hold` 或 `rejected`，并允许 coordinator
人工重启或终止。

### 3.5 API 草案

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `POST` | `/api/recruitment/cases` | 手动新建候选人流程，可同时上传档案 |
| `GET` | `/api/recruitment/cases` | 流程列表，按状态筛选 |
| `GET` | `/api/recruitment/cases/{case_id}` | 流程详情、时间线和当前阶段 |
| `POST` | `/api/recruitment/cases/{case_id}/reviews` | 提交 reviewer 评审意见 |
| `POST` | `/api/recruitment/cases/{case_id}/questions/generate` | 生成/重新生成一面题库 |
| `POST` | `/api/recruitment/cases/{case_id}/questions/{question_id}/feedback` | 提交题目反馈 |
| `POST` | `/api/recruitment/cases/{case_id}/pre-interviews` | 创建模拟预面试提交 |
| `GET` | `/api/recruitment/cases/{case_id}/pre-interviews/{id}/report` | 获取预面试报告 |
| `GET` | `/api/recruitment/interviewers` | 获取面试官名录 |
| `GET` | `/api/recruitment/availability?from=&to=` | 查询可用时间段 |
| `POST` | `/api/recruitment/cases/{case_id}/booking` | 按偏好时间预约面试官 |

错误结构沿用现有 `detail.code` + `detail.detail` 模式；所有异步 AI 调用沿用 P1/P2
的 `202` + 轮询习惯，避免 Next.js 代理超时。

### 3.6 前端页面与信息架构

前端复用现有 Next.js + Tailwind + 组件风格，新增一组 `recruitment` 页面：

| 页面 | 内容 |
| --- | --- |
| `/recruitment` | 流程总览：候选案例列表、状态筛选、新建候选人入口 |
| `/recruitment/[caseId]` | 流程详情：当前阶段、评审汇总、题库、时间线 |
| `/recruitment/[caseId]/review` | reviewer 身份切换 + 简历总结 + 提交评审意见 |
| `/recruitment/[caseId]/questions` | 题库反馈：保留/修改/删除、提交反馈、触发重生成 |
| `/recruitment/[caseId]/pre-interview` | 候选人模拟作答、提交、查看 AI 预面试报告 |
| `/recruitment/[caseId]/schedule` | 选择时间、查看匹配的可用面试官、确认预约 |

演示层的 reviewer 身份可以在页面顶部用选择器模拟，URL 中带 reviewer token；后台仍
按 `reviewer_email` 或 `reviewer_id` 区分记录。这样不依赖真实邮箱登录，又能跑通
“两人分别提交”的完整链路。

### 3.7 阶段计划

| 阶段 | 内容 | 出口条件 |
| --- | --- | --- |
| Phase 0 | 冻结 P4 数据契约与 API 草案，确定状态机和评审阈值 | `contracts/workflow.schema.json` 草案 + API 文档 |
| Phase 1 | 后端流程骨架：case/review/status 状态机、SQLite store、outbox 通知 | 能手动新建案例并提交两条评审，自动流转到题库阶段 |
| Phase 2 | 接入 P2 题库生成与反馈重生成，补版本历史和题目反馈 | 能生成 5 题、提交删除意见、重新生成 v2 题库 |
| Phase 3 | AI 预面试模拟提交与报告，通过判定 | 候选人文案作答后得到逐题报告与总体结论 |
| Phase 4 | 面试官名录、可用时间匹配与预约；前端全流程页面 | 从新建候选人到预约成功的端到端演示 |
| Phase 5 | 测试、TA 复现脚本、README 更新、演示排练 | 后端测试、前端 lint/build、完整演示一次通过 |

## 4. 三人分工说明

团队为三人，其中一人负责前端，另外两人负责后端与集成。建议按“纵向切流程、横向
共享契约”来分，避免三人都在同一文件里互相等待。

### 角色 A：后端 + 流程编排 + AI 评审

负责范围：

- `recruitment_case`、`review`、状态机、自动流转规则。
- AI 简历总结报告的生成与 reviewer 评审汇总。
- 邮件/通知 outbox 与 reviewer token 链接。
- 复用 P2 题目生成，实现题库 v1 生成、反馈记录和 v2 重生成。
- `/api/recruitment/cases`、`/reviews`、`/questions/*` 等路由。

主要交付：

- `workflow_store.py`、`workflow_service.py`、`review_service.py`、
  `question_feedback.py`、`notifications.py` 及对应测试。

### 角色 B：后端 + 预面试 + 真人面试预约

负责范围：

- AI 预面试模拟提交、LLM 评估报告、通过判定。
- 面试官名录、可用时间段、匹配与预约 API。
- P4 的持久化表结构、种子数据导入（面试官/时间槽）。
- 与角色 A 共同维护 `contracts/workflow.schema.json`。

主要交付：

- `preinterview.py`、`scheduling.py`、`interviewer_directory` 种子数据、
  `tests/test_workflow.py` 中预面试和预约部分的测试。

### 角色 C：前端 + 集成 + 文档

负责范围：

- `/recruitment` 系列页面和流程状态展示。
- reviewer 身份切换、评审提交、题目反馈、预面试作答、预约选择等交互。
- 前端 API 客户端、类型定义、错误和轮询状态处理。
- TA 复现脚本、README 更新、演示排练。

主要交付：

- `frontend/app/recruitment/*` 页面、`frontend/lib/workflow.ts`、
  前端测试、端到端验收清单。

### 依赖关系

- C 依赖 A/B 在 Phase 0 冻结的契约；先定 schema，再并行开发。
- A 的题库重生成依赖 A 自己接入 P2，不阻塞 B。
- B 的预约不依赖预面试报告的 LLM 细节，可以先做名录和时间槽。
- C 可以先接 mock 数据搭页面，Phase 2 后逐步换成真实 API。

## 5. 验收标准

课程演示可复现的最小闭环：

1. 从手动新建候选人开始，上传/复用 P1 档案。
2. 系统生成 AI 简历总结报告，并给两位 reviewer 发通知。
3. 两位 reviewer 分别提交通过类意见后，流程自动进入题库阶段。
4. 系统从档案生成约 5 道一面题；reviewer 删除 1 道并提交反馈。
5. AI 根据反馈重新生成题库，界面能看到 v1/v2 差异。
6. 候选人用模拟提交完成预面试，系统生成逐题报告和总体结论。
7. 预面试通过后，用户选择时间，系统匹配可用面试官并完成预约。
8. 后端测试通过，前端 `lint` 和 `build` 通过，README 有 TA 可复现步骤。

## 6. 风险与待确认

| 风险 | 应对 |
| --- | --- |
| 邮件账号复用、reviewer 身份区分困难 | 演示默认用 outbox + token 链接，不依赖真实登录 |
| 题库格式不稳定、重生成后质量波动 | 固定 JSON schema 校验，保留 v1/v2 和 fallback 模板 |
| AI 预面试真实录屏尚未接入 | 第一版用文本模拟提交；真实路径复用 P2 视频分析 |
| 面试官名录数据不足 | 用可导入的种子 JSON/CSV 建立最小目录，人工补充 |
| 自动流转误判 | 状态机只做确定条件判断，评审不通过时人工放行或终止 |
| 异步任务重启后丢失 | 沿用 P2/P3 的单进程演示假设，重启后标记可重试 |

## 7. 下一步

- [ ] 确认三位成员与角色 A/B/C 的对应关系。
- [ ] 从 `main` 创建 `project4-recruitment-workflow` 分支。
- [ ] 完成 Phase 0 契约：状态机、实体、API 和前端页面信息架构。
- [ ] 搭出 `/recruitment` 页面骨架和 `/api/recruitment` 路由骨架。
- [ ] 先用合成候选人和两条模拟评审跑通自动流转。
