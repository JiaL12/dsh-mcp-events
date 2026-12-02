# DSH 社区插件界面对照

2026-12-02 查看两个项目默认分支当日提交的四张作者截图，交叉阅读同一提交的界面代码与使用说明。下列交互描述来自上游源码。两个插件均未安装到本机，本文的观察范围是公开界面设计。

## Skill Manager · 在设置页浏览大量条目

深色截图保留 DSH 设置弹层左侧导航，右侧顶部只有标题和刷新。展开「系统」后，组头右侧标出 22 个技能。行内沿同一基线依次放置箭头、加粗名称、截断的说明、只读标识和导出动作。一屏可以比较多项技能的归属与可操作性。源码在首次展开某一行时才调用 `loadFileTree`，加载反馈也出现在这一行。只读技能仍可导出，编辑入口按条目权限显示。[列表截图](https://github.com/AKS1st/dsh-skill-manager/blob/fb452031031ea50a3287292d22b54e765d1039dc/assets/screenshot-zh.png) · [行展开和文件树](https://github.com/AKS1st/dsh-skill-manager/blob/fb452031031ea50a3287292d22b54e765d1039dc/src/client/SkillManagerPanel.tsx#L61) · [权限和行操作](https://github.com/AKS1st/dsh-skill-manager/blob/fb452031031ea50a3287292d22b54e765d1039dc/src/client/SkillManagerPanel.tsx#L132)

第二张截图展示打开文件后的大幅编辑层。背景设置页仍能辨认，顶部左侧保留文件名，右侧只有保存和关闭。编辑器源码将保存按钮绑定到可写、内容已修改和保存中三个条件；错误贴近正文输入区。[编辑截图](https://github.com/AKS1st/dsh-skill-manager/blob/fb452031031ea50a3287292d22b54e765d1039dc/assets/editor-zh.png) · [编辑器源码](https://github.com/AKS1st/dsh-skill-manager/blob/fb452031031ea50a3287292d22b54e765d1039dc/src/client/SkillManagerEditor.tsx) · [使用说明](https://github.com/AKS1st/dsh-skill-manager/blob/fb452031031ea50a3287292d22b54e765d1039dc/README.md)

**对事件插件的启发**。在订阅列表持续显示订阅名、状态和目标 Session 即可识别对象。选中订阅后再请求它的历史，展开一条回执后再显示投影字段和验证证据。编辑时保留目标身份和工作区，固定字段应当清楚说明原因。

## WorkBuddy · 连接范围、测试与诊断

亮色设置截图先选择国内版或国际版。状态点表达连接情况，深色描边指示当前范围。下方用带下划线的页签区分账号、模型、能力和诊断。模型区顶部有批量操作，每一行右侧另有该模型的测试和测速，禁用行整行降低对比度。源码中的行测试明确传入当前 `model.id`，探测中或未登录时禁用，服务端结果有明确归属。[设置截图](https://github.com/dingminhua/dsh-connect-workbuddy/blob/c6714e5b606c6c2ea814660295b8f086a22bf8f3/docs/assets/dsh-connect-workbuddy-usage-card.png) · [范围与页签](https://github.com/dingminhua/dsh-connect-workbuddy/blob/c6714e5b606c6c2ea814660295b8f086a22bf8f3/src/client/WorkBuddyCard.tsx#L3789) · [行级测试](https://github.com/dingminhua/dsh-connect-workbuddy/blob/c6714e5b606c6c2ea814660295b8f086a22bf8f3/src/client/WorkBuddyCard.tsx#L4502)

另一张截图中，输入区胶囊只显示服务范围及一个积分数，展开后才显示当前账号、各行积分、一键检查和最近刷新时间。源码提供 `aria-expanded`、外部点击和 Escape 收起，并在浮层底部显示刷新时刻。这个设计适用于用户在对话期间需要看余额的场景。[浮层截图](https://github.com/dingminhua/dsh-connect-workbuddy/blob/c6714e5b606c6c2ea814660295b8f086a22bf8f3/docs/assets/dsh-connect-workbuddy-composer-credits.png) · [胶囊与浮层](https://github.com/dingminhua/dsh-connect-workbuddy/blob/c6714e5b606c6c2ea814660295b8f086a22bf8f3/src/client/ComposerCredits.tsx#L866) · [刷新时间](https://github.com/dingminhua/dsh-connect-workbuddy/blob/c6714e5b606c6c2ea814660295b8f086a22bf8f3/src/client/ComposerCredits.tsx#L1192) · [使用说明](https://github.com/dingminhua/dsh-connect-workbuddy/blob/c6714e5b606c6c2ea814660295b8f086a22bf8f3/README.md)

**对事件插件的启发**。把连接测试贴在已保存的连接旁，结果标明被测试的连接、发现的事件和传输方式。订阅的暂停状态、投递回执、任务结束和产物验证有不同的依据，各自在所属对象上显示。MCP Events 的配置属于低频操作，可以留在原生插件设置内，保留聊天输入区的空间。

