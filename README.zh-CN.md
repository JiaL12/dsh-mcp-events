# dsh-mcp-events

一个按本机授权规则，用外部事件唤醒指定 DeepSeek Harness Session 的 Cordis 插件。事件游标、待处理队列和去重记录保存在 SQLite。**v0.2.1 Developer Preview**，目前验证的宿主为 Windows Desktop DSH **0.2.2-rc.5**、Node 24，传输为 MCP **2026-07-28** 的 Events Beta 扩展及 Streamable HTTP Poll。[English](README.md)

## 从 Issue 到诊断报告

维护者可以约定：测试仓库收到新 Issue 时，唤醒一个专用 DSH 会话，读取该 Issue，然后在本地写一份诊断报告。例如，报告可以把“空标题会报错”拆成用户观察到的行为、可能的原因和需要补的回归测试。

我们在发布候选上创建了一条真实 GitHub Issue。首投到达 DSH，但隔离宿主缺少模型凭证；补齐后，从 GitHub 重投同一条事件。最终验收中，DeepSeek Flash 调用了限定范围的 Issue 读取工具和报告写入工具，3 次模型请求成功，报告包含仅出现在正文中的测试标记。从收到事件到报告验收约 12.5 秒。这是一次运行记录。读取和写报告的工具由验收宿主提供。 [真实链路复验](docs/LIVE.md) · [本地 Demo](docs/DEMO.md)

**链路**　GitHub → Hookdeck 验签 → Bridge 提供 Poll → 插件持久化事件与游标 → 检查 Session 和沙盒 → 唤醒 Agent。插件支持 Poll；宿主需运行并加载目标 Session。崩溃恢复可能重复执行，自动化任务应可安全重试。详见[架构与恢复](docs/ARCHITECTURE.md)。

## 安装

从源码根目录打开 PowerShell。安装器会打包、调用 Desktop 自带的 CLI，然后检查已安装的插件包。默认寻找正在运行的 Desktop 或默认安装目录。若 DSH 装在其他盘，把环境变量 `DSH_DESKTOP_DIR` 指向含 `DeepSeek Harness.exe` 的目录。

```powershell
.\scripts\install.ps1
# 已有压缩包时
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-0.2.1.tgz
```

首次使用请先打开一次 Desktop，使其初始化 profile，等任务结束后完全退出再安装。默认安装到 desktop profile，初始订阅为空。要在隔离目录试装，在新的 PowerShell 中把 `DSH_HOME` 指到新目录后执行。SDK 用户可加 `-Profile sdk`。全新的独立目录优先用自动初始化的 SDK profile。

## 配置第一条订阅

1. 打开诊断专用 Session，在宿主的会话信息或 Session Log 头部取得真实 ID，记下工作区和沙盒模式。
2. 将[配置示例](docs/example.patch.yml)追加到所选 profile 的 `cordis.patch.yml`。默认位置为 `~/.dsh/profiles/desktop/`。空列表 `[]` 可以替换成示例列表；已有条目请保留。替换两处仓库名、Session ID、工作区和 Bridge 的 `/mcp` 地址。SQLite 文件放在工作区以外的私有本地目录。
3. 在 DSH 凭证库或启动宿主的环境中设置 `BRIDGE_MCP_SECRET`。要读取 Issue 正文，需为专用 Session 配置限定仓库和 Issue 编号的只读工具，并限定报告写入位置。查看[权限说明](SECURITY.md)和[真实链路验收步骤](docs/LIVE.md)。
4. 用内置 CLI 执行 `plugin --profile desktop list dsh-mcp-events --depth 0` 核对版本。重新打开 Desktop，在插件页查看运行状态，等首次 Poll 游标建立再创建测试 Issue。检查报告中的编号和正文特有事实。

可信宿主代码可通过 `ctx.get('dshMcpEvents').status()` 查看队列，用 `cancel(id)` 暂停并保留待处理事件，或用 `resume(id)` 恢复。授权条件变更需要新的规则 ID。卸载时先移除该规则，再执行 `dsh plugin --profile desktop remove dsh-mcp-events`。SQLite 历史保留在指定目录。Node 24 下运行 `npm test` 可验证可靠性。[恢复机制](docs/ARCHITECTURE.md) · [本地 Demo](docs/DEMO.md)
