# 对话配置验收

用户可以在 DSH 主会话里查询连接、发现事件和准备订阅草案。插件设置页负责核对和保存。比如说「给 linear-fit 准备实验完成订阅，只记录 run 和 metrics.samples」，随后在「事件订阅」打开「查看草案」，就能看到已填好的参数和字段。每个会话最多保留一份未保存草案，有效期 15 分钟。

## 工具与确认

| 工具 | 用途 |
| --- | --- |
| `events_overview` | 查看已配置的连接 ID、订阅状态和待处理数量。 |
| `events_catalog` | 从已配置连接发现事件，按需查询某个事件的参数及可保留字段。工具不返回服务地址、凭证引用或历史事件正文。 |
| `events_draft` | 按已发现的 Schema 和原有订阅策略校验参数、保留字段及过滤条件。可附上任务、已有目标会话、沙盒、验证文件、Poll/Push 偏好、事件年龄、唤醒上限、关联字段、合并窗口、优先级和过期时间。未提任务时默认仅记录。 |

采用官方 Schedule 的工具注册方式和主会话检查。社区 Agent Teams 也把需要操作员处理的决策交给界面。这里使用现有设置表单的版本校验和保存操作。即使用户在聊天中说「确认」，聊天工具也没有写订阅的入口。启用自动任务仍须在原生界面核对会话、工作区、沙盒和任务指令。[DSH Schedule 源码](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/schedule/tool-schedule/src/index.ts) · [Agent Teams 工具实现](https://github.com/NanmiCoder/dsh-agent-teams/blob/main/src/tools.ts)

## 实际验证

Windows 上使用 Desktop 0.2.2-rc.5 随附的 DSH 运行时、单独的 SDK profile、DeepSeek 官方 `deepseek-flash` 模型和本机科研实验 MCP 服务。关闭推理，每次输出上限 1100 Token。RC7 最终运行完成 5 个回合，共 11 次模型请求，全部返回 HTTP 200。验收器检查宿主工具调用、订阅配置和真实 Poll 历史。

| 操作 | 验收依据 |
| --- | --- |
| 用户询问可用连接、订阅和事件 | 原生 Session 记录了查询工具与事件发现工具的调用，三个对话工具出现在真实模型请求中。 |
| 用户要求准备实验订阅 | 编辑器取得 `linear-fit`、`run`、`metrics.samples`；配置文件里尚无草案 ID，原有的一条订阅仍是唯一生效的订阅。 |
| 已经授权的旧订阅收到事件并唤醒同一个 Agent | Agent 尝试准备草案，工具返回 `INTERACTIVE_ROOT_CONVERSATION_REQUIRED`。原有用户草案和活动订阅均保持原值。 |
| 操作员侧保存后再次产生实验事件 | 验收程序通过宿主 `settings.mutate` 和当前 revision 保存。运行时出现第二条订阅，新事件投影含 `run=reviewed-run` 与 `metrics_samples=24`，历史原因为 `observe-only`，交接次数为 0。 |
| 用户追加实验条件、目标会话和任务 | Agent 建议只在样本数至少 20 时汇总运行编号和样本数，目标为当前会话，使用用户指定的工作区写入权限、Poll、优先级 4 和最多两次唤醒。取出完整草案时配置文件中仍无这条订阅。 |
| 操作员侧授权后产生两个真实事件 | 样本数 19 的事件被过滤，交接 0 次。样本数 20 的事件交接 1 次，目标 Agent 完成回合。 |

README 截图使用上述 Agent 输出的实际草案、服务描述与会话信息，在无头浏览器中加载插件原生 React 组件。界面测试验证中英文下的预填值、取消零次写入和「授权唤醒并保存」一次写入。点击时再次读取会话并检查目录和已知权限。表单适配器记录 UI 写入，另一个验收步骤通过真实宿主设置接口保存并检查投递。未在日常 Desktop 中人工点击。

原生 Agent 验收覆盖外部事件来源。自动回归测试另外覆盖委派深度、子会话标记、用户与自动来源混合输入，以及目录查询尚未返回时回合被替换、结束或出现外部消息。以上情形无法留下新草案。验证器按实验服务的真实收件规则验收过滤条件。有一次模型同时给出上游项目参数与本地同名项目过滤；该服务在投递前已按同一项目过滤。其他额外谓词不能通过这个用例。

## 复现

先在仓库运行 `npm test`。运行真实 Agent 用例需安装兼容的 DSH Desktop，并在测试进程环境中提供有额度的 `DEEPSEEK_API_KEY`。从仓库调用以下脚本，将路径替换为一个尚不存在的隔离目录。

```powershell
.\bench\run-chat.ps1 -Root F:\dsh-test\events-chat-run
```

脚本在隔离目录安装本地包并启动 MCP 服务。脱敏的 `evidence/chat-trace.json` 记录模型 ID、请求状态、工具顺序、授权边界和投递结果。完整 profile、会话和数据库留在本机。受信任工具边界见 [安全说明](../SECURITY.md)。
