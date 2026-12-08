# AIE1903 Project 4 — 后端 A 工作手册

> 阅读对象：负责 Project 4「流程编排 + 邮件通知 + 简历评审 + 题库生成/反馈迭代」
> 的后端成员 A。
> 编写日期：2026-12-03
> 前置仓库：`https://github.com/vr200707/AIE1903`

这份手册是自包含的：你不需要对话记录，只需要本文件和远端仓库即可独立完成工作。
手册会说明你要做什么、怎么接进现有代码、哪些接口要留给后端 B 和前端 C，以及
如何验证自己完成的部分。

## 0. 一句话任务

你负责 Project 4 的**流程总线**：

1. 建立招聘案例 `recruitment_case` 和流程状态机。
2. 生成 AI 简历评审摘要，支持多位 reviewer 提交意见，并在满足条件时自动推进。
3. 用邮件 outbox 给 reviewer 发通知和评审链接。
4. 复用 Project 2 的题库生成能力，支持 reviewer 对题目提交反馈并让 AI 重新生成。
5. 把上述能力暴露为 `/api/recruitment/*`。
6. 为后端 B 的“AI 预面试”和“真人面试预约”提供稳定的状态查询与流转接口。

你**不负责**：

- AI 预面试的提交和报告生成。
- 面试官名录、可用时间匹配和预约实现。
- 前端页面。

这些分别由后端 B 和前端 C 负责，但你需要给他们留好接口，详见第 4 节。

## 1. 项目背景与完整流程

Project 1 已经完成候选人档案生成：上传 CV 后得到六大模块结构化档案和证据。
Project 2 已经完成题库生成、委员会编辑和视频面试分析。
Project 3 已经完成双录屏 seminar 分析。

Project 4 在这三者之上增加招聘流程编排：

```text
候选人录入（本次演示用手动新建，复用已有 profile）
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
候选人完成 AI 预面试（B 负责）
        │
        ▼
生成 AI 面试评估报告（B 负责）
        │
        ▼
一面通过 → 选择时间并匹配可用面试官（B 负责）
        │
        ▼
完成真人面试预约（B 负责）
```

你负责从“候选人录入”到“AI 根据反馈重新生成题库”之间的所有后端逻辑。

## 2. 仓库与本地运行基线

### 2.1 本地代码位置

后面的所有命令都在克隆后的仓库根目录（包含 `app/` 和 `frontend/`）下执行。

如果本机没有代码，执行：

```powershell
git clone https://github.com/vr200707/AIE1903.git
cd AIE1903
```

### 2.2 后端环境

要求：

- Python 3.12+
- DeepSeek API Key
- Windows PowerShell

