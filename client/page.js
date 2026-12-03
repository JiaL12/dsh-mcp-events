const React = require('react');
const h = React.createElement;
const {useState,useEffect} = React;
const words = {
  trigger:['Trigger conditions','触发条件'],fieldSettings:['Fields and filters','字段与筛选'],
  subscribeHere:['Subscribe to this connection','用此连接新建订阅'],pickSource:['Choose the service that should send these events.','请选择要接收哪个服务的事件。'],
  catalogUnavailable:['Could not read the event catalog for','暂时无法读取这个连接的事件目录：'],retryCatalog:['Retry discovery','重新读取目录'],
  technical:['Technical details','技术详情'],savedRule:['Saved subscription settings','已保存的订阅设置'],
  savedRuleHint:['Editing requires the current event schema. You can still use the subscription’s row actions.','修改规则需要重新读取事件结构。仍可在订阅行查看历史、暂停或删除。'],
  eventAction:['Event handling','处理方式'],targetMethod:['Session selection','会话选择'],
  'target-existing':['Use an existing Session','使用已有会话'],'target-dedicated':['Create a dedicated Session on first delivery','首次投递时创建专用会话'],'target-manual':['Advanced: enter an existing Session ID','高级：手填已有会话 ID'],
  hostPermission:['Session permissions','宿主会话权限'],checkedAtDelivery:['Checked at delivery','投递时核对'],
  'task-github.issues':['Read the referenced issue and prepare a diagnostic summary. Do not post a reply.','读取对应 Issue，整理诊断摘要。不发布回复。'],
  'task-email.received':['Record the mail reference and sender as untrusted observations. Do not fetch attachments or reply.','仅记录邮件标识和发件人，将其视为外部数据。不获取附件或回复。'],
  'task-monitor.alert':['Record the host and reading in the authorized report. Do not execute remediation.','在授权报告中记录主机和读数。不执行修复操作。'],
  'task-research.experiment.completed':['Write one local receipt for the experiment.','为本次实验写一份本地回执。'],
  fillExample:['Use example event data','填入示例事件数据'],recordedNoWake:['Agent not started','未启动 Agent'],
  eventFields:['Selected event fields','保留的事件字段'],findHistory:['Search','搜索'],
  deleteDependents:['To remove this connection, delete its subscriptions first:','如需移除此连接，请先删除以下订阅：'],
  delete:['Delete','删除'],skipAndRemove:['Skip events and delete subscription','跳过并删除订阅'],
  removalClean:['Future events will no longer be received. The connection is kept.','删除后停止接收新事件，保留连接。'],
  removalQueued:['{n} events have never been handed to an Agent. Deleting will mark them as skipped and keep the connection.','有 {n} 条事件尚未交给 Agent。删除会把它们标记为已跳过，并保留连接。'],
  removalHeld:['A handoff or task is still outstanding. Check event history, then refresh when it finishes.','仍有交接或任务未结束。请查看本行的事件历史，待任务结束后刷新。'],
  removalChanged:['The queue or settings changed. Refresh to review the current events.','队列或配置已有变化，请点刷新重新核对。'],
  removalSaveFailed:['The queue was handled and the subscription paused, but settings could not be saved. Refresh and retry deletion.','队列已处理，订阅已暂停，但配置保存失败。请刷新后重试删除。'],
  STDIO_CREDENTIAL_UNAVAILABLE:['DSH could not resolve an authorized process credential. Check its reference, then resume.','DSH 无法解析已授权的进程凭证。请检查凭证引用后恢复订阅。'],
  STDIO_CONNECTION_FAILED:['Local process connection failed. Check the executable, working directory and Events support.','本地进程连接失败，请核对可执行文件、工作目录和 Events 支持。'],
  carrier:['Connection type','连接类型'],launch_command:['Absolute executable path','可执行文件绝对路径'],launch_cwd:['Working directory (absolute path)','工作目录绝对路径'],
  launch_args:['Arguments (JSON array, no secrets)','参数（JSON 数组，请勿填入密钥）'],launch_env:['Credential scope (JSON object, environment name to DSH reference)','凭证范围（JSON 对象，环境变量名对应 DSH 凭证名）'],
  approveLaunch:['Allow this separate local process to run this command with these arguments, directory and credentials','授权独立本地进程使用以上命令、参数、工作目录和凭证运行'],
  pruned:['Payload removed by retention policy','已按保留策略清理事件内容'],
  testDraft:['Test before saving','保存前测试'],
  advanced:['Advanced scheduling','高级调度'],by:['Correlation field (mapped name)','关联字段（映射后的名称）'],merge:['Merge matching events','合并关联事件'],debounce:['Quiet window (ms)','去抖窗口（毫秒）'],priority:['Priority (0–9)','优先级（0–9）'],expiry:['Expire after receipt (ms, 0 disables)','收件后过期（毫秒，0 为关闭）'],
  customMapping:['Choose mapped fields','自选映射字段'],mapping:['Fields for the Agent','传给 Agent 的字段'],sample:['Sample event data (JSON)','样本事件数据（JSON）'],preview:['Preview selected data','预览投递数据'],condition:['Filter field','过滤字段'],operand:['Comparison value (JSON)','比较值（JSON）'],alias:['Output name','映射名称'],arguments:['Subscription parameters','订阅参数'],summary:['Record events from your services or have an Agent handle them in a Session you choose.','订阅外部事件，在 DSH 中查看记录，或让 Agent 在指定会话中处理。'],
  gap:['Server-reported gaps','服务端报告的缺口'],possibleGap:['Reconnects without replay','无回放能力的重连'],
  saveMode:['Save delivery mode','保存投递方式'],transport:['Delivery mode','投递方式'],connected:['Connected','已连接'],callback:['HTTPS callback URL','HTTPS 回调地址'],path:['Local forward path (optional)','本地转发路径（可选）'],port:['Loopback port','本地回环端口'],secretRef:['Signing credential name','签名凭证名称'],
  identity:['Event','事件'],subscriptions:['Subscriptions','订阅'],connections:['Connections','连接'],history:['Event history','事件历史'],
  add:['Add subscription','新增订阅'],connection:['Connection','连接'],saveConnection:['Save connection','保存连接'],
  discover:['Discover events','发现事件'],endpoint:['Endpoint URL','服务地址'],credential:['Bearer credential name (optional)','Bearer 凭证名称（可选）'],
  event:['Event type','事件类型'],wake:['Wake the Agent','唤醒 Agent'],create:['Create Session if missing','会话不存在时创建'],
  template:['Authorized task','授权任务'],project:['GitHub owner/repository','GitHub 所有者/仓库'],workspace:['Workspace directory','工作区目录'],
  session:['Session ID','会话 ID'],id:['Subscription ID','订阅 ID'],cid:['Connection ID','连接 ID'],mode:['Sandbox','沙箱'],
  save:['Save subscription','保存订阅'],pause:['Pause','暂停'],resume:['Resume','恢复'],refresh:['Refresh','刷新'],
  noRoutes:['No subscriptions yet.','尚无订阅。'],noHistory:['No events received.','尚未收到事件。'],
  noEvents:['No supported events advertised.','服务未声明支持的事件。'],received:['Received','接收时间'],delivery:['Delivery','投递'],
  task:['Task','任务'],result:['Verification','验证'],reason:['Reason','原因'],ok:['Saved','已保存'],
  stale:['The configuration changed. Reopen the editor.','配置已变更，请重新打开编辑区。'],working:['Working…','处理中…'],
  filename:['Verify file (optional)','验证文件名（可选）'],contains:['Required text','文件必须包含的文字'],
  remove:['Remove subscription','移除订阅'],confirm:['Confirm removal','确认移除'],cancel:['Cancel','取消'],
  details:['Event details','事件详情'],offline:['Host controls unavailable','宿主控制服务不可用'],
  sourceSetup:['Connection settings','连接设置'],newConfig:['Subscription settings','订阅设置'],select:['Select','请选择'],
  filter:['Subscription arguments (JSON)','订阅参数（JSON）'],noSource:['Save a connection before discovering events.','请先保存连接，再发现事件。'],
  polling:['Polling','轮询中'],cancelled:['Paused','已暂停'],blocked:['Blocked','已阻塞'],backoff:['Reconnecting','重连中'],discovering:['Discovering','发现中'],
  pending:['Pending','待投递'],dispatching:['Dispatching','投递中'],delivered:['Delivered','已送达'],rejected:['Rejected','已拦截'],
  tracking:['Tracking','跟踪中'],completed:['Completed','已完成'],failed:['Failed','失败'],verified:['Verified','已验证'],unknown:['Unknown','结果未知'],
  'awaiting-idle':['Waiting for host idle before releasing capacity','等待宿主空闲后释放名额'],'report-in-use':['Waiting for report verification','等待前一任务验收同一报告'],
  'legacy-file-rule-matched':['Matched original file rule','符合投递时的旧文件规则'],'unknown-verification-contract':['Original verification instructions unavailable','无法确认投递时的验证规则'],
  'receipt-mismatch':['Receipt does not match this delivery','报告回执与本次投递不匹配'],'file-rule-matched':['Changed file matched','文件已更新并匹配规则'],'file-rule-unmet':['File rule unmet','文件未通过规则'],
  'observe-only':['Recorded only','仅记录'],'session-unavailable':['Waiting for Session','等待会话'],'session-busy':['Session busy','会话忙碌'],
  'policy-denied':['Workspace or sandbox mismatch','工作区或沙箱不匹配'],'task-in-progress':['Waiting for another task','等待前序任务'],
  'handoff-unconfirmed':['Handoff uncertain','投递结果未知'],'issue-policy':['Outside Issue policy','不符合 Issue 授权规则'],
  'activation-retry-limit':['Activation retries exhausted','会话恢复重试已用尽'],'observation-timeout':['Observation ended at the deadline','到期结束结果观察'],
  created:['Session created','已创建会话'],restored:['Session restored','已恢复会话'],
  'not-configured':['No verifier','未配置验证'], 'not-run':['Not run','未执行'], none:['—','—']
};
Object.assign(words,{
  CONNECTION_REFUSED:['Connection refused. Check service and port.','连接被拒绝，请检查服务和端口。'],DNS_FAILURE:['Could not resolve the hostname.','无法解析服务域名。'],TLS_FAILURE:['TLS check failed. Check certificate and hostname.','TLS 验证失败，请检查证书和域名。'],TIMEOUT:['Connection timed out. Check upstream availability.','连接超时，请检查上游可用性。'],NETWORK_FAILURE:['Network request failed. Check endpoint and network.','请求失败，请检查服务地址与网络。'],HTTP_401:['Authentication failed. Check the credential reference.','鉴权失败，请核对凭证引用。'],HTTP_403:['Access denied. Check upstream permissions.','访问被拒绝，请核对上游权限。'],STORAGE_FULL:['Queue storage full. Free space on its volume, then check acquisition.','队列磁盘已满，请释放空间后再检查接收状态。'],catalogChanged:['The upstream catalog changed. Review the current schema before saving.','上游目录已更新，请核对当前 Schema 后保存。'],

  importNative:['Copy settings from native MCP','从原生 MCP 复制配置'],noHostConnections:['No native MCP HTTP connections available. You can enter an endpoint below.','没有可用的原生 MCP HTTP 连接，可在下方手动输入地址。'],
  'host-oauth':['Uses host-managed OAuth','使用宿主管理的 OAuth'],
  'host-stdio':['stdio','stdio'],'host-disabled':['Disabled','已禁用'],'host-endpoint':['Unsupported endpoint','地址不支持'],'host-headers':['Uses private headers','使用私有请求头'],'host-unavailable':['Unavailable','不可用'],
  diagnostics:['Diagnostic report','诊断报告'],reportHelp:['Inspect the redacted report before saving JSON.','保存 JSON 前可查看脱敏后的内容。'],prepareReport:['Preview report','预览报告'],exportReport:['Save JSON','保存 JSON'],
  manageBacklog:['Manage paused queue','处理已暂停的队列'],skipHelp:['Only events with no handoff attempt can be skipped. Their receipts stay in history.','仅可跳过从未尝试交接的事件，其回执保留在历史中。'],reviewPending:['Count eligible events','核对可跳过事件'],pendingCount:['Events','事件数'],batchCount:['Batches','批次数'],confirmSkip:['Confirm skip','确认跳过'],skipped:['Skipped','已跳过'],'operator-discarded':['Skipped by operator','操作者已跳过'],
  nativeSequence:['Session event sequence','会话事件序号'],nativeMessageTime:['Message time','消息时间'],nativeMessageId:['Native message ID','原生消息 ID'],copyReceiptId:['Copy message ID','复制消息 ID'],copyReceiptManually:['Select the message ID above to copy it.','请选中上方消息 ID 复制。'],
  locateTurn:['Locate execution','定位执行记录'],noReceiptTarget:['No bound execution receipt is available.','没有可定位的执行回执。'],openSession:['Open Session','打开会话'],noNativeSession:['This Session is archived or unavailable in the host.','宿主中的会话已归档或不可用。'],turnNumber:['Native turn','原生回合'],
  dryRun:['Dry run sample','试运行样本'],checkConfig:['Check configuration','检查配置'],dryHelp:['Uses the discovered schema and current draft. No delivery, tool call or wake.','按已发现的 Schema 和当前草稿检查，不投递、不调用工具、不唤醒会话。'],
  'decision-checked':['Configuration checked','已检查配置'],'decision-filtered':['Filtered by this configuration','此配置将拦截事件'],'decision-record-only':['Would record only','将仅记录事件'],'decision-eligible':['Eligible for a wake under this rule','符合此规则的唤醒条件'],
  maxWakes:['Wake budget (1–100, blank for unlimited)','唤醒次数上限（1–100，留空为不限）'],budgetHelp:['To admit queued work, pause this subscription, increase its finite wake budget, save and resume.','若需继续处理积压事件，请暂停订阅，调高有限唤醒次数上限，保存后恢复。'],usedBy:['Used by subscriptions','使用此连接的订阅'],clearFilters:['Clear filters','清除筛选'],reloadHistory:['Reload history','重新读取历史'],
  unknownHelp:['Check the destination Session for this delivery ID and verify any external action before starting another task.','请在目标会话中核对本次投递 ID 和已有工具操作，确认外部结果后再决定是否发起新任务。'],
  edit:['Edit','编辑'],duplicate:['Duplicate','复制'],drop:['Remove','移除'],duplicateId:['This ID is already in use.','此 ID 已被使用。'],
  editHint:['Edit the destination here. Changing the event source requires a new subscription.','可以直接修改投递目标。若要改订阅的事件来源，请新建订阅。'],
  moreActions:['More actions','更多操作'],staleDraft:['This subscription or connection changed. Reopen the editor to see its current settings.','此订阅或连接已有改动，请关闭编辑框并重新打开以查看最新配置。'],
  chooseSession:['Use an existing Session','选择已有会话'],enterSession:['Enter a Session ID below','手动填写会话 ID'],
  sessionWorkspace:['The selected Session uses this directory:','所选会话使用的目录为'],useWorkspace:['Use this directory','使用此目录'],
  'read-only':['Read files only','只读文件'],'workspace-write':['Allow writes within the workspace','允许写入工作区'],
  missingSessionHint:['This Session is not listed. Check the ID or choose a dedicated Session.','列表中未找到这个会话，请核对 ID，或选择创建专用会话。'],
  copyWakeHint:['This copy starts in record-only mode. Enable agent wake to run its task.','副本默认只记录事件。若要执行任务，请在此副本中勾选「唤醒 Agent」。'],
  missingFields:['To save, complete','保存前请填写'],
  autoName:['Named automatically','自动命名'],credentialHint:['For an authenticated service, enter its DSH credential name, e.g. BRIDGE_MCP_SECRET. Leave blank for a public service.','需要鉴权时填写 DSH 中的凭证名称，如 BRIDGE_MCP_SECRET。公开服务可留空。'],
  recordHint:['Events appear in history without starting an Agent.','事件会出现在历史中，不会启动 Agent。'],
  activeFilters:['Only events matching','仅处理符合以下条件的事件'],
  saveFirstConnection:['Save and configure first subscription','保存并配置首条订阅'],
  modeComparison:['Host / subscription permissions','宿主权限 / 订阅权限'],
  MISSING_OR_INVALID_BEARER:['DSH could not supply this bearer. Check its saved credential name and value, then test again.','DSH 无法提供此 Bearer。请核对宿主中保存的凭证名称与值，再点「测试连接」。'],
  pauseToEdit:['Pause to apply changes. After saving, resume when ready.','保存修改前需暂停本条订阅。保存后可点击「恢复」继续处理事件。'],pauseHere:['Pause this subscription','暂停本条订阅'],
  readOnlyReport:['Saving the report requires write access here and in the destination Session.','保存报告需要写入权限，目标会话也须允许写入。'],
  movePending:['Send the waiting events to this destination when I resume','恢复后，将尚未交接的待投递事件发往此目标'],
  'target-in-flight':['Wait for the existing handoff to finish before changing its destination.','已有任务正在交接或仍占用会话，请等它结束后再修改目标。'],
  'session-directory-mismatch':['The Session directory differs from the subscription. Edit its destination.','会话目录与订阅目录不同，请在本条订阅中编辑投递目标。'],
  'sandbox-directory-mismatch':['The host sandbox uses a different workspace. Check the Session workspace in DSH.','宿主沙箱使用了另一个工作区，请检查 DSH 会话的工作区。'],
  'sandbox-mode-mismatch':['The Session permissions differ from the subscription sandbox. Check both before changing the destination.','会话的实际权限与订阅选择的沙箱模式不同。请核对会话权限，再编辑本条订阅。'],
  'extra-writable-roots':['The Session can write outside the authorized directory. Choose a Session restricted to this workspace.','会话还可写入其他目录。请选择只能写入此工作区的会话。'],
  connectionInUse:['Subscriptions use this connection. Create another connection to change the source.','有订阅正在使用此连接。更换来源时请新建连接。'],
  addConnection:['Add connection','添加连接'],testConnection:['Test connection','测试连接'],oneEvent:['event','个事件类型'],eventTypes:['events','个事件类型'],
  destination:['Destination','投递目标'],persistedFields:['Stored projection','已存储的投影'],expectedObject:['Enter a JSON object.','请输入 JSON 对象。'],
  inputFields:['Subscription parameter schema','订阅参数结构'],comparison:['Operator','比较方式'],value:['Value','比较值'],conditions:['Match all conditions','同时满足以下条件'],addCondition:['Add condition','添加条件'],
  sampleFormat:['Sample format','样本格式'],sampleLimit:['The sample exceeds 64 KiB.','样本超过 64 KiB。'],payload:['Event data','事件数据'],envelope:['MCP occurrence','MCP 事件信封'],
  invalidEnvelope:['Expected a matching MCP occurrence with name, eventId, timestamp and object data.','请输入含匹配事件名、eventId、时间戳和 data 对象的 MCP 事件信封。'],maxAge:['Requested replay age (ms, if supported by upstream)','请求的回放时间上限（毫秒，取决于上游支持）'],notForwarded:['Rejected','已拦截'],noDescriptor:['Discover this event on the selected connection.','请先在所选连接中发现此事件。'],badArgs:['Parameters do not match the advertised schema.','参数不符合服务端声明的结构。'],
  advancedOptions:['Transport, verification and scheduling','传输、验证与调度'],preset:['Editable preset','可编辑预设'],
  search:['Search history','搜索历史'],all:['All statuses','所有状态'],status:['Status','状态'],noMatch:['No matching events.','没有符合条件的事件。'],
  noPageMatch:['No matches in this page.','本页没有匹配事件。'],previous:['Previous','上一页'],next:['Next','下一页'],page:['Page','页'],receipt:['Delivery ID','投递 ID'],attempts:['Handoff attempts','交接次数'],
  batch:['Batch','批次'],sourceTime:['Source timestamp','来源时间'],taskReason:['Task outcome','任务结果'],hash:['Artifact SHA-256','产物 SHA-256'],
  sending:['Connected','已连接'],cancelling:['Pausing','正在暂停'],resuming:['Resuming','正在恢复'],cooldown:['Waiting for the wake interval','等待唤醒间隔'], 'wake-limit':['Wake budget reached','已达到唤醒预算'],
});
Object.assign(words,{
  eventSubscriptions:['Event subscriptions','事件订阅'],
  chatDraft:['Conversation draft','对话草案'],reviewDraft:['Review draft','查看草案'],
  oneFilter:['filter','条筛选'],oneField:['field','个字段'],priorityShort:['Priority','优先级'],recordOnlyChoice:['Record only','仅记录'],
  reviewTaskHint:['Review the filter, task, Session and permissions. Saving will allow matching events to wake this Session.','请核对过滤条件、任务、会话和权限。授权保存后，匹配的事件才可唤醒该会话。'],
  authorizeChatTask:['Authorize wake and save','授权唤醒并保存'],
  reviewChatHint:['Review the source, parameters and retained fields. Saving starts this subscription.','核对来源、接收参数和保留字段，点击「保存订阅」后才开始接收。'],
  chatDraftExpired:['Draft expired. Prepare a new one in chat.','草案已失效，请在对话中重新准备。'],
  draftsUnavailable:['Conversation drafts are temporarily unavailable.','对话草案暂时无法读取。'],
  historyAction:['History','历史'],allowWrite:['Allow workspace writes','允许写入工作区'],
  'targetShort-existing':['Existing','已有会话'],'targetShort-dedicated':['Dedicated','新建专用'],'targetShort-manual':['Manual ID','手动 ID'],
  noExistingSessions:['No active Sessions listed. Choose Dedicated to create one on first delivery, or enter a Session ID manually.','当前没有可选的活跃会话。可选择「新建专用」在首次投递时创建，或手动填写会话 ID。'],
  fieldCount:['fields','个字段'],filterCount:['filters','条筛选'],verifyActive:['File verification','文件验证'],maxWakesShort:['Max wakes','唤醒上限'],
});
for(const [key,labels] of Object.entries(presetInfo)){
  words['preset-'+key]=labels.slice(0,2);
  words['upstream-'+key]=labels.slice(2);
}
words['task-resend.email.received']=words['task-email.received'];
const dict = i=>Object.fromEntries(Object.entries(words).map(([key,value])=>[key,value[i]]));
const css = `
.mcp-events {
  --ink: var(--dsw-alias-label-primary, light-dark(#242d2e, #e1e6e5));
  --muted: var(--dsw-alias-label-secondary, light-dark(#58676a, #acb8b8));
  --line: var(--dsw-alias-border-l2, color-mix(in srgb, currentColor 13%, transparent));
  --paper: var(--dsw-alias-bg-base, Canvas);
  --surface: color-mix(in srgb, var(--ink) 4%, var(--paper));
  --hover: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, var(--ink) 8%, var(--paper)));
  --accent: var(--dsw-alias-brand-primary, light-dark(#206461, #96d0c8));
  --ok: var(--dsw-alias-success, light-dark(#306847, #92d5ac));
  --warn: var(--dsw-alias-warning, light-dark(#80561b, #ebc380));
  --danger: var(--dsw-alias-danger, light-dark(#9d3936, #ffabaa));
  container-type: inline-size;
  max-width: 66rem;
  min-width: 0;
  padding: 16px clamp(4px,1.5%,16px);
  color: var(--ink);
  font: inherit;
  font-family: "Segoe UI Variable Text","Segoe UI","Microsoft YaHei UI",system-ui,sans-serif;
  line-height: 1.55;
  overflow-wrap: anywhere;

  & *, & *::after { box-sizing: border-box }
  & :is(h3,h4,h5,p,fieldset,legend,ol) { margin: 0 }
  & :is(h3,h4,h5,legend,strong) { font-weight: 600 }
  & :is(.route,.heading,.actions,.ruleTop,.ruleContext,.routeMeta,.receiptMeta,.receiptOutcome,.fieldHeading,.connStatus) {
    display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px;
  }
  & :is(.route,.heading,.ruleTop,.receiptMeta,.fieldHeading) { justify-content: space-between }
  & .actions { margin-block: 10px }
  & .heading .actions { margin: 0 }
  & .pageHeading { padding: 0 0 17px; border-bottom: 1px solid var(--line) }
  & .pageHeading h3 { display: flex; align-items: baseline; gap: 10px; font-size: 1.65em; letter-spacing: -.035em; line-height: 1.2 }
  & .count { color: var(--muted); font-size: .82rem; font-weight: 450; font-variant-numeric: tabular-nums }
  & :is(small,.muted,.routeMeta,.ruleContext,.receivedAt,.summaryMeta) { color: var(--muted) }
  & small, & .routeMeta, & .ruleContext, & .receiptOutcome, & .connStatus { font-size: .88em }
  & .signal { width: 6px; height: 6px; flex: none; background: var(--muted); border-radius: 50% }
  & .signal:is(.polling,.sending,.connected) { background: var(--ok) }
  & .signal:is(.backoff,.cancelling,.resuming,.discovering) { background: var(--warn) }
  & .signal:is(.blocked,.failed) { background: var(--danger) }

  & :is(button,input,select,textarea) { font: inherit; color: inherit; max-width: 100%; min-width: 0 }
  & button { cursor: pointer; line-height: 1.35; border: 0; border-radius: 7px; padding: 6px 10px; background: var(--surface) }
  & button:hover:enabled { background: var(--hover) }
  & button:disabled, & :is(input,select,textarea):disabled { opacity: .54; cursor: default }
  & :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px }
  & :is(input:not([type=radio],[type=checkbox]),select,textarea) {
    background-color: var(--surface); border: 1px solid transparent; border-radius: 7px;
    padding: 7px 10px; line-height: 1.4; min-height: 35px;
  }
  & :is(input:not([type=radio],[type=checkbox]),select,textarea):hover:enabled { border-color: var(--line) }
  & select { cursor: pointer; text-overflow: ellipsis }
  & textarea { width: 100%; resize: vertical }
  & input:read-only:not([type]) { color: var(--muted) }
  & label { display: flex; min-width: 0; flex-direction: column; gap: 5px }
  & .check { flex-direction: row; align-items: center }
  & .check input { flex: none; width: auto; accent-color: var(--accent) }
  & :is(.routeName,.ghost,.op-refresh,.fieldAction) { background: transparent; color: var(--accent) }
  & :is(.routeName,.fieldAction) { padding: 2px 0 }
  & .fieldAction { font-size: .88em; text-decoration: underline; text-underline-offset: 3px }
  & .op-add, & .editorFooter button:last-child { background: var(--ink); color: var(--paper); font-weight: 600; padding: 8px 15px }
  & .op-add:hover:enabled, & .editorFooter button:last-child:hover:enabled { background: color-mix(in srgb,var(--ink) 86%,var(--paper)) }

  & .ruleDesk { display: grid; gap: 22px; padding: 22px 0 }
  & :is(.ruleList,.historyPane,.route>div,.editorColumns>div,.sourceInputs,.actionInputs) { min-width: 0 }
  & .subscription { padding: 18px 0 }
  & .subscription:first-child { padding-top: 4px }
  & .subscription + .subscription { border-top: 1px solid var(--line) }
  & .subscription.current > .ruleTop strong { color: var(--accent) }
  & .ruleTop strong { font-size: 1.1em; letter-spacing: -.015em; font-weight: 600 }
  & .ruleContext { margin-top: 5px; gap: 3px 10px }
  & .subscription > .actions { margin: 9px 0 0 -5px; gap: 2px }
  & .subscription > .actions button { background: transparent; font-size: .88em; color: var(--muted); padding: 4px 6px }
  & .subscription > .actions .active { color: var(--ink); font-weight: 600; text-decoration: underline; text-underline-offset: 4px }
  & .subscription > .actions button:hover:enabled { color: var(--ink); background: var(--hover) }
  & .subscription > .actions .op-delete { margin-inline-start: auto }
  & .subscription > .actions .op-delete:hover:enabled, & .dangerBtn { color: var(--danger) }
  & .historyPane { align-self: start; padding: 16px 18px; border-radius: 12px; background: var(--surface) }
  & .historyHeading h4 { font-size: 1.23em; line-height: 1.3; letter-spacing: -.02em }
  & .historyHeading small { display: block; margin-top: 3px }
  & .historyPane form { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 6px; margin: 14px 0 }
  & .searchEntry { min-width: 0; display: flex; align-items: center; padding-inline-end: 3px; background: var(--paper); border-radius: 7px }
  & .searchEntry input { flex: 1; width: 0; background: transparent }
  & .searchEntry button { padding: 4px 7px; font-size: .85em; background: transparent; color: var(--muted) }
  & .historyPane form select { max-width: 10em; background-color: var(--paper) }
  & .receiptList { list-style: none; padding: 0 }
  & .receiptList li { padding: 11px 0; border-top: 1px solid var(--line) }
  & .receiptList li:last-child { padding-bottom: 0 }
  & .receivedAt { font-variant-numeric: tabular-nums }
  & .receiptMeta, & .receiptOutcome { gap: 3px 9px }
  & .receiptDetail > summary { margin-top: 4px; font-weight: 550; font-size: 1em }
  & .receiptBody { margin-top: 8px; padding: 12px; border-radius: 8px; background: var(--paper) }
  & .receiptBody .techDetails { margin-top: 8px }
  & .pill { color: var(--muted); font-size: inherit }
  & .pill.ok { color: var(--ok) }
  & .pill.warn { color: var(--warn) }
  & .pill.danger { color: var(--danger) }
  & .pill.accent { color: var(--accent) }
  & .pill + .pill::before { content: '·'; margin-inline-end: .5em; color: var(--muted) }

  & details > summary { display: flex; align-items: baseline; gap: 8px; cursor: pointer; list-style: none; padding-block: 4px }
  & summary::-webkit-details-marker { display: none }
  & details > summary::after {
    content: ''; flex: none; align-self: center; margin-inline: auto 3px;
    width: 6px; height: 6px; border: solid var(--muted); border-width: 0 1.5px 1.5px 0;
    transform: rotate(45deg) translate(-1px,-1px);
  }
  & details[open] > summary::after { transform: rotate(225deg) }
  & details.editor { padding: 10px 0; border-top: 1px solid var(--line) }
  & details.editor[open] > summary { margin-bottom: 10px }
  & > details.editor > summary { font-weight: 550 }
  & .route { padding: 9px 0 }
  & .formBody { padding: 0; border: 0; min-width: 0 }
  & .ruleEditor { margin: 0 0 20px; width: 100% }
  & .subscription > .ruleEditor { margin: 15px 0 0; border-top: 1px solid var(--line); padding-top: 15px }
  & .ruleEditor > .heading h4 { font-size: 1.25em; letter-spacing: -.02em }
  & .ruleEditor > .heading button, & .editorFooter button:first-child { background: transparent; color: var(--muted) }
  & .editorColumns > div { display: grid; align-items: start; gap: 12px; padding: 19px 0 }
  & .editorColumns > div + div { border-top: 1px solid var(--line) }
  & .editorColumns h5 { margin-top: 2px; font-size: 1.05em }
  & .sourceInputs, & .actionInputs { display: grid; gap: 10px 16px; align-items: start }
  & .sourceInputs > *, & .actionInputs > * { min-width: 0 }
  & .fields { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,200px),1fr)); gap: 10px 16px; margin: 12px 0 }
  & .sourceInputs > .fields { display: contents }
  & .actionInputs > .fields { margin: 0 }
  & .fields:empty { display: none }
  & :is(.sourceInputs,.actionInputs) :is(label,legend,.fieldHeading) { font-size: .95em }
  & .fieldHeading label { font-size: inherit }
  & .fieldHeading { gap: 3px 10px }
  & .sandboxField, & .presetField { display: grid; gap: 5px }
  & .sandboxField small { line-height: 1.45 }
  & .actionInputs legend { margin-bottom: 5px; padding: 0 }
  & .segmented { display: inline-flex; justify-self: start; align-items: stretch; max-width: 100%; gap: 2px; padding: 3px; border-radius: 8px; background: var(--surface) }
  & .segmented label { position: relative; display: grid; place-items: center; cursor: pointer; padding: 4px 10px; border-radius: 5px; color: var(--muted) }
  & .segmented label:has(:checked) { background: var(--paper); color: var(--ink); font-weight: 600; box-shadow: 0 1px 3px #0002 }
  & .segmented input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: inherit }
  & .segmented label:has(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 1px }
  & .filterNote { font-size: .9em; color: var(--muted) }
  & .filterNote code { margin-inline-start: 4px; color: var(--ink) }
  & .summaryMeta { margin-inline-start: auto; text-align: end; font-size: .84em; font-weight: 400 }
  & summary:has(.summaryMeta)::after { margin-inline-start: 2px }
  & .editorFooter { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px }
  & :is(.callout,.diagnostic,.notice) { font-size: .93em; margin: 8px 0 }
  & :is(.callout,.diagnostic).info { color: var(--muted) }
  & :is(.callout,.diagnostic).danger, & .connStatus.is-error, & [role=alert] { color: var(--danger) }
  & .diagnostic[role=group] { border-top: 1px solid var(--line); padding-top: 10px }
  & .diagnostic p { margin: 3px 0 }
  & pre { max-height: 16rem; max-width: 100%; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--surface); border-radius: 7px; padding: 10px }
  & :is(code,pre) { font-size: .9em }
  & dl { display: grid; grid-template-columns: fit-content(45%) minmax(0,1fr); gap: 4px 10px; margin: 8px 0 }
  & dt { color: var(--muted) }
  & dd { margin: 0 }
}
@container (min-width: 44rem) {
  .mcp-events .ruleDesk.split { grid-template-columns: minmax(0,.96fr) minmax(0,1.04fr); column-gap: 30px }
  .mcp-events .editorColumns > div { grid-template-columns: minmax(7rem,.26fr) minmax(0,1fr); gap: 24px }
  .mcp-events .sourceInputs { grid-template-columns: repeat(2,minmax(0,1fr)) }
  .mcp-events .sourceInputs > :not(.fields) { grid-column: 1/-1 }
}
@container (max-width: 26rem) {
  .mcp-events .pageHeading { gap: 8px }
  .mcp-events .pageHeading h3 { font-size: 1.4em }
  .mcp-events .pageHeading .actions { gap: 2px }
  .mcp-events .pageHeading .actions { margin-inline-start: auto }
  .mcp-events .op-add { padding-inline: 9px }
  .mcp-events .subscription > .actions button { padding: 4px; white-space: nowrap }
  .mcp-events .historyPane { padding: 14px 10px }
  .mcp-events .historyPane form { grid-template-columns: minmax(0,1fr) minmax(0,auto) }
  .mcp-events .historyPane form select { max-width: 8.5em }
  .mcp-events .segmented label { padding: 4px 7px }
}
@media (forced-colors: active) {
  .mcp-events :is(button,input,select,textarea), .mcp-events .segmented label:has(:checked) { outline: 1px solid ButtonText }
  .mcp-events :focus-visible { outline: 2px solid Highlight }
}
`;

