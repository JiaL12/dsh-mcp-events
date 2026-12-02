# dsh-mcp-events

[第一次使用：配置连接、收到事件、授权任务，以及四种场景的完整步骤](docs/GUIDE.zh-CN.md)

V1.0 发布候选版，适配 Desktop 0.2.2-rc.5。在「插件 → dsh-mcp-events → 包含的组件 → dsh-mcp-events」打开控制页。先保存连接地址和凭证名称，再发现事件，选择事件、会话、工作区及沙箱。默认仅记录事件。需要自动执行时，选择唤醒 Agent 并填写固定任务；可选择在会话缺失时创建。暂停保留游标和待办。事件历史逐条显示投递、任务和文件验证结果。配置验证时，填写工作区内的文件名和报告必须包含的文字。

从 0.5.0-dev.2 升至 V0.6 会更新查询索引，队列数据库继续使用 schema 4。需要回退时，请在停用插件后先备份数据库。旧版在途任务按实际发出的指令验收。观察超时后，仍在运行的宿主会话继续占用并发名额。同一工作区内写同一验证文件的任务会依次执行。

[Poll、Push 和按需启用的 Webhook](docs/TRANSPORTS.md)

[最终能力差距矩阵](docs/RC-COMPATIBILITY.md) · [宿主接口 RFC 草案](docs/HOST-RFC.md)

## 第一次配置

1. 在组件设置里添加连接。可以输入 MCP 地址，也可以从宿主复制符合条件的 Streamable HTTP 配置。保存后测试连接；使用 DSH 命名凭证时只需引用凭证名。使用独立本地服务时，选择 **stdio**，填写可执行文件和工作目录的绝对路径，核对参数数组、凭证范围后勾选授权。保存后可测试连接，再为多个订阅选择同一连接。[本地进程配置与限制](docs/STDIO.md)
2. 在来源行点击「用此连接新建订阅」，选择服务端声明的事件。第一条订阅可以仅记录，无需选择会话。选择字段、填写样本，在保存前运行离线检查。模拟结果说明这份样本会如何处理，真实投递还需通过上游鉴权、队列容量和宿主权限检查。
3. 收到事件后展开回执。有过交接尝试的事件可定位到对应的原生会话；原生日志匹配时显示回合号、消息时间和会话事件序号，可复制完整消息 ID。诊断区可先预览再下载脱敏 JSON。

需要处置积压时，先暂停订阅，核对未投递事件的数量，再确认操作。[人工处置说明](docs/OPERATIONS.md) · [生态兼容性](docs/ECOSYSTEM.md)

## 从 Issue 到诊断报告

维护者可以约定：测试仓库收到新 Issue 时，唤醒一个专用 DSH 会话，读取该 Issue，然后在本地写一份诊断报告。例如，报告可以把“空标题会报错”拆成用户观察到的行为、可能的原因和需要补的回归测试。

V0.3 验收使用 GitHub 对真实测试 Issue 的重新投递。DeepSeek Flash 的三次模型请求均成功，Agent 调用了限定仓库的 Issue 读取工具和报告写入工具，生成含正文标记的诊断报告。原生回合已完成，独立文件哈希与插件验证记录一致。另一次 Desktop 验收使用同一事件按需创建会话，并在冷启动后禁用创建、恢复原会话。[验收步骤](docs/LIVE.md)

**链路**　GitHub → Hookdeck → 带鉴权的 Bridge Poll → SQLite 事件与游标 → 会话和沙箱检查 → Agent 回合 → 可选结果验证。宿主需运行。对投递后果不明的任务，保留记录供人工核对。[恢复机制](docs/ARCHITECTURE.md)

## 安装

如果 Desktop 的 CLI 已加入 PATH，下载候选安装包后，先按下文初始化并退出 Desktop，然后在下载目录执行以下两条命令。

```powershell
dsh plugin --profile desktop add .\dsh-mcp-events-1.0.0-rc.5.tgz --ignore-scripts
dsh plugin --profile desktop list dsh-mcp-events --depth 0
```

从源码根目录打开 PowerShell。安装器会打包、调用 Desktop 自带的 CLI，然后检查已安装的插件包。默认寻找正在运行的 Desktop 或默认安装目录。若 DSH 装在其他盘，把环境变量 `DSH_DESKTOP_DIR` 指向含 `DeepSeek Harness.exe` 的目录。