首次安装：

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m pip install -r requirements-dev.txt
Copy-Item .env.example .env
```

在 `.env` 中至少配置：

```dotenv
DEEPSEEK_API_KEY=your-deepseek-api-key
```

启动后端：

```powershell
uvicorn app.main:app --reload --port 8000
```

验证：

```powershell
curl http://localhost:8000/health/ready
```

运行全量测试：

```powershell
python -m unittest discover -v
```

OCR 相关测试缺少 Tesseract/Poppler 时会跳过，不影响 P4 开发。

### 2.3 前端基线

前端由 C 负责，但你联调时需要知道：

```powershell
cd frontend
npm ci
npm run dev
```

Next.js 默认把 `/api/*` 代理到 `http://localhost:8000`。

## 3. 现有代码复用点

开始写代码前，先读这几个文件：

| 文件 | 用途 |
| --- | --- |
| `app/api.py` | FastAPI 主入口、路由注册、`_resolve_interview_profile` |
| `app/interview_store.py` | SQLite 存储范式，你的 `workflow_store.py` 应仿照它 |
| `app/interview_service.py` | 题库生成、任务编排、`STORE` 单例 |
| `app/interview_questions.py` | 题库生成底层与 `render_question_document` |
| `app/interview_llm.py` | `chat_json`、`input_char_budget`、`trim_text` |
| `app/llm.py` | 共享 DeepSeek client 与 `call_chat` |
| `app/scorer.py` | 候选人六模块评分与 LLM JSON 解析范式 |
| `app/resilience.py` | `warning(...)`，用于统一 warning 结构 |

### 3.1 路由如何注册

现有 `app/api.py` 末尾是：

```python
app.include_router(create_interview_router(_resolve_interview_profile))
app.include_router(create_seminar_router(_resolve_interview_profile))
```

你会新增：

```python
from app.workflow_api import create_workflow_router

app.include_router(create_workflow_router(_resolve_interview_profile))
```

`_resolve_interview_profile(profile_id)` 会根据 `profile_id` 返回：

```python
{
    "schema_version": "...",
    "candidate": { ... }
}
```

你的题库生成和简历摘要都从这里取候选人档案。

### 3.2 SQLite 存储范式

`app/interview_store.py` 的 `InterviewStore` 已经证明当前项目的存储模式：

- 数据目录默认在 `.cache/interview`。
- 使用 `sqlite3`，`journal_mode=WAL`。
- 用 `RLock` 串行化写操作。
- 每个 JSON 字段用 `json.dumps(..., ensure_ascii=False)` 保存。
- 表结构变化时用 `PRAGMA table_info(...)` 做向后兼容迁移。

你的 `WorkflowStore` 遵循同一套范式即可，不要引入 SQLAlchemy 或生产数据库。

### 3.3 题库生成入口

现有函数：

```python
from app.interview_service import (
    STORE,
    generate_question_set,
    get_question_set,
)
```

`generate_question_set(...)` 会调用 DeepSeek 生成题目，并写入 `STORE`
（`.cache/interview/interview.sqlite3`），返回的字典含：

- `question_set_id`
- `questions`
- `document_markdown`
- `generation`
- `warnings`

你**不要复制**题目生成逻辑，复用这个函数即可。

### 3.4 LLM JSON 调用入口

优先使用：

```python
from app.interview_llm import chat_json, model_name, trim_text, input_char_budget
```

`chat_json(system_prompt, user_prompt, temperature=..., stage=...)` 会调用共享
DeepSeek client，并返回解析后的 `dict`。

统一使用英文 prompt，让结果更容易被现有 JSON parser 消费。

### 3.5 异步与轮询

现有 P1/P2 对耗时操作采用后台线程池 + 轮询。P4 第一版为了演示简单，你的 AI
摘要和题库生成可以**同步执行**；这些调用通常几秒完成，低于 Next.js 代理的
30 秒超时。如果实测太慢，再参照 `app/interview_service.py` 增加线程池和轮询，
不要在第一版过度设计。

## 4. 与后端 B、前端 C 的边界

### 4.1 模块归属

你新增并拥有：

```text
app/workflow_store.py
app/workflow_service.py
app/review_service.py
app/question_feedback.py
app/notifications.py
app/workflow_api.py
contracts/workflow.schema.json
tests/test_workflow_store.py
tests/test_workflow_api.py
docs/project4-workflow-api.md
```

B 新增并拥有：

```text
app/preinterview.py
app/scheduling.py
app/preinterview_api.py
app/scheduling_api.py
tests/test_preinterview.py
tests/test_scheduling.py
```

这些只是建议文件名。关键是：**B 不修改 `workflow_*` 文件，你也不修改 B 的
pre-interview/scheduling 文件**。两边通过 `workflow_service.py` 提供的函数协作。

### 4.2 你必须提供给 B 的服务层接口

在 `app/workflow_service.py` 中导出以下函数，B 会直接 import，而不是通过 HTTP：

```python
def get_case(case_id: str) -> dict | None: ...

def require_case_status(
    case_id: str,
    allowed: set[str] | list[str],
) -> dict: ...

def advance_case(
    case_id: str,
    target_status: str,
    *,
    actor: str,
    reason: str,
) -> dict: ...

def record_timeline_event(
    case_id: str,
    event_type: str,
    payload: dict | None = None,
    actor: str = "system",
) -> dict: ...

def get_current_question_set(case_id: str) -> dict | None: ...

def profile_snapshot_for_case(case_id: str) -> dict: ...
```

`require_case_status` 在状态不符合时抛 `WorkflowError`，错误码建议
`invalid_case_state`。B 会用它保证“只有预面试通过才能进入 scheduling”。

`advance_case` 必须校验目标状态是否在允许的转移集合中，不能允许任意跳转。

### 4.3 前后端 API 契约

你负责 `/api/recruitment/cases`、`/reviews`、`/questions` 相关路由。
B 负责 `/api/recruitment/cases/{case_id}/pre-interviews` 和
`/api/recruitment/cases/{case_id}/booking`。

C 在 Phase 0 之后就可以按第 7 节 API 契约搭建页面，不必等你的实现全部完成。

## 5. 流程状态机

### 5.1 状态列表

```text
created
resume_review
question_generation
question_review
pre_interview
scheduling
scheduled
on_hold
rejected
completed
```

其中 `on_hold`、`rejected`、`completed` 是终态或人工态。

### 5.2 允许的自动流转

```text
created              → resume_review        （案例创建后生成简历摘要）
resume_review        → question_generation  （所有 reviewer 提交且全部通过）
resume_review        → on_hold              （任一 reviewer on_hold）
resume_review        → rejected             （任一 reviewer reject）
question_generation  → question_review      （题库生成成功且至少 1 题）
question_review      → pre_interview        （题库发布或人工定稿，B/C 触发）
pre_interview        → scheduling           （B：预面试报告通过）
scheduling           → scheduled            （B：预约成功）
scheduling           → on_hold              （B：预约失败或时间不合适）
```

### 5.3 评审自动流转规则

案例配置：

- `required_reviewers`：默认 2。
- `reviewer_emails`：案例创建时传入的评审人邮箱列表。

当 `reviews` 表中该案例的评审数量达到 `required_reviewers`，并且所有评审的
`decision` 都属于通过类结果 `{pass, pass_with_concerns}` 时：

1. 自动把状态改为 `question_generation`。
2. 自动调用题库生成，生成默认 5 题。
3. 生成成功后把状态改为 `question_review`。

若任一评审是 `on_hold`，状态改为 `on_hold`；任一评审是 `reject`，状态改为
`rejected`。评审重复提交应返回 `409`，不能覆盖已有记录。

## 6. 数据模型

### 6.1 SQLite DDL

`WorkflowStore` 默认数据目录：

```text
.cache/workflow
```

数据库文件：

```text
.cache/workflow/workflow.sqlite3
```

初始化时执行：

```sql
CREATE TABLE IF NOT EXISTS cases (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    role_context TEXT,
    candidate_name TEXT,
    status TEXT NOT NULL DEFAULT 'created',
    required_reviewers INTEGER NOT NULL DEFAULT 2,
    reviewer_emails_json TEXT NOT NULL,
    review_summary_json TEXT,
    timeline_json TEXT NOT NULL,
    warnings_json TEXT NOT NULL,
    error_json TEXT,
    question_set_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    reviewer_email TEXT NOT NULL,
    decision TEXT NOT NULL,
    comments TEXT,
    review_token TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(case_id, reviewer_email)
);

CREATE TABLE IF NOT EXISTS question_feedback (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    question_set_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    action TEXT NOT NULL,
    comment TEXT,
    reviewer_email TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS question_versions (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    question_set_id TEXT NOT NULL,
    feedback_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(case_id, version)
);

CREATE INDEX IF NOT EXISTS idx_reviews_case
    ON reviews(case_id);

CREATE INDEX IF NOT EXISTS idx_question_feedback_case
    ON question_feedback(case_id);

CREATE INDEX IF NOT EXISTS idx_question_versions_case
    ON question_versions(case_id);
```

### 6.2 关键字段 JSON 示例

`review_summary_json`：

```json
{
  "candidate_name": "Zhang San",
  "summary": "Candidate has a strong publication record in computer vision...",
  "strengths": ["High-impact publications", "Independent funding"],
  "risks": ["Graduation year needs verification"],
  "recommended_focus_areas": ["Personal contribution", "Teaching readiness"],
  "generated_by": "deepseek-chat",
  "generated_at": "2026-12-03T10:00:00+00:00"
}
```

`timeline_json`：

```json
[
  {
    "at": "2026-12-03T10:00:00+00:00",
    "event": "case_created",
    "actor": "system",
    "from_status": null,
    "to_status": "resume_review",
    "payload": {}
  },
  {
    "at": "2026-12-03T10:01:00+00:00",
    "event": "review_submitted",
    "actor": "alice@example.com",
    "from_status": "resume_review",
    "to_status": "resume_review",
    "payload": {"decision": "pass"}
  }
]
```

### 6.3 `decision` 枚举

```text
pass
pass_with_concerns
on_hold
reject
```

只有 `pass` 和 `pass_with_concerns` 属于通过类结果。

### 6.4 `question_feedback.action` 枚举

```text
keep
edit
delete
```

## 7. API 契约

所有路由前缀为 `/api/recruitment`。

### 7.1 创建招聘案例

`POST /api/recruitment/cases`

请求：

```json
{
  "profile_id": "prf_01J0ZYXWVU",
  "role_context": "Assistant Professor in Computer Science",
  "required_reviewers": 2,
  "reviewer_emails": [
    "alice@example.com",
    "bob@example.com"
  ]
}
```

响应 `201 Created`：

```json
{
  "schema_version": "1.0.0",
  "case_id": "case_01J0ABCDEF",
  "profile_id": "prf_01J0ZYXWVU",
  "status": "resume_review",
  "candidate_name": "Zhang San",
  "review_summary": {
    "candidate_name": "Zhang San",
    "summary": "...",
    "strengths": ["..."],
    "risks": ["..."],
    "recommended_focus_areas": ["..."],
    "generated_by": "deepseek-chat",
    "generated_at": "..."
  },
  "reviewer_emails": ["alice@example.com", "bob@example.com"],
  "notifications": [
    {
      "reviewer_email": "alice@example.com",
      "outbox_id": "mail_01J0ABCDEF",
      "status": "queued"
    }
  ],
  "created_at": "..."
}
```

行为：

1. 用 `profile_resolver(profile_id)` 取档案；取不到返回 404。
2. 生成简历摘要；LLM 失败时使用档案 `overall_evaluation` 做 fallback，并追加 warning。
3. 创建案例，状态为 `resume_review`。
4. 为每个 reviewer 生成 `review_token`，写入邮件 outbox。

### 7.2 查询案例

`GET /api/recruitment/cases`

查询参数：

- `status`：可选，例如 `resume_review`。

响应 `200 OK`：

```json
{
  "cases": [
    {
      "case_id": "case_01J0ABCDEF",
      "profile_id": "prf_01J0ZYXWVU",
      "candidate_name": "Zhang San",
      "status": "resume_review",
      "review_progress": {
        "submitted": 1,
        "required": 2
      },
      "created_at": "...",
      "updated_at": "..."
    }
  ]
}
```

### 7.3 查询案例详情

`GET /api/recruitment/cases/{case_id}`

响应：

```json
{
  "schema_version": "1.0.0",
  "case_id": "case_01J0ABCDEF",
  "profile_id": "prf_01J0ZYXWVU",
  "candidate_name": "Zhang San",
  "role_context": "Assistant Professor in Computer Science",
  "status": "question_review",
  "required_reviewers": 2,
  "reviewer_emails": ["alice@example.com", "bob@example.com"],
  "review_summary": { "...": "..." },
  "reviews": [
    {
      "review_id": "rev_01J0ABCDEF",
      "reviewer_email": "alice@example.com",
      "decision": "pass",
      "comments": "...",
      "created_at": "..."
    }
  ],
  "question_set": { "...": "来自 app/interview_service.get_question_set" },
  "question_versions": [
    {
      "version": 1,
      "question_set_id": "qset_...",
      "feedback_json": [],
      "created_at": "..."
    }
  ],
  "timeline": [ "...", "..." ],
  "warnings": [],
  "error": null,
  "created_at": "...",
  "updated_at": "..."
}
```

### 7.4 提交简历评审

`POST /api/recruitment/cases/{case_id}/reviews`

请求：

```json
{
  "reviewer_email": "alice@example.com",
  "decision": "pass",
  "comments": "Strong research record; invite for the first-round interview."
}
```

响应 `201 Created`：

```json
{
  "review_id": "rev_01J0ABCDEF",
  "case_id": "case_01J0ABCDEF",
  "reviewer_email": "alice@example.com",
  "decision": "pass",
  "comments": "...",
  "created_at": "...",
  "case_status": "resume_review",
  "auto_advanced": false
}
```

当最后一位 reviewer 提交且满足通过条件时，`case_status` 变为
`question_generation` 或 `question_review`，`auto_advanced` 为 `true`。

错误：

- `404 case_not_found`
- `409 review_already_submitted`
- `409 invalid_case_state`：当前不在 `resume_review`
- `422 invalid_decision`
- `422 reviewer_not_assigned`：邮箱不在案例 reviewer 列表中

### 7.5 手动生成题库

`POST /api/recruitment/cases/{case_id}/questions/generate`

请求：

```json
{
  "question_count": 5
}
```

响应 `201 Created`，结构与现有 `POST /api/interview/question-sets` 一致，并增加
`version` 字段。

自动流程也会调用同一 service 函数，避免“自动生成”和“手动重试”走两套代码。

### 7.6 提交题目反馈

`POST /api/recruitment/cases/{case_id}/questions/{question_id}/feedback`

请求：

```json
{
  "action": "delete",
  "comment": "Question 4 is too generic for this candidate.",
  "reviewer_email": "bob@example.com"
}
```

响应 `201 Created`：

```json
{
  "feedback_id": "fb_01J0ABCDEF",
  "case_id": "case_01J0ABCDEF",
  "question_set_id": "qset_...",
  "question_id": "q_04",
  "action": "delete",
  "comment": "...",
  "reviewer_email": "bob@example.com",
  "created_at": "..."
}
```

反馈只是记录，不立即修改当前题库。重新生成时才消费这些反馈。

### 7.7 根据反馈重新生成题库

`POST /api/recruitment/cases/{case_id}/questions/regenerate`

请求体可为空对象：

```json
{}
```

响应 `201 Created`，返回新版本题库。实现要求见 8.5。

### 7.8 查询邮件 outbox

`GET /api/recruitment/outbox?case_id=...`

响应：

```json
{
  "items": [
    {
      "outbox_id": "mail_01J0ABCDEF",
      "case_id": "case_01J0ABCDEF",
      "kind": "review_request",
      "to": "alice@example.com",
      "subject": "...",
      "body_text": "...",
      "status": "queued",
      "created_at": "..."
    }
  ]
}
```

这个接口供前端 C 做“邮件已发送/预览”，也方便演示时证明通知链路已经触发。

## 8. 模块实现指南

### 8.1 `app/workflow_store.py`

仿照 `app/interview_store.py` 实现 `WorkflowStore`。

建议方法：

```python
class WorkflowStore:
    def __init__(self, root: Path): ...

    def create_case(
        self,
        *,
        profile_id: str,
        role_context: str | None,
        candidate_name: str | None,
        required_reviewers: int,
        reviewer_emails: list[str],
        review_summary: dict | None,
        status: str,
    ) -> dict: ...

    def get_case(self, case_id: str) -> dict | None: ...
    def list_cases(self, status: str | None = None) -> list[dict]: ...

    def update_case(
        self,
        case_id: str,
        *,
        status: str | None = None,
        question_set_id: str | None = None,
        review_summary: dict | None = None,
        warnings: list[dict] | None = None,
        error: dict | None = None,
    ) -> dict | None: ...

    def add_review(self, *, case_id, reviewer_email, decision, comments, review_token) -> dict: ...
    def list_reviews(self, case_id: str) -> list[dict]: ...

    def add_question_feedback(
        self,
        *,
        case_id,
        question_set_id,
        question_id,
        action,
        comment,
        reviewer_email,
    ) -> dict: ...

    def list_question_feedback(self, case_id: str) -> list[dict]: ...

    def add_question_version(
        self,
        *,
        case_id,
        version,
        question_set_id,
        feedback_json,
    ) -> dict: ...

    def latest_question_version(self, case_id: str) -> dict | None: ...
```

所有 `dict` JSON 字段统一 `json.dumps(..., ensure_ascii=False)`。

### 8.2 `app/notifications.py`

实现邮件 outbox：

```python
MAIL_OUTBOX_DIR = Path(
    os.getenv(
        "WORKFLOW_MAIL_OUTBOX_DIR",
        str(PROJECT_ROOT / ".cache" / "mail_outbox"),
    )
)


def queue_review_request(
    *,
    case_id: str,
    reviewer_email: str,
    review_token: str,
    candidate_name: str | None,
    frontend_base_url: str,
) -> dict:
    ...


def list_outbox(case_id: str | None = None) -> list[dict]:
    ...
```

每封邮件写一个 JSON 文件：

```text
.cache/mail_outbox/mail_<id>.json
```

内容：

```json
{
  "outbox_id": "mail_01J0ABCDEF",
  "case_id": "case_01J0ABCDEF",
  "kind": "review_request",
  "to": "alice@example.com",
  "subject": "Candidate resume review requested",
  "body_text": "...",
  "status": "queued",
  "error": null,
  "created_at": "..."
}
```

评审链接建议：

```text
{frontend_base_url}/recruitment/{case_id}/review?token={review_token}
```

可选 SMTP：

```dotenv
WORKFLOW_SMTP_HOST=smtp.example.com
WORKFLOW_SMTP_PORT=587
WORKFLOW_SMTP_USERNAME=...
WORKFLOW_SMTP_PASSWORD=...
WORKFLOW_SMTP_FROM=recruiting@example.com
WORKFLOW_SMTP_TLS=true
```

未配置 SMTP 时，状态保持 `queued`，这是本阶段演示的默认行为。配置了 SMTP 且
发送成功时更新状态为 `sent`，失败为 `failed` 并写 `error`。不要把密码写进日志。

### 8.3 `app/review_service.py`

实现 AI 简历摘要和评审汇总。

#### 8.3.1 `summarize_profile(profile: dict) -> dict`

用 `app.interview_llm.chat_json` 生成摘要：

```python
SYSTEM_PROMPT = """\
You are a hiring committee assistant. The input is a structured candidate profile.
Produce a concise resume review summary in JSON.

Return one JSON object with this exact shape:
{
  "summary": "one paragraph",
  "strengths": ["..."],
  "risks": ["..."],
  "recommended_focus_areas": ["..."]
}

Do not invent facts. Base every statement on the supplied profile.
Do not use markdown fences.
"""
```

调用前先压缩 profile，去掉 `evidence` 数组以控制 token。可以参考
`app/scorer.py` 中 `_strip_evidence` 的做法，但你自己实现一份独立函数，避免依赖
私有函数。

LLM 失败时使用 fallback：

```python
{
  "summary": profile["candidate"]["overall_evaluation"].get("summary"),
  "strengths": profile["candidate"]["overall_evaluation"].get("strengths", []),
  "risks": profile["candidate"]["overall_evaluation"].get("risks", []),
  "recommended_focus_areas": [],
  "generated_by": "fallback",
  "generated_at": ...
}
```

fallback 必须追加 warning：

```json
{
  "code": "resume_summary_fallback",
  "stage": "resume_review",
  "message": "DeepSeek summary failed; using profile overall_evaluation.",
  "retryable": true,
  "source": null
}
```

#### 8.3.2 `submit_review(...)`

伪代码：

```python
def submit_review(
    case_id: str,
    reviewer_email: str,
    decision: str,
    comments: str | None,
) -> dict:
    case = workflow_service.require_case_status(case_id, {"resume_review"})
    validate_decision(decision)
    validate_reviewer_email(case, reviewer_email)
    review = store.add_review(...)
    workflow_service.record_timeline_event(
        case_id,
        "review_submitted",
        {"decision": decision, "reviewer_email": reviewer_email},
        actor=reviewer_email,
    )
    auto_advanced = workflow_service.maybe_advance_after_reviews(case_id)
    return {...review, "auto_advanced": auto_advanced}
```

### 8.4 `app/workflow_service.py`

这是你最重要的文件。集中实现状态机、案例创建、自动流转和给 B 的接口。

建议函数：

```python
def create_case(
    *,
    profile: dict,
    role_context: str | None,
    required_reviewers: int,
    reviewer_emails: list[str],
) -> dict: ...

def generate_case_questions(case_id: str, question_count: int = 5) -> dict: ...

def maybe_advance_after_reviews(case_id: str) -> bool: ...

def require_case_status(case_id, allowed) -> dict: ...
def advance_case(case_id, target_status, *, actor, reason) -> dict: ...
def record_timeline_event(case_id, event_type, payload=None, actor="system") -> dict: ...
def get_current_question_set(case_id) -> dict | None: ...
def profile_snapshot_for_case(case_id) -> dict: ...
```

#### 8.4.1 自动流转实现

```python
def maybe_advance_after_reviews(case_id: str) -> bool:
    case = store.get_case(case_id)
    if case["status"] != "resume_review":
        return False

    reviews = store.list_reviews(case_id)
    if len(reviews) < case["required_reviewers"]:
        return False

    decisions = {review["decision"] for review in reviews}
    if decisions <= {"pass", "pass_with_concerns"}:
        advance_case(case_id, "question_generation", actor="system", reason="reviews_approved")
        try:
            question_set = generate_case_questions(case_id, question_count=5)
            store.update_case(
                case_id,
                question_set_id=question_set["question_set_id"],
            )
            store.add_question_version(
                case_id=case_id,
                version=1,
                question_set_id=question_set["question_set_id"],
                feedback_json=[],
            )
            advance_case(case_id, "question_review", actor="system", reason="questions_generated")
        except Exception as exc:
            store.update_case(case_id, error={"code": "question_generation_failed", "detail": str(exc)})
            advance_case(case_id, "on_hold", actor="system", reason="question_generation_failed")
        return True

    if "reject" in decisions:
        advance_case(case_id, "rejected", actor="system", reason="review_rejected")
    else:
        advance_case(case_id, "on_hold", actor="system", reason="review_on_hold")
    return True
```

#### 8.4.2 状态转移校验

```python
ALLOWED_TRANSITIONS = {
    "created": {"resume_review"},
    "resume_review": {"question_generation", "on_hold", "rejected"},
    "question_generation": {"question_review", "on_hold"},
    "question_review": {"pre_interview", "on_hold"},
    "pre_interview": {"scheduling", "on_hold", "rejected"},
    "scheduling": {"scheduled", "on_hold"},
}


def advance_case(case_id, target_status, *, actor, reason):
    case = store.get_case(case_id)
    if case is None:
        raise WorkflowError("case_not_found", "Case not found.")
    if target_status not in ALLOWED_TRANSITIONS.get(case["status"], set()):
        raise WorkflowError(
            "invalid_transition",
            f"Cannot move case from {case['status']} to {target_status}.",
        )
    updated = store.update_case(case_id, status=target_status)
    record_timeline_event(
        case_id,
        "status_changed",
        {"from": case["status"], "to": target_status, "reason": reason},
        actor=actor,
    )
    return updated
```

终态 `on_hold`、`rejected`、`completed` 默认不可再流转，除非未来增加人工重启
接口。

### 8.5 `app/question_feedback.py`

实现反馈记录和反馈驱动的重新生成。

#### 8.5.1 记录反馈

```python
def submit_question_feedback(
    case_id: str,
    question_id: str,
    *,
    action: str,
    comment: str | None,
    reviewer_email: str,
) -> dict:
    ...
```

只允许 `action in {"keep", "edit", "delete"}`。`question_id` 必须存在于当前题库，
否则返回 404。

#### 8.5.2 重新生成

入口：

```python
def regenerate_case_questions(case_id: str) -> dict:
    case = workflow_service.require_case_status(case_id, {"question_review"})
    current = workflow_service.get_current_question_set(case_id)
    feedback_items = store.list_question_feedback(case_id)
    revised_questions = _regenerate_questions(current["questions"], feedback_items)
    document = render_question_document(
        profile_id=case["profile_id"],
        candidate_name=case.get("candidate_name"),
        role_context=case.get("role_context"),
        questions=revised_questions,
        generation={"model": model_name(), "feedback_count": len(feedback_items)},
    )
    created = STORE.create_question_set(
        profile_id=case["profile_id"],
        profile_snapshot=workflow_service.profile_snapshot_for_case(case_id),
        language="en",
        role_context=case.get("role_context"),
        candidate_name=case.get("candidate_name"),
        questions=revised_questions,
        document_markdown=document,
        generation={"model": model_name(), "feedback_count": len(feedback_items)},
        warnings=[],
    )
    version = _next_version(case_id)
    store.add_question_version(
        case_id=case_id,
        version=version,
        question_set_id=created["question_set_id"],
        feedback_json=feedback_items,
    )
    store.update_case(case_id, question_set_id=created["question_set_id"])
    return created
```

#### 8.5.3 LLM 重生成 prompt

只允许模型修改或删除已有题，不新增题。新题的证据锚定无法自动保证，因此第一版
明确禁止模型造新 `question_id`。

系统 prompt：

```text
You are a hiring committee question editor.
You receive the current interview questions and reviewer feedback.
Return the revised question list as one JSON object:

{"questions": [
  {
    "question_id": "q_01",
    "text": "...",
    "competency": "research_impact",
    "objective": "...",
    "why_it_matters": "...",
    "answer_seconds": 90
  }
]}

Rules:
1. Only use question_id values that exist in the current list.
2. Feedback with action "delete" means omit that question.
3. Feedback with action "edit" means revise that question.
4. Feedback with action "keep" means keep that question as-is or with minor polish.
5. Do not invent new question_id values.
6. Keep at least one question.
7. Do not add facts, achievements, numbers, or evidence beyond the current questions.
```

后处理：

1. 校验返回的 `question_id` 全部来自当前题库，且不重复。
2. 对每个保留的题，保留其原始 `source_claims`，避免模型重新编造证据引用。
3. 重新编号 `order` 为 1..n。
4. 把 `approved` 设为 `false`，表示这是待审校的新版本。
5. `answer_seconds` 夹在 45–180，`competency` 必须是现有七枚举之一。
6. 如果模型返回为空或非法，返回旧题库并追加 `question_regeneration_fallback` warning，
   不创建新版本。

### 8.6 `app/workflow_api.py`

仿照 `app/interview_api.py` 写路由：

```python
from fastapi import APIRouter


ProfileResolver = Callable[[str], dict[str, Any]]


def create_workflow_router(profile_resolver: ProfileResolver) -> APIRouter:
    router = APIRouter(prefix="/api/recruitment")

    @router.post("/cases")
    def create_case(body: dict[str, Any]) -> JSONResponse:
        ...

    @router.get("/cases")
    def list_cases(status: str | None = None) -> dict[str, Any]:
        ...

    @router.get("/cases/{case_id}")
    def read_case(case_id: str) -> dict[str, Any]:
        ...

    @router.post("/cases/{case_id}/reviews")
    def submit_review(case_id: str, body: dict[str, Any]) -> JSONResponse:
        ...

    @router.post("/cases/{case_id}/questions/generate")
    def generate_questions(case_id: str, body: dict[str, Any]) -> JSONResponse:
        ...

    @router.post("/cases/{case_id}/questions/{question_id}/feedback")
    def submit_feedback(case_id: str, question_id: str, body: dict[str, Any]) -> JSONResponse:
        ...

    @router.post("/cases/{case_id}/questions/regenerate")
    def regenerate_questions(case_id: str, body: dict[str, Any]) -> JSONResponse:
        ...

    @router.get("/outbox")
    def read_outbox(case_id: str | None = None) -> dict[str, Any]:
        ...

    return router
```

错误响应沿用现有约定：

```python
def _http_error(status: int, code: str, detail: str) -> HTTPException:
    return HTTPException(
        status_code=status,
        detail={"code": code, "detail": detail},
    )
```

### 8.7 在 `app/api.py` 注册路由

在 `app/api.py` 顶部加：

```python
from app.workflow_api import create_workflow_router
```

在文件末尾加：

```python
app.include_router(create_workflow_router(_resolve_interview_profile))
```

建议放在 seminar router 之后。

### 8.8 环境变量

在 `.env.example` 中新增：

```dotenv
# Project 4 recruitment workflow
# WORKFLOW_DATA_DIR=.cache/workflow
# WORKFLOW_MAIL_OUTBOX_DIR=.cache/mail_outbox
# WORKFLOW_DEFAULT_REVIEWERS=alice@example.com,bob@example.com
# WORKFLOW_FRONTEND_BASE_URL=http://localhost:3000
# WORKFLOW_SMTP_HOST=
# WORKFLOW_SMTP_PORT=587
# WORKFLOW_SMTP_USERNAME=
# WORKFLOW_SMTP_PASSWORD=
# WORKFLOW_SMTP_FROM=
# WORKFLOW_SMTP_TLS=true
```

`WORKFLOW_DEFAULT_REVIEWERS` 是演示 fallback：创建案例未传
`reviewer_emails` 时使用它。

## 9. 测试与本地验证

### 9.1 单元测试

`tests/test_workflow_store.py` 至少覆盖：

- 案例创建、查询、状态更新。
- 同一 reviewer 重复提交评审返回冲突。
- 时间线追加。
- 题目反馈追加。
- 题目版本唯一性。

`tests/test_workflow_api.py` 至少覆盖：

- 创建案例时 `profile_id` 不存在返回 404。
- 两位 reviewer 提交 `pass` 后自动进入 `question_review`。
- 一位 `pass`、一位 `on_hold` 后进入 `on_hold`。
- 非分配 reviewer 提交返回 422。
- 提交不存在的题目反馈返回 404。
- 重新生成题库时非法模型输出回退旧题库。

测试中 mock LLM：

```python
from unittest.mock import patch


with patch("app.review_service.chat_json", return_value={...}):
    ...

with patch("app.interview_service.generate_question_set", return_value={...}):
    ...
```

这样测试不调用真实 DeepSeek。

### 9.2 手工端到端验证

1. 启动后端。
2. 用现有 P1 页面或 `scripts/fixtures/generate_cv_fixtures.py` 生成一个候选档案。
3. 调用：

```powershell
curl.exe -X POST http://localhost:8000/api/recruitment/cases `
  -H "Content-Type: application/json" `
  -d '{\"profile_id\":\"<profile_id>\",\"role_context\":\"Assistant Professor\",\"reviewer_emails\":[\"alice@example.com\",\"bob@example.com\"]}'
```

4. 查看 `.cache/mail_outbox/`，确认两封评审邮件已落盘。
5. 分别提交两条 `pass` 评审，确认案例自动进入 `question_review` 并生成 5 题。
6. 对第 4 题提交 `delete` 反馈，再调用 regenerate，确认新题库只有 4 题且
   `question_versions` 出现 v2。

### 9.3 回归命令

```powershell
python -m unittest tests.test_workflow_store -v
python -m unittest tests.test_workflow_api -v
python -m unittest discover -v
```

## 10. 完成标准

以下全部满足才算你的部分完成：

- [ ] `contracts/workflow.schema.json` 已添加，包含 case/review/question_feedback/
      question_version 的 JSON Schema。
- [ ] `app/workflow_store.py` 可独立通过测试。
- [ ] `POST /api/recruitment/cases` 能用真实 DeepSeek 生成简历摘要。
- [ ] DeepSeek 不可用时简历摘要能 fallback，不阻断案例创建。
- [ ] 邮件 outbox 在未配置 SMTP 时稳定落盘。
- [ ] 两位 reviewer 全部 `pass` 后自动生成 5 题并进入 `question_review`。
- [ ] 评审出现 `on_hold` 或 `reject` 时自动进入对应状态。
- [ ] 题目反馈能记录，regenerate 能生成新版本并保留证据锚定。
- [ ] 所有 API 错误使用 `detail.code` + `detail.detail` 结构。
- [ ] `app/workflow_service.py` 暴露给 B 的 `require_case_status` 和
      `advance_case` 可用且不允许非法跳转。
- [ ] 后端测试通过；全量 `unittest discover` 不因 P4 代码引入回归。
- [ ] `.env.example` 和 P4 API 文档已更新。

## 11. 提交与协作

1. 从最新 `main` 创建分支，建议：

```powershell
git checkout main
git pull
git checkout -b project4-backend-a-workflow
```

2. 小步提交：

```text
feat(workflow): add recruitment case and review store
feat(workflow): add resume summary and reviewer notifications
feat(workflow): auto-advance reviews into question generation
feat(workflow): add question feedback and regeneration
docs(workflow): document Project 4 recruitment API
```

3. 不提交 `.env`、`.cache/`、`__pycache__/`、真实候选人材料。
4. 提 PR 前运行 `python -m unittest discover -v`。
5. 与 B 合并前，双方各自用同一个候选档案跑通自己模块，再一起做端到端联调。
