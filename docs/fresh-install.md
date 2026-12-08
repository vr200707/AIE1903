# 从空目录运行三端网站

仓库根目录就是应用目录。只需要源码、自己的服务凭据和下列依赖；**不要复制别人的 `.env`、SQLite、上传文件或浏览器会话**。首次启动会建表，不运行任何演示账号种子脚本。请在可信环境中使用合成材料。

## 安装

使用 Python 3.12、Node.js 22 和 npm。图片简历需要 Tesseract 的 `eng`、`chi_sim` 语言包；扫描 PDF 另外需要 Poppler 的 `pdfinfo` 和 `pdftoppm`。请先将可执行文件放入 PATH，用 `tesseract --list-langs`、`pdfinfo -v` 和 `pdftoppm -v` 检查。Windows 也可在 `.env` 中用 `TESSERACT_CMD` 指定 `tesseract.exe` 的实际路径。首次语音转写需要联网下载 Whisper 模型。

```powershell
git clone https://github.com/vr200707/AIE1903.git
cd AIE1903
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
```

在 `.env` 填写本人的 `DEEPSEEK_API_KEY`。如需与预览相同的 Seminar 视觉配置，填 `SEMINAR_VISION_MODEL=doubao-seed-2-1-lite-260915`、`SEMINAR_VISION_BASE_URL=https://ark.cn-beijing.volces.com/api/v3` 和本人已开通该模型的 `SEMINAR_VISION_API_KEY`。也可换成自己可用的兼容图像模型。缺少有效凭据时，网站能打开，但相应的真实分析不会成功；健康检查不验证模型额度。

## 启动

Windows，在仓库根目录打开两个 PowerShell 终端。第一个运行：

```powershell
.\scripts\run-preview-api.ps1
```

第二个运行：

```powershell
cd frontend
$env:NEXT_PUBLIC_API_BASE = 'http://127.0.0.1:8003'
npm ci
npm run build
npm run start -- -H 127.0.0.1 -p 3003
```

macOS/Linux 同样使用两个终端。在根目录执行 `python3.12 -m venv .venv`、`.venv/bin/python -m pip install -r requirements.txt`、`cp .env.example .env` 并配置后，运行：

```bash
PORTAL_FRONTEND_BASE_URL=http://127.0.0.1:3003 WORKFLOW_FRONTEND_BASE_URL=http://127.0.0.1:3003 WORKFLOW_REPORT_MODE=offline \
  .venv/bin/python -m uvicorn app.api:app --env-file .env --host 127.0.0.1 --port 8003
```

另一个终端进入 `frontend`，执行 `npm ci`、`NEXT_PUBLIC_API_BASE=http://127.0.0.1:8003 npm run build` 和 `npm run start -- -H 127.0.0.1 -p 3003`。

打开 `http://127.0.0.1:3003/sign-in`。两端按 Ctrl+C 停止；重启不必重新安装、构建或注册。后端只运行一个进程。Windows 脚本将业务数据放在 `.cache/three-role-preview/`，上述 Unix 命令使用 `.cache/` 下的默认目录。不要将这些目录纳入 Git。更改 API 地址后需重新构建前端。

## 三账号验收

1. 用不同浏览器配置文件分别注册 Candidate、Reviewer 和 Seminar Manager。C 注册时上传合成简历，R 可以不填公司代码，M 不需要公司。三端在各自的简历列表或目录看到同一份 Profile；C 发布 Explain 后在 R、M 查看。
2. R 上传个人简介并邀请 C 联系。C 接受后按笔试、面试邀请、确认走通；检查 Messages 未读和铃铛跳转。面试确认后 R 可创建线下 Seminar，在自己的记录里上传录像、分析、发布；C 在 Seminar Records 查看。
3. M 选 C 和 R 启动协调。C/R 从 Seminar Invitations 分别回复；M 确认共同时间，进入 Results 对该场次上传、分析和发布。C/R 看到发布结果，没有代交按钮。流程与权限详见 [Manager Seminar Coordination](manager-seminars.md)。
4. 要实发邮件，M 在 **Email settings** 配置自己的 SMTP、授权码及允许的发件地址，发一封测试信并检查 Outbox 与收件箱。跨设备部署时，前端必须能从收件人设备访问；给 Windows 启动脚本传 `-FrontendOrigin https://实际前端域名`，Unix 则修改上述两个前端 URL 环境变量。回环地址只适合同机演示。
