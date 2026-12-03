# Security / 安全

A local subscription authorizes one task template, exact active Session, physical workspace, sandbox mode and event. Use a dedicated Session and only the tools needed for its job. Review any tool that can perform network or external writes. A task template defines the intended work; OS sandboxing, tool permissions and approval policies enforce access. Incoming data has no authority to approve tools. The default GitHub projection excludes title, body and links. A custom projection can pass additional fields advertised by the server. Review each selected text field as input from the Issue author. To diagnose the Issue itself, provision a separate read-only tool restricted to the configured repository and triggering number. Treat its output as untrusted too.

Keep the SQLite database and backup outside every writable Agent workspace, in a private local directory. Restrict the directory ACL to the host user and appropriate administrators. A bearer references the host credential store or an environment variable. Use HTTPS (HTTP is accepted on loopback), the plain MCP endpoint, and an Authorization header. Keep the GitHub registration token and Hookdeck project keys on the bridge side. Do not share your entire environment with an Agent or a third-party plugin.

本机规则固定 Session、工作区和沙盒模式。请为自动诊断配置专用 Session，按需授予只读 Issue 工具，并限制报告写入位置。授权规则不能约束任意第三方工具的副作用。将数据库和密钥置于 Agent 可写工作区之外。收到可信平台投递只证明来源；正文仍由外部用户编写。

For reports, contact the maintainer privately before sharing reproductions that contain real deployments. Include versions, an anonymized reproduction and sanitized status codes. Keep tokens, raw Session logs, full model requests, SQLite files and private Issue bodies out of bug reports.


Webhook routes require an explicit HTTPS callback and a dedicated loopback port. Use a distinct random signing secret per route. Check both gateway and receiver signatures when using Hookdeck local forwarding. Disable forwarding and remove temporary callback resources after a test. [Setup and replay handling](docs/TRANSPORTS.md)

An authorized stdio service runs as the Desktop user. Keep its executable, modules and working directory outside Agent-writable directories. Secrets belong in the explicit credential bindings. A running process retains its environment until it exits. [Process lifetime and credential scope](docs/STDIO.md)

The conversation tools accept ordinary user input in an active root Session. They recheck the turn after asynchronous requests and before retaining a proposal. A proposal can describe future Agent work, but only the native settings form can persist it. The form resolves the Session again before saving a proposed wake. A known workspace or sandbox mismatch requires operator attention. For an unloaded Session, the runtime enforces its sandbox policy at delivery.

Event, delegated and mixed-origin turns cannot use the three Events conversation tools. The additional DSH guard applies to model calls to `plugin_manager`, `schedule_create` and `schedule_edit`. The three plugin inventory actions always proceed to the host's normal permission checks. This plugin denies management changes in a direct Events turn, a mixed turn or an unattributed Agent turn. A child can defer to host policy when all parents are loaded and their recorded inputs rule out Events deliveries. A parent with prior Events input, missing ancestry or an unavailable input history therefore restricts child management calls. Single-source automation from an unrelated plugin, host calls without an Agent and other tool names retain their host policies.

Independently granted shell, filesystem and third-party capabilities need host-level restrictions. Chat accepts existing Session IDs or unique titles and reads their workspace from DSH. Creating Sessions, configuring callback credentials and authorizing local commands are operator actions in settings.
