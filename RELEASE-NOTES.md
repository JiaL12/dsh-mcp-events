# DSH 事件订阅 1.0.0

在 DeepSeek Harness 中接收外部事件。你可以先记录事件，或明确授权某条订阅，让符合条件的事件唤醒指定会话。

## 本版包含

- 从 MCP Events 服务发现事件和参数，配置字段筛选、过滤条件和任务。支持 HTTP Poll、Push 和显式配置的 Webhook，stdio 支持 Poll 和 Push。
- 在普通聊天中查连接、查事件、查看订阅和准备草案。草案在原生插件页确认；只有用户授权后才会自动唤醒 Agent。
- 在订阅历史中分别查看送达、任务执行和可选文件验证。订阅、游标和去重状态可在重启后恢复。
- 修复日常 Desktop 自动插入技能目录导致正常聊天被拒的问题。只在聊天里回复的任务可以留空文件检查；无效的部分设置会指出具体字段。原生只读管理查询和无关自动化仍由宿主检查权限。

## 安装与已知限制

兼容 **DeepSeek Harness Desktop 0.2.2-rc.5**。从 [GitHub Release](https://github.com/JiaL12/dsh-mcp-events/releases/tag/v1.0.0) 下载 `dsh-mcp-events-1.0.0.tgz`，用同页的 `SHA256SUMS` 核对，再按[安装说明](docs/INSTALL.zh-CN.md)操作。升级前结束在途任务并退出 Desktop，保留配置和 SQLite 的配套备份。

- MCP Events 扩展仍使用 Beta 协议。上游不支持回放时，断线期间未送到本机的事件可能无法恢复。已交接但结果不明的任务留待人工核对。
- 对话草案仅在当前插件实例保留 15 分钟；插件重载会清除草案。宿主使用自己的 MCP 连接和 OAuth；本插件目前使用独立连接和指定凭证引用。
- Webhook 需要用户明确配置可达回调和验签凭证。跳转到原生会话后，可按消息 ID、时间和回执定位回合。
- 宿主给部分子 Agent 的输入标记为普通用户消息。父会话曾有本插件投递，或无法验证委派链时，敏感管理写操作会受限。工作区与工具权限由宿主继续检查。

[中文使用指南](docs/GUIDE.zh-CN.md) · [安全说明](SECURITY.md)

## English

Event subscriptions for DeepSeek Harness 1.0.0 supports catalog discovery, payload filters and field projection, durable delivery, and task history. Transport support covers HTTP Poll, Push and opt-in Webhook, plus stdio Poll and Push. In chat, ask the Agent to inspect connections or prepare a draft, then review and authorize it in Desktop.

The release includes fixes for regular Desktop chat turns with a host-injected skill catalog, sensible handling of empty optional draft settings, and narrower tool guards so unrelated automation can follow host policy.

The supported host is **DeepSeek Harness Desktop 0.2.2-rc.5**. Download the archive and `SHA256SUMS` from the [release page](https://github.com/JiaL12/dsh-mcp-events/releases/tag/v1.0.0), then follow the [installation guide](docs/INSTALL.md). The MCP Events extension uses a beta protocol. Replay depends on the upstream service; tasks with uncertain outcomes are left for operator review. Drafts last 15 minutes and are cleared by a plugin reload. The plugin manages independent MCP connections and does not reuse host OAuth sessions. Webhook requires an explicitly configured endpoint and signing credential. Session navigation opens the native Session, with the message ID, time and receipt available for locating the turn.
