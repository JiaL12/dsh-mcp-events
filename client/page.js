const React = require('react');
const h = React.createElement;
const {useState,useEffect} = React;
const words = {
  pruned:['Payload removed by retention policy','已按保留策略清理事件内容'],
  advanced:['Advanced scheduling','高级调度'],by:['Correlation field (mapped name)','关联字段（映射后的名称）'],merge:['Merge matching events','合并关联事件'],debounce:['Quiet window (ms)','去抖窗口（毫秒）'],priority:['Priority (0–9)','优先级（0–9）'],expiry:['Expire after receipt (ms, 0 disables)','收件后过期（毫秒，0 为关闭）'],
  customMapping:['Choose mapped fields','自选映射字段'],mapping:['Fields for the Agent','传给 Agent 的字段'],sample:['Sample event data (JSON)','样本事件数据（JSON）'],preview:['Preview selected data','预览投递数据'],condition:['Filter field','过滤字段'],operand:['Comparison value (JSON)','比较值（JSON）'],alias:['Output name','映射名称'],arguments:['Subscription parameters','订阅参数'],summary:['Discover external events and route them to a Session.','发现外部事件并投递至指定会话。'],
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
  maxWakes:['Wake budget (1–100, blank for unlimited)','唤醒次数上限（1–100，留空为不限）'],budgetHelp:['To admit queued work, pause this subscription, increase its finite wake budget, save and resume.','若需继续处理积压事件，请暂停订阅，调高有限唤醒次数上限，保存后恢复。'],usedBy:['Used by subscriptions','使用此连接的订阅'],clearFilters:['Clear filters','清除筛选'],reloadHistory:['Reload history','重新读取历史'],
  unknownHelp:['Check the destination Session for this delivery ID and verify any external action before starting another task.','请在目标会话中核对本次投递 ID 和已有工具操作，确认外部结果后再决定是否发起新任务。'],
  edit:['Edit','编辑'],duplicate:['Duplicate','复制'],drop:['Remove','移除'],duplicateId:['This ID is already in use.','此 ID 已被使用。'],
  editHint:['Pause and drain the subscription before changing task rules. Duplicate it for a different source or destination.','修改任务规则前请先暂停并完成队列中的任务。更换来源或目标时请复制订阅。'],
  connectionInUse:['Subscriptions use this connection. Create another connection to change the source.','有订阅正在使用此连接。更换来源时请新建连接。'],
  addConnection:['Add connection','添加连接'],testConnection:['Test connection','测试连接'],eventTypes:['events','个事件类型'],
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
for(const [key,labels] of Object.entries(presetInfo)){
  words['preset-'+key]=labels.slice(0,2);
  words['upstream-'+key]=labels.slice(2);
}
const dict = i=>Object.fromEntries(Object.entries(words).map(([key,value])=>[key,value[i]]));
const css = `
.mcp-events {color:inherit;font:inherit;max-width:60rem;line-height:1.55;min-width:0}
.mcp-events section,.mcp-events details.editor {border-top:1px solid var(--dsw-alias-border-l2,color-mix(in srgb,currentColor 16%,transparent));padding:14px 0}
.mcp-events h4,.mcp-events summary{font-size:1em;font-weight:600;margin:0 0 8px}.mcp-events summary{cursor:pointer}
.mcp-events .route,.mcp-events .heading,.mcp-events .actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.mcp-events .heading,.mcp-events .route{justify-content:space-between}.mcp-events .route{padding:7px 0}
.mcp-events button,.mcp-events input,.mcp-events select,.mcp-events textarea{font:inherit;color:inherit;border-radius:5px;border:1px solid color-mix(in srgb,currentColor 25%,transparent);background:var(--dsw-alias-bg-base,Canvas);color-scheme:inherit;padding:5px 9px}
.mcp-events button{cursor:pointer;background:transparent}.mcp-events button:disabled{cursor:default;opacity:.5}
.mcp-events .routeName{padding:3px 0;border:0;background:transparent;font-weight:540}.mcp-events .chosen{font-weight:650;color:var(--dsw-alias-brand-primary,inherit)}
.mcp-events .routeMeta{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:2px;color:var(--dsw-alias-label-secondary,inherit);font-size:.88em}
.mcp-events .signal{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary,GrayText)}.mcp-events .signal.polling{background:var(--dsw-alias-brand-primary,Highlight)}
.mcp-events .signal.blocked,.mcp-events .signal.backoff{background:var(--dsw-alias-label-secondary,GrayText)}
.mcp-events button:hover:enabled{background:var(--dsw-alias-interactive-bg-hover,transparent)}.mcp-events :focus-visible{outline:2px solid var(--dsw-alias-brand-primary,Highlight);outline-offset:2px}
.mcp-events .route{min-height:40px}.mcp-events td:first-child{font-variant-numeric:tabular-nums;white-space:nowrap}.mcp-events th{font-weight:500;color:var(--dsw-alias-label-secondary,inherit)}
.mcp-events .fields{margin:12px 0}.mcp-events .fields input,.mcp-events .fields select{min-width:0}.mcp-events summary{padding:3px 0}.mcp-events .muted,.mcp-events small{opacity:.72}
.mcp-events table{width:100%;border-collapse:collapse;font-size:.92em}.mcp-events th,.mcp-events td{text-align:left;padding:6px 5px;vertical-align:top;border-bottom:1px solid color-mix(in srgb,currentColor 13%,transparent)}
.mcp-events .scroll{overflow:auto}.mcp-events .fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,195px),1fr));gap:8px 12px}
.mcp-events label{display:flex;flex-direction:column;gap:3px}.mcp-events label.check{flex-direction:row;align-items:center}.mcp-events label.check input{width:auto}
.mcp-events .notice{overflow-wrap:anywhere}.mcp-events .actions{margin:10px 0}.mcp-events code{font-size:.9em;overflow-wrap:anywhere} 
.mcp-events pre{max-height:16rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--dsw-alias-bg-base,Canvas);padding:.55rem;font-size:.85em}
.mcp-events .formBody{border:0;min-width:0;padding:0;margin:0}.mcp-events textarea{resize:vertical;max-width:100%;box-sizing:border-box}
.mcp-events dl{display:grid;grid-template-columns:max-content minmax(8rem,1fr);gap:.2rem .6rem;margin:.5rem 0}.mcp-events dt{color:var(--dsw-alias-label-secondary,GrayText)}.mcp-events dd{margin:0;overflow-wrap:anywhere}
.mcp-events .diagnostic{border-inline-start:2px solid var(--dsw-alias-border-l2,GrayText);padding-inline-start:.65rem}.mcp-events .diagnostic p{margin:0}.mcp-events fieldset:disabled{opacity:.7}
`;

return {name:'dsh-mcp-events-settings',inject:['slots','locale','remote'],async apply(ctx){
  ctx.effect(()=>ctx.locale.register('mcpEvents',{en:dict(0),zh:dict(1)}),'MCP Events locales');
  const remote=ctx.get('remote');await remote.$mount({package:'dsh-mcp-events',descriptors});
  const mounted=ctx.get('remote.mcpEventsControl')??ctx.get('remote.dsh-mcp-events');
  const api=mounted && Object.fromEntries(descriptors.map(({method})=>[method,async (...args)=>{
    const response=await mounted[method](...args);
    if (!response?.ok) throw Error(response?.error?.message??'Operator request failed');
    return response.value;
  }]));
  ctx.effect(()=>{const style=document.createElement('style');style.textContent=css;document.head.append(style);return()=>style.remove();},'MCP Events styles');
  ctx.slots.inject('plugins.row.config',function*(){yield ctx.slots.register({name:'plugins.row.config',key:'dsh-mcp-events#mcp-events',locale:'mcpEvents'},
    props=>props.view==='summary'?props.t('summary'):h(Page,{...props,api}));});
}};
