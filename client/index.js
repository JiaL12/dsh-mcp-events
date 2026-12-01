window.__ModuleLoader__.load({id:"dsh-mcp-events",factory(require){
// Kept in the browser bundle by scripts/build-client.mjs.
const codec = (name,parse) => ({mode:'strict',typeSymbol:'dsh-mcp-events#'+name,create:()=>({parse})});
const identifier = codec('Identifier',value=>{
  if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(value)) throw Error('Invalid identifier');
  return value;
});
const descriptors = ['snapshot','pause','resume','discover','validateRoute','validateConnection'].map(method=>({
  id:'dsh-mcp-events#mcpEventsControl/'+method, service:'mcpEventsControl',namespace:'mcpEventsControl',method,
  invocation:{kind:'direct'},result:codec('Result',value=>value),
  parameters:method==='snapshot'?[]:[{name:'id',wire:'id',source:'json',codec:method.startsWith('validate')?codec('Draft',v=>{if(!v || typeof v!=='object' || Array.isArray(v) || JSON.stringify(v).length>16000)throw Error('Invalid draft');return v;}):identifier}],
}));


const React = require('react');
const h = React.createElement;
const {useState,useEffect} = React;
const words = {
  summary:['Discover external events and route them to a Session.','发现外部事件并投递至指定会话。'],
  identity:['Event','事件'],subscriptions:['Subscriptions','订阅'],connections:['Connections','连接'],history:['Event history','事件历史'],
  add:['Add subscription','新增订阅'],connection:['Connection','连接'],saveConnection:['Save connection','保存连接'],
  discover:['Discover events','发现事件'],endpoint:['Endpoint URL','服务地址'],credential:['Bearer credential name (optional)','Bearer 凭证名称（可选）'],
  event:['Poll event','轮询事件'],wake:['Wake the Agent','唤醒 Agent'],create:['Create Session if missing','会话不存在时创建'],
  template:['Authorized task','授权任务'],project:['GitHub owner/repository','GitHub 所有者/仓库'],workspace:['Workspace directory','工作区目录'],
  session:['Session ID','会话 ID'],id:['Subscription ID','订阅 ID'],cid:['Connection ID','连接 ID'],mode:['Sandbox','沙箱'],
  save:['Save subscription','保存订阅'],pause:['Pause','暂停'],resume:['Resume','恢复'],refresh:['Refresh','刷新'],
  noRoutes:['No subscriptions yet.','尚无订阅。'],noHistory:['No events received.','尚未收到事件。'],
  noEvents:['No Poll events advertised.','服务未提供可轮询事件。'],received:['Received','接收时间'],delivery:['Delivery','投递'],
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
  'file-rule-matched':['Changed file matched','文件已更新并匹配规则'],'file-rule-unmet':['File rule unmet','文件未通过规则'],
  'observe-only':['Recorded only','仅记录'],'session-unavailable':['Waiting for Session','等待会话'],'session-busy':['Session busy','会话忙碌'],
  'policy-denied':['Workspace or sandbox mismatch','工作区或沙箱不匹配'],'task-in-progress':['Waiting for another task','等待前序任务'],
  'handoff-unconfirmed':['Handoff uncertain','投递结果未知'],'issue-policy':['Outside Issue policy','不符合 Issue 授权规则'],
  'activation-retry-limit':['Activation retries exhausted','会话恢复重试已用尽'],'observation-timeout':['Observation timed out','等待回合结果超时'],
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
  async function discovery(){if(!cid)throw Error(t('noSource'));const names=await api.discover(cid);setCatalog(names);edit({...draft,connection:cid,event:names.includes(draft.event)?draft.event:(names[0]??'')});if(!names.length)tell(t('noEvents'));}
  async function addRoute(){
    const route={id:draft.id,connection:cid,event:draft.event,workspace:draft.workspace,sessionId:draft.session,
      sandboxMode:draft.mode??'read-only',wake:!!draft.wake,createSession:!!draft.create};
    if(!route.id||!route.workspace||!route.sessionId||!route.event)throw Error(t('newConfig'));
    if(routes.some(r=>r.id===route.id))throw Error('Duplicate subscription ID');
    if(route.wake)route.instruction=draft.template;
    if(draft.event==='github.issues'&&draft.project){route.arguments={repository:draft.project,actions:['opened']};route.issue={repository:draft.project};}
    else if(draft.filter)route.arguments=JSON.parse(draft.filter);
    if(draft.filename)route.verify={file:draft.filename,contains:draft.contains};
    await api.validateRoute(route);
    await save('subscriptions',[...routes,route]);edit({});setCatalog(null);pick(route.id);
  }
  return h('div',{className:'mcp-events'},
    h('section',null,h('div',{className:'heading'},h('h4',null,t('subscriptions')),button('refresh',()=>refresh(x=>x+1))),
      rows.length===0?h('p',{className:'muted'},t('noRoutes')):rows.map(row=>h('div',{className:'route',key:row.id},
        h('div',null,h('button',{className:row===selected?'routeName chosen':'routeName','aria-pressed':row===selected,onClick:()=>pick(row.id)},row.id),h('div',{className:'routeMeta'},h('i',{className:'signal '+row.status,'aria-hidden':true}),label(row.status),' · ',row.sessionId,row.activation?' · '+label(row.activation):'',row.lastError?' · '+row.lastError:'',row.waiting?' · '+label(row.waiting):'')),
        button(['blocked','cancelled'].includes(row.status)?'resume':'pause',()=>act(async()=>{const ok=await api[['blocked','cancelled'].includes(row.status)?'resume':'pause'](row.id);if(!ok)throw Error(t('stale'));}))))),
    h('section',null,h('h4',null,t('history'),selected?' · '+selected.id:''),selected?.recent?.length?h('div',{className:'scroll'},h('table',null,
      h('thead',null,h('tr',null,...['received','identity','delivery','task','result','reason'].map(k=>h('th',{key:k},t(k))))),
      h('tbody',null,...[...selected.recent].reverse().map(row=>h('tr',{key:row.key},h('td',{title:row.key},new Date(row.received_at).toLocaleString()),h('td',{title:row.key},row.issue_number?'#'+row.issue_number:row.key.slice(0,10)),
        h('td',null,label(row.reason==='observe-only'?'observe-only':row.reason==='handoff-unconfirmed'?'unknown':row.state)),h('td',null,label(row.task)),h('td',{title:row.hash??''},label(row.verification)),h('td',null,label(row.reason??row.task_reason))))))):h('p',{className:'muted'},t('noHistory'))),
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
      h('div',{className:'fields'},h('label',null,t('event'),h('select',{value:draft.event??'',onChange:e=>change(()=>edit({...draft,event:e.target.value}))},
        h('option',{value:''},t('select')),...(catalog??[]).map(n=>h('option',{key:n,value:n},n)))),
        field('id','id',draft,edit),field('workspace','workspace',draft,edit),field('session','session',draft,edit),
        draft.event==='github.issues'?field('project','project',draft,edit):field('filter','filter',draft,edit),
        h('label',null,t('mode'),h('select',{value:draft.mode??'read-only',onChange:e=>change(()=>edit({...draft,mode:e.target.value}))},...['read-only','workspace-write'].map(m=>h('option',{key:m},m)))),
        check('wake'),check('create'),draft.wake?field('template','template',draft,edit):null,
        field('filename','filename',draft,edit),draft.filename?field('contains','contains',draft,edit):null),
      h('div',{className:'actions'},button('save',()=>act(addRoute),!ready||!api||!draft.event),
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
