window.__ModuleLoader__.load({id:"dsh-mcp-events",factory(require){
// Kept in the browser bundle by scripts/build-client.mjs.
const codec = (name,parse) => ({mode:'strict',typeSymbol:'dsh-mcp-events#'+name,create:()=>({parse})});
const identifier = codec('Identifier',value=>{
  if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(value)) throw Error('Invalid identifier');
  return value;
});
const descriptors = ['snapshot','pause','resume','discover','describe','validateRoute','validateConnection'].map(method=>({
  id:'dsh-mcp-events#mcpEventsControl/'+method, service:'mcpEventsControl',namespace:'mcpEventsControl',method,
  invocation:{kind:'direct'},result:codec('Result',value=>value),
  parameters:method==='snapshot'?[]:[{name:'id',wire:'id',source:'json',codec:method.startsWith('validate')?codec('Draft',v=>{if(!v || typeof v!=='object' || Array.isArray(v) || JSON.stringify(v).length>16000)throw Error('Invalid draft');return v;}):identifier}],
}));


const repositoryName = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

function issuePolicy(value, args) {
  if (!value || typeof value.repository !== 'string' || !repositoryName.test(value.repository)) throw new Error('Issue route requires one exact owner/repo');
  const repository = value.repository.toLowerCase();
  if (args.repository?.toLowerCase?.() !== repository || args.actions?.length !== 1 || args.actions[0] !== 'opened') throw new Error('Poll filter must match the authorized repo and opened action');
  const labels = value.labels ?? [];
  if (!Array.isArray(labels) || labels.length > 30 || labels.some(label => typeof label !== 'string' || !/^[a-z0-9-]{1,32}$/.test(label))) throw new Error('Issue labels must be an explicit list of simple slugs');
  return {repository, labels:[...new Set(labels)].sort()};
}

function projectIssue(payload, policy) {
  if (!payload || payload.event !== 'issues' || payload.action !== 'opened' || payload.repository !== policy.repository || !Number.isSafeInteger(payload.number) || payload.number < 1) return null;
  return {repository:policy.repository, action:'opened', number:payload.number,
    labels:policy.labels.filter(label => Array.isArray(payload.labels) && payload.labels.includes(label))};
}




// Called with a local policy; the occurrence supplies data only.
function selectedData(route,descriptor,data) {
  const issue = route.issue && projectIssue(data,route.issue);
  if (route.issue && !issue) return {rejection:'issue-policy'};
  if (route.projection) return project(descriptor.payloadSchema,route.projection,data);
  return {data:issue??{}};
}


// Shared by the Poll worker and the native preview. A schema never grants field access.
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const scalar = v => ['string','boolean','number'].includes(typeof v) && (typeof v!=='number'||Number.isFinite(v));
const keyOK = k => typeof k==='string' && /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(k) && !Object.hasOwn(Object.prototype,k) && k!=='prototype';
const types=['object','array','string','integer','number','boolean','null'];
const keywords=new Set(['type','properties','required','additionalProperties','items','enum','const','minimum','maximum','minLength','maxLength','minItems','maxItems','title','description','examples','default','$schema','x-mcp-header','$comment','format','readOnly','writeOnly','deprecated']);
function primaryType(s){
  if(!Array.isArray(s.type))return s.type;
  return s.type.length===2 && s.type.includes('null') ? s.type.find(x=>x!=='null') : undefined;
}
function inspectSchema(root) {
  let count=0;
  function visit(s,depth) {
    if(!object(s)||depth>8||++count>160||!types.includes(primaryType(s))||Object.keys(s).some(k=>!keywords.has(k))) throw Error('unsupported-schema');
    if(s.enum && (!Array.isArray(s.enum)||s.enum.length>100||s.enum.some(v=>!scalar(v)&&v!==null)))throw Error('unsupported-enum');
    if(Object.hasOwn(s,'const')&&!scalar(s.const)&&s.const!==null)throw Error('unsupported-const');
    if(s.required!==undefined&&(!Array.isArray(s.required)||s.required.some(k=>!keyOK(k))))throw Error('invalid-required');
    if(s.additionalProperties!==undefined&&typeof s.additionalProperties!=='boolean')throw Error('unsupported-additional-properties');
    for(const k of ['minimum','maximum','minItems','maxItems','minLength','maxLength'])if(k in s&&(!Number.isFinite(s[k])||(!['minimum','maximum'].includes(k)&&(!Number.isSafeInteger(s[k])||s[k]<0))))throw Error('invalid-bound');
    if(s.properties!==undefined&&!object(s.properties))throw Error('invalid-properties');
    for(const [k,v] of Object.entries(s.properties??{})){if(!keyOK(k))throw Error('unsupported-property');visit(v,depth+1);}
    if(primaryType(s)==='array')visit(s.items,depth+1);
  }
  visit(root,0);
}
function matchesSchema(s,v) {
  if(s.enum&&!s.enum.includes(v)||Object.hasOwn(s,'const')&&v!==s.const)return false;
  if(v===null && Array.isArray(s.type)&&s.type.includes('null'))return true;
  switch(primaryType(s)){
    case 'object': return object(v)&&(s.required??[]).every(k=>Object.hasOwn(v,k))&&Object.entries(v).every(([k,x])=>keyOK(k)&&(Object.hasOwn(s.properties??{},k)?matchesSchema(s.properties[k],x):s.additionalProperties!==false));
    case 'array': return Array.isArray(v)&&v.length<=(s.maxItems??Infinity)&&v.length>=(s.minItems??0)&&v.every(x=>matchesSchema(s.items,x));
    case 'string': return typeof v==='string'&&[...v].length>=(s.minLength??0)&&[...v].length<=(s.maxLength??Infinity);
    case 'integer': case 'number': return Number.isFinite(v)&&(primaryType(s)!=='integer'||Number.isSafeInteger(v))&&v>=(s.minimum??-Infinity)&&v<=(s.maximum??Infinity);
    case 'null': return v===null;
    default:return primaryType(s)==='boolean'&&typeof v==='boolean';
  }
}
function leaves(s,prefix=''){
  return Object.entries(s.properties??{}).flatMap(([key,field])=>{
    const path=prefix?prefix+'.'+key:key;
    return primaryType(field)==='object'?leaves(field,path):[{path,type:primaryType(field),field}];
  });
}
function projectionPolicy(p){
  if(!object(p)||!object(p.fields)||Object.keys(p.fields).length>24||!Array.isArray(p.where??[])||(p.where??[]).length>12)throw Error('invalid-projection');
  const pathOK=x=>typeof x==='string'&&x.split('.').length<=8&&x.split('.').every(keyOK);
  for(const [alias,path] of Object.entries(p.fields))if(!keyOK(alias)||!pathOK(path))throw Error('invalid-field');
  for(const c of p.where??[])if(!object(c)||!pathOK(c.path)||!['eq','gte','lte'].includes(c.op)||!scalar(c.value)||typeof c.value==='string'&&c.value.length>512)throw Error('invalid-filter');
  return {fields:{...p.fields},where:(p.where??[]).map(({path,op,value})=>({path,op,value}))};
}
function bindPolicy(s,p){
  inspectSchema(s);
  const fields=new Map(leaves(s).map(x=>[x.path,x]));
  for(const path of Object.values(p.fields))if(!fields.has(path)||!['integer','number','boolean','string'].includes(fields.get(path).type))throw Error('unknown-or-nonscalar-field');
  for(const c of p.where){const field=fields.get(c.path);if(!field||!matchesSchema(field.field,c.value)||(c.op!=='eq'&&!['integer','number'].includes(field.type)))throw Error('filter-type-mismatch');}
}
function project(s,p,data){
  if(!matchesSchema(s,data))return {rejection:'invalid-payload'};
  const get=path=>path.split('.').reduce((v,k)=>object(v)&&Object.hasOwn(v,k)?v[k]:undefined,data);
  for(const c of p.where){const v=get(c.path);if(v==null||!(c.op==='eq'?v===c.value:c.op==='gte'?v>=c.value:v<=c.value))return {rejection:'filtered'};}
  const fields={};
  for(const [alias,path] of Object.entries(p.fields)){const v=get(path);if(v===undefined)continue;if(v===null){fields[alias]=null;continue;}if(!scalar(v)||typeof v==='string'&&(v.length>1024||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)))return {rejection:'unsafe-field'};fields[alias]=v;}
  return JSON.stringify(fields).length<=8192?{data:fields}:{rejection:'projection-too-large'};
}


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
const dict = i=>Object.fromEntries(Object.entries(words).map(([key,value])=>[key,value[i]]));
const css = `
.mcp-events {color:inherit;font:inherit;max-width:60rem;line-height:1.55}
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
`;

function TransportSettings({route,modes,t,apply,busy}) {
  const [mode,setMode]=useState(route.transport??'auto');
  const [hook,setHook]=useState(route.webhook??{});
  return h('details',{className:'editor'},h('summary',null,t('transport')),
    h('select',{'aria-label':t('transport'),value:mode,onChange:e=>setMode(e.target.value)},
      ...['auto',...new Set([...(modes??[]),...(route.transport && route.transport!=='auto'?[route.transport]:[])])].map(m=>h('option',{key:m},m))),
    mode==='webhook'?h('div',{className:'fields'},...Object.entries({url:'callback',port:'port',path:'path',secretRef:'secretRef'}).map(([key,label])=>
      h('label',{key},t(label),h('input',{value:hook[key]??'',onChange:e=>setHook({...hook,[key]:key==='port'?Number(e.target.value):e.target.value})})))):null,
    h('button',{type:'button',disabled:busy,onClick:()=>apply({...route,transport:mode,...(mode==='webhook'?{webhook:hook}:{})})},t('saveMode')));
}

function Page({form,t,api}) {
  const [rows,setRows]=useState([]),[picked,pick]=useState(''),[busy,setBusy]=useState(false);
  const [error,fail]=useState(''),[notice,tell]=useState(''),[epoch,refresh]=useState(0);
  const [draft,edit]=useState({}),[source,editSource]=useState({}),[catalog,setCatalog]=useState(null);
  const [base,setBase]=useState(null),[remove,setRemove]=useState('');
  const state=form?.state, value=state?.value??{},connections=value.connections??[],routes=value.subscriptions??[];
  const ready=state?.status==='ready' && state.writable!==false;
  useEffect(()=>{
    let active=true,timer;
    async function read(){try{if(!api)throw Error(t('offline'));const list=await api.snapshot();if(active){setRows(list);fail('');}}
      catch(e){if(active)fail(String(e.message??e));}finally{if(active)timer=setTimeout(read,3500);}}
    read();return ()=>{active=false;clearTimeout(timer);};
  },[api,epoch]);
  function change(update){if(base===null)setBase({revision:state?.revision,value});update();}
  function field(key,label,obj,set,props={}){return h('label',{key},t(label),h('input',{...props,value:obj[key]??'',onChange:e=>change(()=>set({...obj,[key]:e.target.value}))}));}
  function check(key){return h('label',{className:'check'},h('input',{type:'checkbox',checked:!!draft[key],onChange:e=>change(()=>edit({...draft,[key]:e.target.checked}))}),t(key));}
  function button(label,fn,disabled=false,attrs={}){return h('button',{type:'button',disabled:disabled||busy,onClick:fn,...attrs},t(label));}
  const label=key=>key && words[key]?t(key):String(key??t('none'));
  async function act(fn){if(busy)return;setBusy(true);tell('');try{await fn();refresh(x=>x+1);}catch(e){tell(String(e.message??e));}finally{setBusy(false);}}
  function save(key,list){return form.mutate([{op:'set',path:[key],value:list}],base?.revision??state.revision).then(ok=>{
    if(!ok)throw Error(t('stale'));setBase(null);tell(t('ok'));
  });}
  const selected=rows.find(r=>r.id===picked)??rows[0];
  const cid=draft.connection??connections[0]?.id??'';
  const resetCatalog=id=>{edit({...draft,connection:id,event:''});setCatalog(null);};
  async function discovery(){if(!cid)throw Error(t('noSource'));const entries=await api.describe(cid);setCatalog(entries);edit({...draft,connection:cid,event:entries[0]?.name??'',fields:{},params:{},cond:'',sample:''});if(!entries.length)tell(t('noEvents'));}
  const schema=catalog?.find(e=>e.name===draft.event);
  const generic=schema && (draft.event!=='github.issues'||draft.customMapping);
  const outputs=generic&&!schema.unsupported?leaves(schema.payloadSchema).filter(f=>!['array','null'].includes(f.type)):[];
  const correlationFields=generic ? [...new Set(Object.values(draft.fields??{}).filter(Boolean))] :
    draft.event==='github.issues'?['repository','number','action']:[];
  const by=correlationFields.includes(draft.by)?draft.by:'';
  function policy(){
    const fields=Object.fromEntries(Object.entries(draft.fields??{}).map(([path,alias])=>[alias,path]));
    if(Object.keys(fields).length!==Object.keys(draft.fields??{}).length)throw Error('Duplicate output name');
    return projectionPolicy({fields,where:draft.cond?[{path:draft.cond,op:draft.op??'eq',value:JSON.parse(draft.operand)}]:[]});
  }
  function parameters(){
    const args={};
    for(const {path,type} of leaves(schema.inputSchema)){
      const raw=draft.params?.[path];if(raw===undefined||raw==='')continue;
      const keys=path.split('.');let parent=args;for(const k of keys.slice(0,-1))parent=parent[k]??={};
      parent[keys.at(-1)]=type==='string'?raw:JSON.parse(raw);
    }
    if(!matchesSchema(schema.inputSchema,args))throw Error('invalid-arguments');return args;
  }
  const update=patch=>change(()=>edit({...draft,...patch}));
  function genericForm(){
    if(!generic)return null;
    if(schema.unsupported)return h('p',{role:'alert'},schema.unsupported);
    return h('div',null,draft.event!=='github.issues'?h('h4',null,t('arguments')):null,
      ...(draft.event==='github.issues'?[]:leaves(schema.inputSchema)).map(({path,type,field})=>h('label',{key:path},path+' · '+type,
        h('input',{value:draft.params?.[path]??'',placeholder:field.enum?.join(' | '),onChange:e=>update({params:{...draft.params,[path]:e.target.value}})}))),
      h('h4',null,t('mapping')),...outputs.map(({path})=>h('div',{key:path,className:'actions'},
        h('label',{className:'check'},h('input',{type:'checkbox',checked:Object.hasOwn(draft.fields??{},path),onChange:e=>{const next={...draft.fields};if(e.target.checked)next[path]=path.split('.').join('_');else delete next[path];update({fields:next});}}),path),
        Object.hasOwn(draft.fields??{},path)?h('input',{'aria-label':t('alias'),value:draft.fields[path],onChange:e=>update({fields:{...draft.fields,[path]:e.target.value}})}):null)),
      h('label',null,t('condition'),h('select',{value:draft.cond??'',onChange:e=>update({cond:e.target.value})},h('option',{value:''},'—'),...outputs.map(f=>h('option',{key:f.path},f.path)))),
      draft.cond?h('div',{className:'actions'},h('select',{value:draft.op??'eq',onChange:e=>update({op:e.target.value})},...['eq','gte','lte'].map(k=>h('option',{key:k},k))),field('operand','operand',draft,edit)):null,
      previewForm());
  }
  function previewForm(){
    const preview=()=>{
      const rule={};
      if(draft.event==='github.issues')rule.issue=issuePolicy({repository:draft.project},{repository:draft.project,actions:['opened']});
      if(generic){rule.projection=policy();bindPolicy(schema.payloadSchema,rule.projection);}
      tell(JSON.stringify(selectedData(rule,schema,JSON.parse(draft.sample))));
    };
    return h('div',null,field('sample','sample',draft,edit),button('preview',()=>act(preview)));
  }
  async function addRoute(){
    const route={id:draft.id,connection:cid,event:draft.event,workspace:draft.workspace,sessionId:draft.session,
      sandboxMode:draft.mode??'read-only',wake:!!draft.wake,createSession:!!draft.create};
    if(!route.id||!route.workspace||!route.sessionId||!route.event)throw Error(t('newConfig'));
    if(routes.some(r=>r.id===route.id))throw Error('Duplicate subscription ID');
    if(by||draft.merge||Number(draft.priority)||Number(draft.expiry))route.schedule={
      ...(by?{by}:{}),merge:!!draft.merge,debounceMs:draft.merge?Number(draft.debounce):0,
      priority:Number(draft.priority||0),expiresMs:Number(draft.expiry||0)};
    route.transport=draft.transport??'auto';
    if(route.transport==='webhook')route.webhook={url:draft.callback,port:Number(draft.port),...(draft.path?{path:draft.path}:{}),secretRef:draft.secretRef};
    if(route.wake)route.instruction=draft.template;
    if(draft.event==='github.issues'&&draft.project){route.arguments={repository:draft.project,actions:['opened']};route.issue={repository:draft.project};}
    if(generic){if(schema.unsupported)throw Error(schema.unsupported);if(!route.issue)route.arguments=parameters();route.projection=policy();bindPolicy(schema.payloadSchema,route.projection);}
    else if(draft.filter)route.arguments=JSON.parse(draft.filter);
    if(draft.filename)route.verify={file:draft.filename,contains:draft.contains};
    await api.validateRoute(route);
    await save('subscriptions',[...routes,route]);edit({});setCatalog(null);pick(route.id);
  }
  return h('div',{className:'mcp-events'},
    h('section',null,h('div',{className:'heading'},h('h4',null,t('subscriptions')),button('refresh',()=>refresh(x=>x+1))),
      rows.length===0?h('p',{className:'muted'},t('noRoutes')):rows.map(row=>h('div',{className:'route',key:row.id},
        h('div',null,h('button',{className:row===selected?'routeName chosen':'routeName','aria-pressed':row===selected,onClick:()=>pick(row.id)},row.id),h('div',{className:'routeMeta'},h('i',{className:'signal '+row.status,'aria-hidden':true}),label(row.status),row.transport?' · '+row.transport:'',' · ',row.sessionId,row.gaps?' · '+t('gap')+' '+row.gaps:'',row.possibleGaps?' · '+t('possibleGap')+' '+row.possibleGaps:'',row.activation?' · '+label(row.activation):'',row.lastError?' · '+row.lastError:'',row.waiting?' · '+label(row.waiting):'')),
        button(['blocked','cancelled'].includes(row.status)?'resume':'pause',()=>act(async()=>{const ok=await api[['blocked','cancelled'].includes(row.status)?'resume':'pause'](row.id);if(!ok)throw Error(t('stale'));}))))),
    selected && routes.some(r=>r.id===selected.id)?h(TransportSettings,{key:selected.id,route:routes.find(r=>r.id===selected.id),modes:selected.availableModes,t,busy:busy||!ready||base!==null,
      apply:route=>act(async()=>{await api.validateRoute(route);await save('subscriptions',routes.map(r=>r.id===route.id?route:r));})}):null,
    h('section',null,h('h4',null,t('history'),selected?' · '+selected.id:''),selected?.recent?.length?h('div',{className:'scroll'},h('table',null,
      h('thead',null,h('tr',null,...['received','identity','delivery','task','result','reason'].map(k=>h('th',{key:k},t(k))))),
      h('tbody',null,...[...selected.recent].reverse().map(row=>h('tr',{key:row.key},h('td',{title:row.key},new Date(row.received_at).toLocaleString()),h('td',{title:row.key},h('details',null,h('summary',null,row.issue_number?'#'+row.issue_number:row.key.slice(0,10)),row.mapped_data==='null'?h('small',null,t('pruned')):null,h('pre',null,JSON.stringify(row.batch_id?{fields:JSON.parse(row.mapped_data),batch:row.batch_id,correlation:row.correlation?JSON.parse(row.correlation):null,sourceTime:row.source_at}:JSON.parse(row.mapped_data??'{}'),null,2)))),
        h('td',null,label(row.reason==='observe-only'?'observe-only':row.reason==='handoff-unconfirmed'?'unknown':row.state)),h('td',null,label(row.task)),h('td',{title:row.hash??''},label(row.verification)),h('td',null,[label(row.reason??row.task_reason),...(row.held && row.task!=='tracking'?[t('awaiting-idle')]:[])].join(' · '))))))):h('p',{className:'muted'},t('noHistory'))),
    h('details',{className:'editor'},h('summary',null,t('sourceSetup')),
      ...connections.map(c=>h('div',{key:c.id},h('strong',null,c.id),' · ',h('code',null,c.endpoint))),
      h('div',{className:'fields'},field('id','cid',source,editSource),field('endpoint','endpoint',source,editSource),field('bearerRef','credential',source,editSource)),
      h('div',{className:'actions'},button('saveConnection',()=>act(async()=>{
        if(!source.id||!source.endpoint||connections.some(c=>c.id===source.id))throw Error('Invalid or duplicate connection ID');
        const entry={id:source.id,endpoint:source.endpoint,...(source.bearerRef?{bearerRef:source.bearerRef}:{})};
        await api.validateConnection(entry);await save('connections',[...connections,entry]);editSource({});}),!ready||!api))),
    h('details',{className:'editor'},h('summary',null,t('newConfig')),
      h('div',{className:'actions'},h('label',null,t('connection'),h('select',{value:cid,onChange:e=>change(()=>resetCatalog(e.target.value))},
        ...connections.map(c=>h('option',{key:c.id,value:c.id},c.id)))),button('discover',()=>act(discovery),!cid||!api)),
      h('div',{className:'fields'},h('label',null,t('event'),h('select',{value:draft.event??'',onChange:e=>change(()=>edit({...draft,event:e.target.value,transport:'auto',fields:{},params:{},cond:'',sample:''}))},
        h('option',{value:''},t('select')),...(catalog??[]).map(n=>h('option',{key:n.name,value:n.name},n.name)))),
        field('id','id',draft,edit),field('workspace','workspace',draft,edit),field('session','session',draft,edit),
        schema?h('label',null,t('transport'),h('select',{value:draft.transport??'auto',onChange:e=>update({transport:e.target.value})},...['auto',...(schema.delivery??[])].map(m=>h('option',{key:m},m)))):null,
        draft.transport==='webhook'?h('div',null,...['callback','port','path','secretRef'].map(k=>field(k,k,draft,edit))):null,
        draft.event==='github.issues'?field('project','project',draft,edit):null,
        h('label',null,t('mode'),h('select',{value:draft.mode??'read-only',onChange:e=>change(()=>edit({...draft,mode:e.target.value}))},...['read-only','workspace-write'].map(m=>h('option',{key:m},m)))),
        check('wake'),check('create'),draft.wake?field('template','template',draft,edit):null,
        field('filename','filename',draft,edit),draft.filename?field('contains','contains',draft,edit):null),
      h('details',{className:'editor'},h('summary',null,t('advanced')),h('label',null,t('by'),
        h('select',{value:by,onChange:e=>update({by:e.target.value})},h('option',{value:''},t('select')),
          ...correlationFields.map(name=>h('option',{key:name,value:name},name)))),check('merge'),
        draft.merge?field('debounce','debounce',draft,edit,{type:'number',min:1}):null,
        field('priority','priority',draft,edit,{type:'number',min:0,max:9}),field('expiry','expiry',draft,edit,{type:'number',min:0})),
      draft.event==='github.issues'?check('customMapping'):null,genericForm(),draft.event==='github.issues'&&!generic?previewForm():null,h('div',{className:'actions'},button('save',()=>act(addRoute),!ready||!api||!draft.event),
        selected && (remove===selected.id?button('confirm',()=>act(async()=>{await save('subscriptions',routes.filter(r=>r.id!==selected.id));setRemove('');}),!ready):button('remove',()=>setRemove(selected.id),!ready)),
        remove?button('cancel',()=>setRemove('')):null)),
    h('div',{className:'notice',role:'status'},busy?t('working'):notice||error||(!ready?t('stale'):'')));
}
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

}});