```powershell
.\scripts\install.ps1
# 已有压缩包时
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-1.0.0-rc.5.tgz
```

首次使用请先打开一次 Desktop，使其初始化 profile。欢迎界面中可以选择「添加 API Key → 稍后配置」进入主窗口。仅记录事件和 Dry Run 可以在配置模型前使用。等任务结束后完全退出再安装。默认安装到 desktop profile，初始订阅为空。要在隔离目录试装，在新的 PowerShell 中把 `DSH_HOME` 指到新目录后执行。SDK 用户可加 `-Profile sdk`。全新的独立目录优先用自动初始化的 SDK profile。

## 可选：使用 YAML 配置 GitHub 示例

如果已在界面保存订阅，可以跳过此节。同一个订阅 ID 只配置一次。

1. 打开诊断专用 Session，在宿主的会话信息或 Session Log 头部取得真实 ID，记下工作区和沙盒模式。
2. 将[配置示例](docs/example.patch.yml)追加到所选 profile 的 `cordis.patch.yml`。默认位置为 `~/.dsh/profiles/desktop/`。空列表 `[]` 可以替换成示例列表；已有条目请保留。替换两处仓库名、Session ID、工作区和 Bridge 的 `/mcp` 地址。SQLite 文件放在工作区以外的私有本地目录。
3. 在 DSH 凭证库或启动宿主的环境中设置 `BRIDGE_MCP_SECRET`。要读取 Issue 正文，需为专用 Session 配置限定仓库和 Issue 编号的只读工具，并限定报告写入位置。查看[权限说明](SECURITY.md)和[真实链路验收步骤](docs/LIVE.md)。
4. 用内置 CLI 执行 `plugin --profile desktop list dsh-mcp-events --depth 0` 核对版本。重新打开 Desktop，在插件页查看运行状态，等首次 Poll 游标建立再创建测试 Issue。检查报告中的编号和正文特有事实。

可信宿主代码可通过 `ctx.get('dshMcpEvents').status()` 查看队列，用 `cancel(id)` 暂停并保留待处理事件，或用 `resume(id)` 恢复。等排队和在途任务结束后暂停订阅，再编辑授权策略。切换事件来源或目标会话需要使用新 ID。卸载时暂停订阅并完成在途任务，再执行 `dsh plugin --profile desktop remove dsh-mcp-events`。SQLite 历史保留在指定目录。Node 24 下运行 `npm test` 可验证可靠性。[恢复机制](docs/ARCHITECTURE.md) · [本地 Demo](docs/DEMO.md)

V0.4 引入 Schema 驱动的轮询订阅、字段映射、条件过滤和事件预览。[配置说明](docs/GENERIC.md) · [三个场景示例](demo/scenarios.json)

默认每条不同事件独立唤醒。需要合并时，在新订阅的「高级调度」里选择映射后的业务字段，显式开启合并并设置去抖窗口。优先级和过期时间可单独设置。事件历史可查看成员所属批次；同一批次共享一份任务回执。[调度语义和数据库升级说明](docs/SCHEDULING.md)

[V0.6 可靠性实测、清理配置与复现方法](docs/V0.6-RELIABILITY.md)

## 升级、回退和卸载

在可信源码目录运行安装器，保留上一版安装包及其校验值。在 Desktop 暂停订阅，等在途任务结束后退出宿主，再备份该 profile 的 `cordis.patch.yml`、私有队列数据库及同目录的 SQLite 辅助文件。已有订阅保留原 ID、游标和唤醒记录。RC2 首次修改已有投递目标时会将队列标为 schema 5；回退 RC1 请恢复修改前的配套备份。

```powershell
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-1.0.0-rc.5.tgz
.\scripts\install.ps1 -Action Verify
# 选用上一版可信安装包回退
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-0.9.0-dev.1.tgz
.\scripts\install.ps1 -Action Uninstall
```

卸载会核对包和 bundle 注册均已移除，并保留 profile 覆盖配置及私有回执。使用示例中的按 ID 覆盖配置时，卸载后该配置留存，宿主不再加载插件；重新安装会再次应用它。如果自行添加过独立的插件加载条目，请同时停用那一条。恢复旧数据库也会回退游标和去重记录。如果备份后有新投递，应保留最新队列，逐项核对上游记录再恢复订阅。回退到没有鉴权复核机制的旧版时，请保持相关订阅暂停。