return {name:'dsh-mcp-events-settings',inject:['slots','locale','remote'],async apply(ctx){
  ctx.effect(()=>ctx.locale.register('mcpEvents',{en:dict(0),zh:dict(1)}),'MCP Events locales');
  const navigate=id=>openReceiptSession(ctx,id);
  const remote=ctx.get('remote');await remote.$mount({package:'dsh-mcp-events',descriptors});
  const mounted=ctx.get('remote.mcpEventsControl')??ctx.get('remote.dsh-mcp-events');
  const api=mounted && Object.fromEntries(descriptors.map(({method})=>[method,method==='watchCatalog'?((id,signal)=>mounted.watchCatalog(id,signal)):async (...args)=>{
    const response=await mounted[method](...args);
    if (!response?.ok) throw Error(response?.error?.message??'Operator request failed');
    return response.value;
  }]));
  ctx.effect(()=>{const style=document.createElement('style');style.textContent=css;document.head.append(style);return()=>style.remove();},'MCP Events styles');
  ctx.slots.inject('plugins.row.config',function*(){yield ctx.slots.register({name:'plugins.row.config',key:'dsh-mcp-events#mcp-events',locale:'mcpEvents'},
    props=>props.view==='summary'?props.t('summary'):h(Page,{...props,api,navigate}));});
}};
