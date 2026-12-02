# 原生订阅界面的设计取舍

这轮比较了五个 DSH 社区插件的作者截图、实现代码和 Hookdeck 的事件控制台。宿主侧参考 Desktop 0.2.2-rc.5 的插件详情行与 Schedule 的加载、错误和空状态。Grafana 用于补充路由与连接依赖设计，n8n 用于比较重试语义。第三方产品的交互观察来自源码或官方文档，本地实际操作验收针对 dsh-mcp-events。

| 参考对象 | 看到的具体交互 | 在插件中的取舍 |
| --- | --- | --- |
| WorkBuddy | 服务范围、按模型测试、最近检查时间都绑定到具体对象。 | 已保存连接有各自的测试回执，显示测试时刻、耗时与发现的传输。配置变化后旧结果失效。[设置与浮层](UI-COMMUNITY.md) |
| Skill Manager | 可折叠的技能分组与单行条目适合比较，长内容进入编辑层。 | 以订阅列表作为入口。选中后展示这一条的历史，任务模板与传输配置在编辑时展开。[列表与编辑器](UI-COMMUNITY.md) |
| DSH Task Board | 任务详情包含执行历史，执行行可以跳转到所属 Session。 | 详情保留消息标识、批次、宿主结束原因和产物验证。当前通过消息标识核对，原生 Session 深链接仍有改进空间。[任务详情截图](https://github.com/rainow/dsh-web-ui/blob/8569c266fa236bf65ae9c9acbe7dc1a4c40bc62c/docs/screenshots/10-task-board-detail-cron.png) · [执行行源码](https://github.com/rainow/dsh-web-ui/blob/8569c266fa236bf65ae9c9acbe7dc1a4c40bc62c/packages/dsh-task-board/src/client/board/TaskDetail.tsx) |
| Agent Teams | 成员、任务与选中任务的详情分层展示。 | 接收、任务结束和验证分列，失败原因进入具体回执。单路订阅无需另画任务图。[截图](https://github.com/NanmiCoder/dsh-agent-teams/blob/354129c229e5b0a1690112512e2526a739953d93/assets/readme/workspace.png) · [源码](https://github.com/NanmiCoder/dsh-agent-teams/blob/354129c229e5b0a1690112512e2526a739953d93/src/client/ActivityPanel.tsx) |
| DSH Ops | 启用开关位于可折叠行之外，单击展开不会同时切换开关。 | 暂停与恢复采用显式按钮；查看历史和展开参数不改变运行状态。[截图](https://github.com/T-Auto/dsh-ops/blob/92754774647bc2f418fbf2913dd9247d11bbb98d/docs/assets/462/one-row.png) · [配置行](https://github.com/T-Auto/dsh-ops/blob/92754774647bc2f418fbf2913dd9247d11bbb98d/src/client/row-form.tsx) |
| Hookdeck Event Gateway | 截图里一次 401 事件展开出五次尝试，选中项进入详情。 | 记录稳定事件 ID、交接次数及原生消息回执。任务结果未知时给出核对提示，重新读取历史不会再次触发任务。[截图与交互说明](https://hookdeck.com/docs/events) |
| Grafana Alerting | 使用中的 contact point 可以看到关联策略，删除前需要解除引用。 | 连接行列出引用它的订阅，让用户能定位导致操作不可用的配置。[官方文档](https://grafana.com/docs/grafana/latest/alerting/configure-notifications/manage-contact-points/) · [实现](https://github.com/grafana/grafana/blob/main/public/app/features/alerting/unified/components/contact-points/ContactPoint.tsx) |
| n8n Executions | 历史可按执行状态过滤，重试需要选择工作流版本，部分成功的节点可能重复副作用。 | DSH 只能核对宿主消息与可选产物。允许恢复订阅并重新建立鉴权，未知交接继续隔离。[执行记录与重试](https://docs.n8n.io/workflows/executions/all-executions/) |

操作者首先需要回答三个问题：这条连接现在能否发现事件，哪些订阅正在使用它，一条具体事件后来发生了什么。首页保留连接、订阅和对应历史，状态信息随所属对象展示。跨来源比较的本地图库保留了上游原图；公开文档直接链接作者资料。
