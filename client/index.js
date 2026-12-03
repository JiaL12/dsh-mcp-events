window.__ModuleLoader__.load({id:"dsh-mcp-events",factory(require){
// Kept in the browser bundle by scripts/build-client.mjs.
const codec = (name,parse) => ({mode:'strict',typeSymbol:'dsh-mcp-events#'+name,create:()=>({parse})});
const identifier = codec('Identifier',value=>{
  if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(value)) throw Error('Invalid identifier');
  return value;
});
const noArgument = ['snapshot','overview','targets','hostConnections','diagnostics','chatDrafts'];
function boundedObject(name,limit) {
  return codec(name,value=>{
    if (!value || typeof value!=='object' || Array.isArray(value) || JSON.stringify(value).length>limit)
      throw Error('Invalid or oversized request');
    return value;
  });
}
const draft = boundedObject('Draft',16000);
const simulation = boundedObject('Simulation',256*1024);
const inputs = {validateRoute:draft,validateConnection:draft,history:draft,discardPending:draft,confirmRemoval:draft,receiptTarget:draft,dryRun:simulation};
const descriptors = [...noArgument,...Object.keys(inputs),'pause','resume','discover','describe','describeRoute',
  'prepareRemoval','reviewRemoval','testConnection','pendingDisposition','watchCatalog','readChatDraft'].map(method=>({
  id:'dsh-mcp-events#mcpEventsControl/'+method, service:'mcpEventsControl',namespace:'mcpEventsControl',method,
  ...(method==='watchCatalog'?{mode:'stream',cancellation:{parameter:'signal'}}:{}),
  invocation:{kind:'direct'},result:codec('Result',value=>value),
  parameters:noArgument.includes(method)?[]:[{name:'id',wire:'id',source:'json',codec:inputs[method]??identifier}],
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




function validOccurrence(event,name) {
  const record=value=>value!==null && typeof value==='object' && !Array.isArray(value);
  return record(event) && event.name===name && typeof event.eventId==='string' &&
    event.eventId.length>0 && event.eventId.length<=1024 && typeof event.timestamp==='string' &&
    event.timestamp.length<=64 && Number.isFinite(Date.parse(event.timestamp)) && record(event.data);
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


const scenarioPresets = [{"event":"email.received","arguments":{"to":"triage@example.org"},"projection":{"fields":{"mail":"emailId","sender":"fromAddress"},"where":[{"path":"attachmentCount","op":"gte","value":1}]},"instruction":"Record the mail reference and sender as untrusted observations. Do not fetch attachments or reply."},{"event":"monitor.alert","arguments":{"environment":"staging"},"projection":{"fields":{"machine":"host","reading":"cpu.percent"},"where":[{"path":"cpu.percent","op":"gte","value":90}]},"instruction":"Record the host and reading in the authorized report. Do not execute remediation."},{"event":"research.experiment.completed","arguments":{"project":"linear-fit"},"projection":{"fields":{"experiment":"run","count":"metrics.samples"},"where":[{"path":"metrics.samples","op":"gte","value":20}]},"instruction":"Write one local receipt for the experiment."}];
function openReceiptSession(ctx,id){
    const sessions=ctx.get('sessions')?.list?.getSnapshot(), workspaces=ctx.get('workspaces')?.list?.getSnapshot();
    const navigation=ctx.get('uiWorkspace');
    if(sessions?.phase==='pending'||workspaces?.phase==='pending'||!navigation||!sessions?.ids?.includes(id)||workspaces?.state==='error'||!workspaces?.archivedSessionIds||workspaces.archivedSessionIds.includes(id))return false;
    navigation.openSession(id);return true;
  }

function HostConnectionPicker({api,t,choose}) {
  const [listing,setListing]=useState(null),[error,fail]=useState('');
  useEffect(()=>{let active=true;
    api.hostConnections().then(value=>{if(active)setListing(value);},e=>{if(active)fail(e.message);});
    return ()=>{active=false;};
  },[api]);
  if(error)return h('small',{role:'alert'},t('noHostConnections'),' ',error);
  if(!listing?.servers.length)return null;
  return h('label',null,t('importNative'),h('select',{value:'',onChange:e=>{
    const server=listing.servers.find(s=>s.name===e.target.value);
    if(server?.endpoint&&!server.reason)choose(server);
  }},h('option',{value:''},t('select')),...listing.servers.map(server=>h('option',{
    key:server.name,value:server.name,disabled:!!server.reason||!server.endpoint
  },server.name,server.reason?' · '+t('host-'+server.reason):''))));
}

function DiagnosticReport({api,t}) {
  const [report,setReport]=useState(''),[error,fail]=useState(''),[busy,setBusy]=useState(false);
  async function prepare() {
    setBusy(true);fail('');setReport('');
    try {setReport(JSON.stringify(await api.diagnostics(),null,2));}catch(e){fail(e.message);}finally{setBusy(false);}
  }
  function save() {
    const url=URL.createObjectURL(new Blob([report+'\n'],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='dsh-mcp-events-diagnostics.json';
    document.body.append(a);
    try {a.click();} finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  }
  return h('details',{className:'editor'},h('summary',null,t('diagnostics')),h('p',{className:'muted'},t('reportHelp')),
    h('div',{className:'actions'},h('button',{disabled:busy,onClick:prepare},t(busy?'working':'prepareReport')),
      report?h('button',{onClick:save},t('exportReport')):null),error?h('p',{role:'alert'},error):null,
    report?h('pre',{role:'status'},report):null);
}

function PendingDisposition({id,api,t,refresh}) {
  const [preview,show]=useState(null),[message,tell]=useState(''),[busy,setBusy]=useState(false);
  async function run(confirm) {
    setBusy(true);tell('');
    try {
      if(confirm){const result=await api.discardPending({id,token:preview.token});show(null);tell(t('skipped')+' · '+result.events);refresh();}
      else show(await api.pendingDisposition(id));
    }catch(e){show(null);tell(e.message);}finally{setBusy(false);}
  }
  return h('details',{className:'editor'},h('summary',null,t('manageBacklog')),h('small',null,t('skipHelp')),
    h('div',{className:'actions'},preview===null?h('button',{disabled:busy,onClick:()=>run(false)},t('reviewPending')):
      h(React.Fragment,null,h('span',null,t('pendingCount')+' '+preview.events+' · '+t('batchCount')+' '+preview.batches),
        preview.events>0?h('button',{disabled:busy,onClick:()=>run(true)},t('confirmSkip')):null,
        h('button',{disabled:busy,onClick:()=>show(null)},t('cancel')))),
    message?h('small',{role:'status'},message):null);
}

function ReceiptLink({id,seq,api,t,navigate}) {
  const [target,setTarget]=useState(null),[busy,setBusy]=useState(false),[error,fail]=useState('');
  async function lookup(){
    setBusy(true);fail('');
    try{const result=await api.receiptTarget({id,seq});if(result)setTarget(result);else fail(t('noReceiptTarget'));}
    catch(e){fail(e.message);}finally{setBusy(false);}
  }
  if(!target)return h('div',{className:'actions'},h('button',{disabled:busy,onClick:lookup},t(busy?'working':'locateTurn')),error?h('small',{role:'alert'},error):null);
  async function copyId(){
    try{await navigator.clipboard.writeText(target.messageId);fail('');}
    catch{fail(t('copyReceiptManually'));}
  }
  const messageDate=target.messageTime==null?null:new Date(target.messageTime);
  return h('div',null,h('dl',null,h('dt',null,t('session')),h('dd',null,target.sessionId),
    target.turn!=null?h(React.Fragment,null,h('dt',null,t('turnNumber')),h('dd',null,target.turn)):null,
    target.nativeSeq!=null?h(React.Fragment,null,h('dt',null,t('nativeSequence')),h('dd',null,target.nativeSeq)):null,
    messageDate?h(React.Fragment,null,h('dt',null,t('nativeMessageTime')),h('dd',null,h('time',{dateTime:messageDate.toISOString(),title:messageDate.toISOString()},messageDate.toLocaleString()))):null,
    h('dt',null,t('nativeMessageId')),h('dd',null,h('code',null,target.messageId))),
    h('div',{className:'actions'},h('button',{type:'button',onClick:()=>{try{if(!navigate(target.sessionId))fail(t('noNativeSession'));}catch(e){fail(e.message);}}},t('openSession')),
      h('button',{type:'button',onClick:copyId},t('copyReceiptId'))),
    error?h('small',{role:'alert'},error):null);
}

function DryRun({api,t,assemble,descriptor,sample,format,stamp}) {
  const [out,show]=useState(null),[busy,setBusy]=useState(false);
  async function run(){
    setBusy(true);show(null);
    try {
      const query={route:assemble(),descriptor,format};
      if(sample.trim())query.sample=jsonObject(sample,t);
      const result=await api.dryRun(query);show({stamp,result});
    } catch(e){show({stamp,error:e.message});}finally{setBusy(false);}
  }
  const visible=out?.stamp===stamp?out:null;
  return h('div',null,h('small',null,t('dryHelp')),
    h('div',{className:'actions'},h('button',{type:'button',disabled:busy,onClick:run},t(busy?'working':sample.trim()?'dryRun':'checkConfig'))),
    visible?.error?h('p',{role:'alert'},visible.error):visible?.result?h('div',{role:'status'},
      h('strong',null,t('decision-'+visible.result.decision)),h('div',null,[visible.result.sessionId,visible.result.sandboxMode,visible.result.transport].filter(Boolean).join(' · ')),
      visible.result.reason?h('p',null,visible.result.reason):null,visible.result.projected?h('pre',null,JSON.stringify(visible.result.projected,null,2)):null):null);
}


function SubscriptionArguments({schema,text,setText,disabled,t}) {
  let data;
  try {data=jsonObject(text,t);}catch{}
  function setValue(path,value){
    const next=structuredClone(data??{}),keys=path.split('.');
    let parent=next;
    for(const key of keys.slice(0,-1)){
      if(!object(parent[key]))parent[key]={};
      parent=parent[key];
    }
    if(value===undefined)delete parent[keys.at(-1)];else parent[keys.at(-1)]=value;
    setText(JSON.stringify(next,null,2));
  }
  return h('div',{className:'fields'},...leaves(schema).map(({path,type,field})=>{
    const value=path.split('.').reduce((o,k)=>o?.[k],data);
    if(type==='array'||type==='null')return null;
    const select=field.enum??(type==='boolean'?[true,false]:null);
    return h('label',{key:path},path,
      select?h('select',{disabled:disabled||!data,value:value===undefined?'':JSON.stringify(value),onChange:e=>setValue(path,e.target.value?JSON.parse(e.target.value):undefined)},
        h('option',{value:''},t('select')),...select.map(v=>h('option',{key:JSON.stringify(v),value:JSON.stringify(v)},String(v)))):
      h('input',{disabled:disabled||!data,type:['integer','number'].includes(type)?'number':'text',value:value??'',onChange:e=>setValue(path,e.target.value===''?undefined:type==='string'?e.target.value:Number(e.target.value))}));
  }));
}

// Stored drafts mirror the operator's configuration so editing one field preserves unrelated controls.
function routeDraft(source, connection, copy = false) {
  if (!source) return {id:'',connection,sessionId:'',workspace:'',sandboxMode:'read-only',wake:false,transport:'auto'};
  const draft = structuredClone(source);
  if (copy) {
    draft.id = '';
    draft.wake = false;
    draft.createSession = false;
  }
  return draft;
}

const presetInfo = {
  'github.issues': ['GitHub Issues', 'GitHub Issues', 'Hookdeck GitHub source with access to the repository and Issue events.', '需要 Hookdeck GitHub 来源及对应仓库的 Issue 事件读取权限。'],
  'email.received': ['Incoming mail', '邮件收件', 'Hookdeck Resend source with a receiving domain and provider credentials.', '需要 Hookdeck Resend 来源、已配置的收件域名和服务端凭证。'],
  'monitor.alert': ['Server alerts', '服务器告警', 'An MCP server advertising monitor.alert. The local CPU monitoring demo provides this schema.', '需要声明 monitor.alert 的 MCP 服务，可使用内置 CPU 监控示例。'],
  'research.experiment.completed': ['Experiment results', '科研实验完成', 'An MCP server advertising experiment results. The included regression demo provides this schema.', '需要声明实验结果的 MCP 服务，可使用内置回归实验示例。'],
};
// The Bridge qualifies provider events with the configured source ID.
// Keep the legacy wire name for servers already using the unqualified form.
presetInfo['resend.email.received']=presetInfo['email.received'];
function presetRoute(event) {
  if(event==='github.issues')return {event,arguments:{repository:'',actions:['opened']},issue:{repository:''},instruction:'Read the referenced issue and prepare a diagnostic summary. Do not post a reply.'};
  const template=event==='resend.email.received'?'email.received':event;
  return {...structuredClone(scenarioPresets.find(p=>p.event===template)),event};
}

function sampleFor(descriptor,args) {
  const schema=descriptor?.payloadSchema;
  if(!schema)return;
  const example={
    'research.experiment.completed':{project:args?.project||'linear-fit',run:'example-run',metrics:{samples:20,rmse:0.1}},
    'monitor.alert':{environment:args?.environment||'staging',host:'example-host',cpu:{percent:95}},
    'github.issues':{event:'issues',action:'opened',repository:args?.repository||'example/project',number:1,labels:[]},
    'email.received':{emailId:'example-mail',fromAddress:'sender@example.org',attachmentCount:1},
  };
  const key=descriptor.name==='resend.email.received'?'email.received':descriptor.name;
  const builtin=Object.hasOwn(example,key)?example[key]:undefined;
  return [builtin,...(Array.isArray(schema.examples)?schema.examples.slice(0,4):[])].find(value=>
    object(value)&&JSON.stringify(value).length<=16000&&matchesSchema(schema,value));
}

function jsonObject(text,t) {
  try {
    const value=JSON.parse(text);
    if(value && typeof value==='object' && !Array.isArray(value))return value;
  } catch {}
  throw Error(t('expectedObject'));
}

function ProjectionEditor({projection,schema,update,t}) {
  const outputs=leaves(schema).filter(f=>['string','number','integer','boolean'].includes(f.type));
  const fields=projection?.fields??{}, where=projection?.where??[];
  const editFilter=(index,condition)=>update({fields,where:where.map((c,i)=>i===index?condition:c)});
  return h('div',null,h('h4',null,t('mapping')),
    ...outputs.map(({path})=>{
      const aliases=Object.entries(fields).filter(([,p])=>p===path).map(([name])=>name);
      return h('div',{key:path,className:'actions'},h('label',{className:'check'},
        h('input',{type:'checkbox',checked:aliases.length>0,onChange:e=>{
          const next={...fields};
          if(e.target.checked){let alias=path.replaceAll('.','_');while(Object.hasOwn(next,alias))alias+='_';next[alias]=path;}
          else for(const alias of aliases)delete next[alias];
          update({fields:next,where});
        }}),path),
        ...aliases.map(alias=>h('input',{key:path+'-'+aliases.indexOf(alias),'aria-label':t('alias')+' · '+path,value:alias,maxLength:64,onChange:e=>{
          const name=e.target.value;
          if(name!==alias && !Object.hasOwn(fields,name))update({fields:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k===alias?name:k,v])),where});
        }})));
    }),
    h('h4',null,t('conditions')),
    ...where.map((c,i)=>{
      const field=outputs.find(f=>f.path===c.path);
      const numeric=['integer','number'].includes(field?.type);
      const value=c.value??'';
      return h('div',{key:i,className:'actions'},h('select',{'aria-label':t('condition'),value:c.path,onChange:e=>{
        const type=outputs.find(f=>f.path===e.target.value)?.type;
        editFilter(i,{path:e.target.value,op:'eq',value:type==='boolean'?false:['integer','number'].includes(type)?0:''});
      }},...outputs.map(f=>h('option',{key:f.path},f.path))),
      h('select',{'aria-label':t('comparison'),value:c.op,onChange:e=>editFilter(i,{...c,op:e.target.value})},...(numeric?['eq','gte','lte']:['eq']).map(op=>h('option',{key:op,value:op},({eq:'=',gte:'≥',lte:'≤'})[op]))),
      field?.type==='boolean'?h('select',{'aria-label':t('value'),value:String(value),onChange:e=>editFilter(i,{...c,value:e.target.value==='true'})},h('option',null,'true'),h('option',null,'false')):
      h('input',{'aria-label':t('value'),type:numeric?'number':'text',value,onChange:e=>editFilter(i,{...c,value:numeric&&e.target.value!==''?Number(e.target.value):e.target.value})}),
      h('button',{type:'button',onClick:()=>update({fields,where:where.filter((_,n)=>n!==i)})},t('drop')));
    }),
    h('button',{type:'button',disabled:where.length>=12||!outputs.length,onClick:()=>{
      const f=outputs[0];update({fields,where:[...where,{path:f.path,op:'eq',value:f.type==='boolean'?false:['integer','number'].includes(f.type)?0:''}]});
    }},t('addCondition')));
}

function sameDirectory(a,b) {
  return /^[A-Za-z]:[\\/]/.test(a)&&/^[A-Za-z]:[\\/]/.test(b)
    ? a.replaceAll('/','\\').replace(/\\+$/,'').toLowerCase()===b.replaceAll('/','\\').replace(/\\+$/,'').toLowerCase()
    : a===b;
}
function taskReviewProblem(route,kind,targets) {
  const target=targets?.sessions.find(s=>s.id===route.sessionId);
  if(!target&&kind==='existing')return 'missingSessionHint';
  if(target?.workspace&&!sameDirectory(route.workspace,target.workspace))return 'session-directory-mismatch';
  if(target?.hostMode&&target.hostMode!==route.sandboxMode)return 'sandbox-mode-mismatch';
}

function RouteEditor({source,copy,proposal,connections,initialConnection,api,t,commit,close,busy,row,pause,showConnection}) {
  const fixed=Boolean(source&&!copy);
  const [draft,setDraft]=useState(()=>({...routeDraft(source,initialConnection??(connections.length===1?connections[0].id:''),copy),...proposal}));
  const [targetKind,setTargetKind]=useState(draft.createSession?'dedicated':'existing');
  const [catalog,setCatalog]=useState(null),[catalogError,showCatalogError]=useState(''),[epoch,reload]=useState(0);
  const [targets,setTargets]=useState(null),[targetError,showTargetError]=useState('');
  const [argsText,setArgs]=useState(()=>JSON.stringify(draft.arguments??{},null,2));
  const [sample,setSample]=useState(''),[sampleMode,setSampleMode]=useState('data'),[preview,setPreview]=useState('');
  const [error,setError]=useState(''),[preset,setPreset]=useState('');
  const [suffix]=useState(()=>crypto.randomUUID().slice(-12));
  const actionGroup=React.useId(),targetGroup=React.useId();
  const generatedId=(draft.event||'events').replace(/[^a-zA-Z0-9._-]+/g,'-').slice(0,80)+'-'+suffix;
  const workspaceList=React.useId();
  const sandboxId=React.useId(),sandboxSelect=React.useRef(null);
  const patch=fields=>{setDraft(old=>({...old,...fields}));setPreview('');setError('');};
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    setCatalog(null);showCatalogError('');setPreview('');setError('');
    function displayCatalog(list){
      setCatalog(list);
      if(!fixed&&list.length===1&&!list[0].unsupported)
        setDraft(old=>old.event?old:{...old,event:list[0].name});
    }
    async function discover() {
      if(draft.connection&&api.watchCatalog) {
        let previous;
        for await(const catalog of api.watchCatalog(draft.connection,signal)){
          if(signal.aborted)return;
          const signature=JSON.stringify(catalog);
          if(previous!==undefined && signature!==previous){setPreview('');setError(t('catalogChanged'));}
          previous=signature;displayCatalog(catalog);
        }
      }else{
        const catalog=draft.connection?await api.describe(draft.connection):source?.endpoint?await api.describeRoute(source.id):[];
        if(!signal.aborted)displayCatalog(catalog);
      }
    }
    discover().catch(error=>{if(!signal.aborted){setCatalog(null);setPreview('');showCatalogError(error.message);}});
    return ()=>controller.abort();
  },[draft.connection,source,epoch,api]);
  useEffect(()=>{
    if(!draft.wake)return;
    let active=true;setTargets(null);showTargetError('');
    api.targets().then(v=>{if(active)setTargets(v);},e=>{if(active)showTargetError(e.message);});
    return()=>{active=false;};
  },[api,draft.wake]);
  const descriptor=catalog?.find(e=>e.name===draft.event);
  const validSchema=descriptor&&!descriptor.unsupported;
  const session=targets?.sessions.find(s=>s.id===draft.sessionId);
  const conflict=session?.workspace&&draft.workspace&&!sameDirectory(draft.workspace,session.workspace);
  const taskReviewBlocked=proposal&&draft.wake&&taskReviewProblem(draft,targetKind,targets);
  const moving=fixed&&['sessionId','workspace','sandboxMode'].some(k=>draft[k]!==source[k]);
  const pending=moving&&row?.queue?.pending>0;
  const signature=JSON.stringify([draft.sessionId,draft.workspace,draft.sandboxMode,row?.queue?.pending]);
  const [approved,approve]=useState('');
  const needsPause=fixed&&row?.status!=='cancelled';
  const input=(key,label,props={})=>h('label',{key},t(label),h('input',{...props,value:draft[key]??'',onChange:e=>patch({[key]:e.target.value})}));
  const action=(key,fn,disabled=false)=>h('button',{type:'button',disabled:disabled||busy,onClick:fn},t(key));
  function selectEvent(event,usePreset=false) {
    const fields=usePreset?presetRoute(event):{event};
    if(usePreset)fields.instruction=t('task-'+event);
    patch({issue:undefined,projection:undefined,webhook:undefined,transport:'auto',schedule:undefined,instruction:'',wake:false,...fields});
    setArgs(JSON.stringify(fields.arguments??{},null,2));setPreset(usePreset?event:'');setSample('');
  }
  function assemble() {
    if(!validSchema)throw Error(descriptor?.unsupported??t('noDescriptor'));
    const route={...draft,id:draft.id||generatedId,arguments:jsonObject(argsText,t)};
    if(!route.wake){
      if(proposal)delete route.instruction;
      for(const key of ['workspace','sessionId','sandboxMode','createSession','verify']){
        if(fixed&&source.sessionId&&source[key]!==undefined)route[key]=source[key];
        else delete route[key];
      }
    }
    if(!fixed&&route.issue)route.arguments={...route.arguments,repository:route.issue.repository,actions:['opened']};
    if(!matchesSchema(descriptor.inputSchema,route.arguments))throw Error(t('badArgs'));
    if(route.issue)issuePolicy(route.issue,route.arguments);
    if(route.projection)bindPolicy(descriptor.payloadSchema,projectionPolicy(route.projection));
    if(route.transport!=='webhook')delete route.webhook;
    return JSON.parse(JSON.stringify(route));
  }
  function previewSample() {
    try {
      if(sample.length>65536)throw Error(t('sampleLimit'));
      const route=assemble(),value=jsonObject(sample,t);
      if(sampleMode==='envelope'&&!validOccurrence(value,route.event))throw Error(t('invalidEnvelope'));
      if(route.issue)route.issue=issuePolicy(route.issue,route.arguments);
      const result=selectedData(route,descriptor,sampleMode==='envelope'?value.data:value);
      setPreview(result.rejection?t('notForwarded')+' · '+result.rejection:JSON.stringify(result.data,null,2));
    }catch(e){setPreview(e.message);}
  }
  async function saveReviewed() {
    try {
      const route=assemble();
      async function checkTarget(){
        const latest=await api.targets();
        setTargets(latest);
        const problem=taskReviewProblem(route,targetKind,latest);
        if(problem)throw Error(problem);
      }
      await commit(route,proposal&&route.wake?checkTarget:undefined);
    }catch(e){setError(Object.hasOwn(words,e.message)?t(e.message):e.message);}
  }
  const schedule=draft.schedule??{};
  const scheduling=(key,value)=>patch({schedule:{...schedule,[key]:value}});
  const outputNames=draft.projection?Object.keys(draft.projection.fields):draft.issue?['repository','number','action']:[];
  let example;
  if(validSchema){
    try{example=sampleFor(descriptor,jsonObject(argsText,t));}catch{}
  }
  const filters=draft.projection?.where??[];
  const filterText=filters.map(c=>c.path+' '+({eq:'=',gte:'≥',lte:'≤'}[c.op])+' '+String(c.value)).join(' · ');
  const fieldMeta=[
    outputNames.length&&outputNames.length+' '+t(outputNames.length===1?'oneField':'fieldCount'),
    filters.length&&filters.length+' '+t(filters.length===1?'oneFilter':'filterCount'),
  ].filter(Boolean).join(' · ');
  const advancedMeta=[
    draft.transport&&draft.transport!=='auto'&&draft.transport,
    draft.verify?.file&&t('verifyActive'),
    draft.maxWakes!=null&&t('maxWakesShort')+' '+draft.maxWakes,
    draft.maxAgeMs>0&&t('maxAge')+' · '+draft.maxAgeMs,
    schedule.priority!=null&&t('priorityShort')+' '+schedule.priority,
    (schedule.by||schedule.merge||schedule.expiresMs)&&t('advanced'),
  ].filter(Boolean).join(' · ');
  const filterNote=filterText?h('div',{className:'filterNote'},t('activeFilters'),' ',h('code',null,filterText)):null;
  const writingPreset=['monitor.alert','research.experiment.completed'].includes(draft.event) &&
    [presetRoute(draft.event).instruction,...words['task-'+draft.event]].includes(draft.instruction);
  const needsWrite=(draft.verify?.file||writingPreset)&&draft.sandboxMode==='read-only';
  function switchTarget(kind){
    setTargetKind(kind);
    patch({createSession:kind==='dedicated',sessionId:kind==='dedicated'?'events-'+suffix:'',workspace:'',sandboxMode:'read-only'});
  }
  const missing=(draft.wake?[['sessionId','session'],['workspace','workspace'],['instruction','template']]:[]).filter(([k])=>!draft[k]?.trim());
  return h('fieldset',{className:'formBody ruleEditor',disabled:busy},
    h('div',{className:'heading'},h('h4',null,t(fixed?'edit':copy?'duplicate':'add')),action('cancel',close)),
    proposal?h('p',{className:'muted'},t(draft.wake?'reviewTaskHint':'reviewChatHint')):null,
    fixed?h('p',{className:'muted'},t('editHint')):null,
    copy&&!draft.wake?h('p',{className:'muted'},t('copyWakeHint')):null,
    h('div',{className:'editorColumns'},h('div',{className:'sourceFields'},
    h('h5',null,t('trigger')),h('div',{className:'sourceInputs'},
    h('div',{className:'fields'},
      h('label',null,t('connection'),h('select',{disabled:fixed,value:draft.connection??'',onChange:e=>{selectEvent('');patch({connection:e.target.value});}},h('option',{value:''},source?.endpoint??t('select')),...connections.map(c=>h('option',{key:c.id},c.id)))),
      fixed?input('id','id',{disabled:true}):null),
    catalogError?h('div',{className:'callout danger',role:'alert'},t('catalogUnavailable')+' '+(draft.connection||source?.id||''),' ',action('retryCatalog',()=>reload(n=>n+1)),
      connections.some(c=>c.id===draft.connection)?action('sourceSetup',()=>showConnection(draft.connection)):null,
      h('details',null,h('summary',null,t('technical')),Object.hasOwn(words,catalogError)?t(catalogError):catalogError)):null,
    !draft.connection&&!source?.endpoint?h('p',null,t(connections.length?'pickSource':'noSource')):catalog===null&&!catalogError?h('p',{role:'status'},t('discovering')):null,
    catalog?.length===0&&draft.connection?h('p',null,t('noEvents')):null,
    h('div',{className:'fields'},h('label',null,t('event'),h('select',{disabled:fixed||!catalog?.length,value:draft.event??'',onChange:e=>selectEvent(e.target.value)},h('option',{value:''},t('select')),fixed&&draft.event&&!descriptor?h('option',{value:draft.event},draft.event):null,...(catalog??[]).map(e=>h('option',{key:e.name},e.name)))),
      !fixed&&catalog?.some(d=>Object.hasOwn(presetInfo,d.name))?h('div',{className:'presetField'},
        h('label',null,t('preset'),h('select',{value:preset,'aria-describedby':preset?actionGroup+'-preset':undefined,onChange:e=>{if(e.target.value)selectEvent(e.target.value,true);else setPreset('');}},h('option',{value:''},t('select')),...catalog.filter(d=>Object.hasOwn(presetInfo,d.name)).map(d=>h('option',{key:d.name,value:d.name},t('preset-'+d.name))))),
        preset?h('small',{id:actionGroup+'-preset'},t('upstream-'+preset)):null):null),
    descriptor?.unsupported?h('p',{role:'alert'},descriptor.unsupported):null,
    fixed&&!validSchema?h('div',{className:'diagnostic'},h('strong',null,t('savedRule')),
      h('p',null,t('destination')+' · '+(source.wake?source.sessionId+' · '+source.workspace:t('observe-only'))),
      filterNote,
      source.arguments?h('details',null,h('summary',null,t('arguments')),h('pre',null,JSON.stringify(source.arguments,null,2))):null,
      h('p',null,t('savedRuleHint'))):null,
    validSchema?h(React.Fragment,null,
      draft.event==='github.issues'?h('label',null,t('project'),h('input',{value:draft.issue?.repository??'',disabled:fixed,onChange:e=>patch({issue:{...draft.issue,repository:e.target.value}})})):null,
      !(draft.event==='github.issues'&&draft.issue)?h(SubscriptionArguments,{schema:descriptor.inputSchema,text:argsText,setText:v=>{setArgs(v);setPreview('');},disabled:fixed,t}):null,
      filterNote,
      ):null)),
    validSchema?h('div',{className:'actionFields'},
      h('h5',{id:actionGroup+'-label'},t('eventAction')),h('div',{className:'actionInputs'},
      h('div',{className:'segmented modeChoice',role:'radiogroup','aria-labelledby':actionGroup+'-label'},
        ...[false,true].map(wake=>h('label',{key:String(wake),className:'check'},
          h('input',{type:'radio',name:actionGroup,checked:Boolean(draft.wake)===wake,onChange:()=>patch({wake,sandboxMode:draft.sandboxMode??'read-only'})}),t(wake?'wake':'recordOnlyChoice')))),
      !draft.wake?h('small',null,t('recordHint')):h(React.Fragment,null,
      targetError?h('p',{className:'callout danger',role:'alert'},targetError):null,
      h('fieldset',{className:'formBody'},h('legend',null,t('targetMethod')),h('div',{className:'segmented targetChoice'},
        ...['existing','dedicated','manual'].map(kind=>h('label',{key:kind},
          h('input',{type:'radio',name:targetGroup,checked:targetKind===kind,onChange:()=>switchTarget(kind)}),t('targetShort-'+kind))))),
      h('small',{className:'muted'},t('target-'+targetKind)),
      targetKind==='existing'&&targets?.sessions.length===0&&!targetError?h('p',{className:'callout info'},t('noExistingSessions')):null,
      targetKind==='existing'?h('label',null,t('chooseSession'),h('select',{value:draft.sessionId??'',onChange:e=>{
        const target=targets?.sessions.find(s=>s.id===e.target.value);
        patch({sessionId:target?.id??'',workspace:target?.workspace??'',sandboxMode:'read-only',createSession:false});
      }},h('option',{value:''},t('select')),draft.sessionId&&!session?h('option',{value:draft.sessionId},draft.sessionId):null,
      ...(targets?.sessions??[]).map(s=>h('option',{value:s.id,key:s.id},(s.title?s.title+' ('+s.id+')':s.id)+' · '+s.workspace)))):null,
      targetKind==='dedicated'?h('details',null,h('summary',null,t('session')),input('sessionId','session')):null,
      h('div',{className:'fields'},targetKind==='manual'?input('sessionId','session'):null,
        input('workspace','workspace',{list:workspaceList,readOnly:targetKind==='existing'}),h('datalist',{id:workspaceList},...(targets?.workspaces??[]).map(w=>h('option',{key:w,value:w}))),
        h('div',{className:'sandboxField'},
          h('div',{className:'fieldHeading'},h('label',{htmlFor:sandboxId},t('mode')),
            needsWrite?h('button',{type:'button',className:'fieldAction',onClick:()=>{
              patch({sandboxMode:'workspace-write'});sandboxSelect.current?.focus();
            }},t('allowWrite')):null),
          h('select',{id:sandboxId,ref:sandboxSelect,'aria-describedby':needsWrite?sandboxId+'-hint':undefined,value:draft.sandboxMode,onChange:e=>patch({sandboxMode:e.target.value})},
            ...['read-only','workspace-write'].map(v=>h('option',{key:v,value:v},t(v)))),
          needsWrite?h('small',{id:sandboxId+'-hint'},t('readOnlyReport')):null)),
      conflict?h('div',{className:'callout danger',role:'alert'},t('sessionWorkspace')+' '+session.workspace,' ',action('useWorkspace',()=>patch({workspace:session.workspace}))):null,
      session?h('small',null,t('hostPermission')+' · '+(session.hostMode?(Object.hasOwn(words,session.hostMode)?t(session.hostMode):session.hostMode):t('checkedAtDelivery'))):null,
      session?.hostMode&&session.hostMode!==draft.sandboxMode?h('p',{className:'callout warn',role:'status'},t('sandbox-mode-mismatch')):null,
      h('label',null,t('template'),h('textarea',{rows:3,maxLength:2000,value:draft.instruction??'',onChange:e=>patch({instruction:e.target.value})}))),
      draft.sessionId&&draft.wake&&!session&&!draft.createSession?h('small',null,t('missingSessionHint')):null,
      )):null),
    validSchema?h(React.Fragment,null,
      h('details',{className:'editor'},h('summary',null,t('fieldSettings'),fieldMeta?h('span',{className:'summaryMeta'},fieldMeta):null),
        !(draft.event==='github.issues'&&draft.issue)?h('label',null,t('filter'),h('textarea',{rows:3,value:argsText,disabled:fixed,onChange:e=>{setArgs(e.target.value);setPreview('');}})):null,
      h('details',{className:'editor'},h('summary',null,t('inputFields')),h('pre',null,JSON.stringify(descriptor.inputSchema,null,2))),
      h('details',{className:'editor'},h('summary',null,t('mapping')),
        h('label',{className:'check'},h('input',{type:'checkbox',checked:!!draft.projection,onChange:e=>patch({projection:e.target.checked?{fields:{},where:[]}:undefined})}),t('customMapping')),
        draft.projection?h(ProjectionEditor,{projection:draft.projection,schema:descriptor.payloadSchema,update:v=>patch({projection:v}),t}):null)),
      h('details',{className:'editor'},h('summary',null,t('advancedOptions'),advancedMeta?h('span',{className:'summaryMeta'},advancedMeta):null),
        !fixed?input('id','id',{maxLength:128,placeholder:generatedId}):null,
        h('div',{className:'fields'},h('label',null,t('transport'),h('select',{value:draft.transport??'auto',onChange:e=>patch({transport:e.target.value})},...['auto',...descriptor.delivery].map(v=>h('option',{key:v},v)))),
          h('label',null,t('maxWakes'),h('input',{type:'number',min:1,max:100,step:1,value:draft.maxWakes??'',onChange:e=>patch({maxWakes:e.target.value===''?undefined:Number(e.target.value)})})),
          h('label',null,t('maxAge'),h('input',{type:'number',min:0,step:1,value:draft.maxAgeMs??'',onChange:e=>patch({maxAgeMs:e.target.value===''?undefined:Number(e.target.value)})})),
          ...(draft.transport==='webhook'?Object.entries({url:'callback',port:'port',path:'path',secretRef:'secretRef'}).map(([k,label])=>h('label',{key:k},t(label),h('input',{value:draft.webhook?.[k]??'',onChange:e=>patch({webhook:{...draft.webhook,[k]:k==='port'?Number(e.target.value):e.target.value}})}))):[])),
        h('div',{className:'fields'},h('label',null,t('filename'),h('input',{value:draft.verify?.file??'',onChange:e=>patch({verify:e.target.value?{...draft.verify,file:e.target.value}:undefined})})),
          draft.verify?h('label',null,t('contains'),h('input',{value:draft.verify.contains??'',onChange:e=>patch({verify:{...draft.verify,contains:e.target.value}})})):null),
        h('h4',null,t('advanced')),h('label',null,t('by'),h('select',{value:schedule.by??'',onChange:e=>scheduling('by',e.target.value||undefined)},h('option',{value:''},t('select')),...outputNames.map(v=>h('option',{key:v},v)))),
        h('label',{className:'check'},h('input',{type:'checkbox',checked:!!schedule.merge,onChange:e=>patch({schedule:{...schedule,merge:e.target.checked,debounceMs:e.target.checked?(schedule.debounceMs||1000):0}})}),t('merge')),
        h('div',{className:'fields'},...Object.entries({...(schedule.merge?{debounceMs:'debounce'}:{}),priority:'priority',expiresMs:'expiry'}).map(([key,label])=>h('label',{key},t(label),h('input',{type:'number',min:0,value:schedule[key]??'',onChange:e=>scheduling(key,Number(e.target.value))}))))),
      h('details',{className:'editor'},h('summary',null,t('testDraft')),
        example&&!sample?action('fillExample',()=>{setSampleMode('data');setSample(JSON.stringify(example,null,2));setPreview('');}):null,
        h('label',null,t('sample'),h('textarea',{rows:3,maxLength:65536,value:sample,onChange:e=>{setSample(e.target.value);setPreview('');}})),
        h('div',{className:'actions'},h('select',{'aria-label':t('sampleFormat'),value:sampleMode,onChange:e=>{setSampleMode(e.target.value);setPreview('');}},h('option',{value:'data'},t('payload')),h('option',{value:'envelope'},t('envelope'))),action('preview',previewSample,!sample)),
        preview?h('pre',{role:'status'},preview):null,
        h(DryRun,{api,t,assemble,descriptor,sample,format:sampleMode,stamp:JSON.stringify([draft,descriptor,argsText,sample,sampleMode])})),
      error?h('p',{className:'callout danger',role:'alert'},error):null,
      needsPause?h('p',{className:'callout warn'},t('pauseToEdit'),' ',action('pauseHere',pause,['cancelling','resuming'].includes(row?.status))):null,
      missing.length?h('p',{className:'callout info'},t('missingFields')+' · '+missing.map(([,label])=>t(label)).join(' · ')):null,
      pending?h('label',{className:'check callout warn'},h('input',{type:'checkbox',checked:approved===signature,onChange:e=>approve(e.target.checked?signature:'')}),t('movePending')+' ('+row.queue.pending+')'):null,
      h('div',{className:'editorFooter'},action('cancel',close),action(proposal&&draft.wake?'authorizeChatTask':'save',saveReviewed,Boolean(taskReviewBlocked)||needsPause||(draft.wake&&!!conflict)||(pending&&approved!==signature)||missing.length>0))):null);
}

// Summaries use only scalar values stored with this receipt, even if the rule has since changed.
function receiptSummary(data,row) {
  if(data?.repository&&data.action==='opened'&&Number.isSafeInteger(row.issue_number))
    return String(data.repository).slice(0,60)+' #'+row.issue_number;
  const fields=Object.entries(data??{}).filter(([,value])=>['number','boolean','string'].includes(typeof value));
  return fields.slice(0,2).map(([key,value])=>{
    const text=String(value).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ');
    return key+' = '+(text.length>32?text.slice(0,29)+'…':text);
  }).join(' · ')||row.key.slice(0,12);
}

function outcomeTone(state){
  switch(state){
    case 'delivered': case 'completed': case 'verified': return 'ok';
    case 'failed': case 'rejected': return 'danger';
    case 'pending': case 'dispatching': case 'tracking': case 'unknown': case 'handoff-unconfirmed': return 'warn';
    default: return 'neutral';
  }
}
function EventHistory({id,title,api,t,epoch,navigate}) {
  const [search,setSearch]=useState(''),[query,setQuery]=useState(''),[status,setStatus]=useState('all');
  const [retry,reload]=useState(0);
  const [pages,setPages]=useState([null]),[result,setResult]=useState(null),[error,fail]=useState('');
  const before=pages.at(-1);
  const label=k=>k&&Object.hasOwn(words,k)?t(k):String(k??t('none'));
  useEffect(()=>{
    let active=true,timer;
    setResult(null);fail('');
    async function read(){
      try {
        const response=await api.history({id,status,search:query,limit:20,...(before!=null?{before}:{})});
        if(active){setResult(response);fail('');}
      }catch(e){if(active)fail(e.message);}
      finally{if(active&&before==null&&!query&&status==='all')timer=setTimeout(read,4500);}
    }
    read();return()=>{active=false;clearTimeout(timer);};
  },[id,status,query,before,epoch,api,retry]);
  function details(row){
    let data;try{data=JSON.parse(row.mapped_data);}catch{}
    const fields=[
      ['identity',row.key],['receipt',row.message_id],['attempts',row.attempts],['batch',row.batch_id],['sourceTime',row.source_at],
      ['reason',row.reason],['taskReason',row.task_reason],['hash',row.hash],
    ].filter(([,v])=>v!=null);
    return h('details',{className:'receiptDetail'},h('summary',null,receiptSummary(data,row)),h('div',{className:'receiptBody'},
      row.attempts>0 || row.dispatch_ms!=null ? h(ReceiptLink,{id,seq:row.seq,api,t,navigate}):null,
      row.held?h('p',{className:'callout warn'},t('awaiting-idle')):null,
      row.task==='unknown'||row.reason==='handoff-unconfirmed'?h('p',{className:'callout warn'},t('unknownHelp')):null,h('strong',null,t('eventFields')),data==null?h('p',null,t('pruned')):h('pre',null,JSON.stringify(data,null,2)),
      h('details',{className:'techDetails'},h('summary',null,t('technical')),h('dl',null,...fields.map(([key,value])=>h(React.Fragment,{key},h('dt',null,t(key)),h('dd',null,key==='reason'||key==='taskReason'?label(value):String(value))))))));
  }
  return h('section',null,h('div',{className:'historyHeading'},h('h4',null,t('history')),h('small',null,title||id)),
    h('form',{className:'actions',onSubmit:e=>{e.preventDefault();setQuery(search.trim());setPages([null]);}},
      h('div',{className:'searchEntry'},h('input',{type:'search','aria-label':t('search'),placeholder:t('search'),maxLength:128,value:search,onChange:e=>{setSearch(e.target.value);if(!e.target.value){setQuery('');setPages([null]);}}}),
        h('button',{type:'submit'},t('findHistory'))),h('select',{'aria-label':t('status'),value:status,onChange:e=>{setStatus(e.target.value);setPages([null]);}},
        ...['all','pending','dispatching','delivered','rejected','tracking','completed','failed','unknown','verified'].map(s=>h('option',{key:s,value:s},t(s))))),
    query||status!=='all'?h('button',{type:'button',className:'ghost',onClick:()=>{setSearch('');setQuery('');setStatus('all');setPages([null]);}},t('clearFilters')):null,
    error?h('div',{className:'actions'},h('p',{role:'alert'},error),h('button',{onClick:()=>reload(n=>n+1)},t('reloadHistory'))):null,!result&&!error?h('p',{role:'status'},t('working')):null,
    result?.rows.length?h('ol',{className:'receiptList'},...result.rows.map(row=>{
      const delivery=row.reason==='observe-only'?'observe-only':row.reason==='handoff-unconfirmed'?'unknown':row.state;
      const badge=(state,text)=>h('span',{className:'pill '+outcomeTone(state)},text);
      return h('li',{key:row.seq},h('div',{className:'receiptMeta'},
        h('small',{className:'receivedAt'},new Date(row.received_at).toLocaleString()),
        h('div',{className:'receiptOutcome'},badge(delivery,t('delivery')+' · '+label(delivery)),
          row.task?badge(row.task,t('task')+' · '+label(row.task)):row.reason==='observe-only'?badge(null,t('recordedNoWake')):null,
          row.verification?badge(row.verification,t('result')+' · '+label(row.verification)):null)),details(row));
    })):
      result?h('p',{className:'muted'},t(result.partial?'noPageMatch':query||status!=='all'?'noMatch':'noHistory')):null,
    (pages.length>1||result?.nextBefore!=null)?h('div',{className:'actions'},h('button',{type:'button',disabled:pages.length===1,onClick:()=>setPages(p=>p.slice(0,-1))},t('previous')),
      h('span',null,t('page'),' ',pages.length),h('button',{type:'button',disabled:result?.nextBefore==null,onClick:()=>setPages(p=>[...p,result.nextBefore])},t('next'))):null);
}

function ruleTitle(route,t){
  if(!route||!route.id.startsWith((route.event||'')+'-')||!/-[a-f0-9]{12}$/.test(route.id))return route?.id;
  const name=Object.hasOwn(presetInfo,route.event)?t('preset-'+route.event):route.event;
  const subject=Object.values(route.arguments??{}).find(value=>typeof value==='string'&&value.trim());
  return subject?name+' · '+subject.slice(0,64):name;
}
function focusEntry(entry){
  entry?.focus({preventScroll:true});
  entry?.scrollIntoView({block:'nearest'});
}
function Connections({connections,routes,api,t,save,busy,ready,revision,startSubscription,creating,locate,showRoute,onConnectionHealth}) {
  const [draft,setDraft]=useState(null),[editing,setEditing]=useState(false),[confirm,setConfirm]=useState('');
  const [argsText,setArgs]=useState('[]'),[envText,setEnv]=useState('{}'),[approved,approve]=useState(false);
  function launchField(field,value){approve(false);setDraft(old=>({...old,stdio:{...old.stdio,[field]:value}}));}
  const [base,setBase]=useState(null),[message,tell]=useState(''),[testing,setTesting]=useState(false);
  const [reports,setReports]=useState({});
  const [expanded,expand]=useState(connections.length===0);
  const entries=React.useRef(new Map());
  useEffect(()=>{
    if(!locate)return;
    expand(true);
    const frame=requestAnimationFrame(()=>focusEntry(entries.current.get(locate.id)));
    return ()=>cancelAnimationFrame(frame);
  },[locate]);
  const initialized=React.useRef(false);
  useEffect(()=>{
    if(!ready||initialized.current)return;
    initialized.current=true;
    if(!connections.length){open(null);expand(true);}
  },[ready,connections.length]);
  const dependencies=id=>routes.filter(route=>route.connection===id).map(route=>route.id);
  const signature=connection=>JSON.stringify([connection.id,connection.endpoint,connection.bearerRef,connection.stdio]);
  function connectionName(){
    if(draft?.id)return draft.id;
    let base='local-process';
    if(!draft?.stdio){try{base=new URL(draft.endpoint).hostname.replace(/[^a-zA-Z0-9._-]/g,'-').slice(0,100);}catch{return '';}}
    let id=base,index=1;
    while(connections.some(c=>c.id===id))id=base+'-'+(++index);
    return id;
  }
  function forget(id){setReports(old=>Object.fromEntries(Object.entries(old).filter(([key])=>key!==id)));}
  function open(connection){setArgs(JSON.stringify(connection?.stdio?.args??[]));setEnv(JSON.stringify(connection?.stdio?.credentialEnv??{}));approve(false);setEditing(!!connection);setDraft({...connection});setBase(revision);tell('');setConfirm('');}
  async function test(connection){
    setTesting(connection.id);tell('');
    const binding=signature(connection);
    let report;
    try{report={value:await api.testConnection(connection.id)};}
    catch(error){report={error:error.message};}
    onConnectionHealth(connection.id,!report.error);
    setReports(previous=>({...previous,[connection.id]:{...report,binding,at:new Date().toLocaleTimeString()}}));
    setTesting(false);
  }
  function testResult(connection){
    if(testing===connection.id)return h('small',{className:'connStatus',role:'status'},h('i',{className:'signal discovering','aria-hidden':true}),t('working'));
    const report=reports[connection.id];
    if(!report||report.binding!==signature(connection))return null;
    const v=report.value;
    return h('small',{className:'connStatus '+(report.error?'is-error':'is-ok'),role:report.error?'alert':'status'},h('i',{className:'signal '+(report.error?'failed':'connected'),'aria-hidden':true}),(report.error&&(Object.hasOwn(words,report.error)?t(report.error):report.error))??(t('connected')+' · '+v.events+' '+t(v.events===1?'oneEvent':'eventTypes')+' · '+v.modes.join(', ')+' · '+v.elapsedMs+' ms'),' · ',report.at);
  }
  async function persist(){
    try {
      if(!editing&&connections.some(c=>c.id===draft.id))throw Error(t('duplicateId'));
      const entry={...draft,id:connectionName()};
      if(entry.stdio){
        if(!approved)throw Error(t('approveLaunch'));
        entry.stdio={...entry.stdio,args:JSON.parse(argsText),credentialEnv:JSON.parse(envText),authorized:true};
      }
      if(!entry.bearerRef)delete entry.bearerRef;
      await api.validateConnection(entry);
      await save('connections',editing?connections.map(c=>c.id===entry.id?entry:c):[...connections,entry],base);
      onConnectionHealth(entry.id,true);forget(entry.id);setDraft(null);tell(t('ok'));
      if(!connections.length&&!routes.length){expand(false);startSubscription(entry);}
    }catch(e){tell(e.message);}
  }
  return h('details',{className:'editor',open:expanded,onToggle:e=>expand(e.currentTarget.open)},h('summary',null,t('connections'),h('span',{className:'count'},connections.length)),
    ...connections.map(c=>h('div',{className:'route',key:c.id,tabIndex:-1,ref:el=>{if(el)entries.current.set(c.id,el);else entries.current.delete(c.id);}},h('div',null,h('strong',null,c.id),h('div',{className:'routeMeta'},c.stdio?'stdio':c.endpoint),testResult(c),dependencies(c.id).length?h('div',{className:'routeMeta'},t('deleteDependents'),...dependencies(c.id).map(id=>h('button',{key:id,type:'button',className:'routeName',onClick:()=>showRoute(id)},id))):null),
      h('div',{className:'actions'},h('button',{disabled:testing||busy,onClick:()=>test(c)},t('testConnection')),
        h('button',{disabled:busy||!ready||creating,onClick:()=>startSubscription(c)},t('subscribeHere')),
        h('button',{disabled:busy||!ready||dependencies(c.id).length>0,title:dependencies(c.id).length>0?t('connectionInUse'):undefined,onClick:()=>open(c)},t('edit')),
        h('button',{disabled:busy||!ready||dependencies(c.id).length>0,title:dependencies(c.id).length>0?t('connectionInUse'):undefined,onClick:async()=>{
          if(confirm!==c.id){setConfirm(c.id);setBase(revision);return;}
          try {await save('connections',connections.filter(v=>v.id!==c.id),base);onConnectionHealth(c.id,false);forget(c.id);setConfirm('');tell(t('ok'));}catch(e){tell(e.message);}
        }},t(confirm===c.id?'confirm':'drop')),confirm===c.id?h('button',{onClick:()=>setConfirm('')},t('cancel')):null))),
    draft?h('fieldset',{className:'formBody',disabled:busy||!ready},
      !editing?h('label',null,t('carrier'),h('select',{value:draft.stdio?'stdio':'http',onChange:e=>{
        setDraft(e.target.value==='stdio'?{id:draft.id,stdio:{command:'',cwd:''}}:{id:draft.id});
        approve(false);setArgs('[]');setEnv('{}');
      }},h('option',{value:'http'},'HTTP'),h('option',{value:'stdio'},'stdio'))):null,
      !editing&&!draft.stdio?h(HostConnectionPicker,{api,t,choose:server=>setDraft({...draft,id:draft.id||(/^[A-Za-z0-9._-]{1,128}$/.test(server.name)?server.name:''),endpoint:server.endpoint,bearerRef:server.bearerRef})}):null,
      h('div',{className:'fields'},...Object.entries(draft.stdio?{id:'cid'}:{endpoint:'endpoint',id:'cid',bearerRef:'credential'}).map(([key,label])=>h('label',{key},t(label),h('input',{disabled:key==='id'&&editing,placeholder:key==='id'?connectionName()||t('autoName'):key==='endpoint'?'https://…/mcp':undefined,value:draft[key]??'',onChange:e=>setDraft({...draft,[key]:e.target.value})}),key==='bearerRef'?h('small',null,t('credentialHint')):null))),
      draft.stdio?h('div',{className:'fields'},
        ...['command','cwd'].map(key=>h('label',{key},t('launch_'+key),h('input',{value:draft.stdio[key],onChange:e=>launchField(key,e.target.value)}))),
        h('label',null,t('launch_args'),h('textarea',{value:argsText,onChange:e=>{approve(false);setArgs(e.target.value);}})),
        h('label',null,t('launch_env'),h('textarea',{value:envText,onChange:e=>{approve(false);setEnv(e.target.value);}})),
        h('label',null,h('input',{type:'checkbox',checked:approved,onChange:e=>approve(e.target.checked)}),t('approveLaunch'))):null,
      h('div',{className:'actions'},h('button',{disabled:!connectionName()||(draft.stdio?!approved:!draft.endpoint),onClick:persist},t(!connections.length&&!routes.length?'saveFirstConnection':'saveConnection')),h('button',{onClick:()=>setDraft(null)},t('cancel')))):
      h('button',{disabled:busy||!ready,onClick:()=>open(null)},t('addConnection')),
    message?h('p',{role:'status'},message):null);
}

function pollSettings(read,onValue,onError) {
  let active=true,timer;
  async function refresh() {
    try {
      const value=await read();
      if(active)onValue(value);
    } catch(error) {
      if(active)onError(error);
    } finally {
      if(active)timer=setTimeout(refresh,3500);
    }
  }
  refresh();
  return ()=>{active=false;clearTimeout(timer);};
}

function Page({form,t,api,navigate}) {
  const [rows,setRows]=useState(null),[picked,pick]=useState(''),[busy,setBusy]=useState(false);
  const [error,fail]=useState(''),[notice,tell]=useState(''),[epoch,refresh]=useState(0);
  const [editors,setEditors]=useState({}),[remove,setRemove]=useState(null);
  const [chatDrafts,setChatDrafts]=useState([]);
  const [draftsUnavailable,setDraftsUnavailable]=useState(false);
  const historyRef=React.useRef(null);
  const routeRefs=React.useRef(new Map());
  const [preferredConnection,setPreferredConnection]=useState('');
  function onConnectionHealth(id,ok){
    setPreferredConnection(previous=>ok?id:previous===id?'':previous);
  }
  const [locate,setLocate]=useState(null);
  const newEditorRef=React.useRef(null);
  useEffect(()=>{if(editors.new)newEditorRef.current?.scrollIntoView({block:'nearest'});},[editors.new]);
  const state=form?.state,value=state?.value??{},connections=value.connections??[],routes=value.subscriptions??[];
  const ready=state?.status==='ready'&&state.writable!==false;
  const draftKey=source=>source?'row:'+source.id:'new';
  function openEditor(source,copy=false,preferred,proposal){
    // First-connection save may finish before the host publishes the new form value.
    const available=preferred&&!connections.some(c=>c.id===preferred.id)?[...connections,preferred]:connections;
    const initialConnection=source?undefined:preferred?.id??connections.find(c=>c.id===preferredConnection)?.id;
    setEditors(old=>({...old,[draftKey(source)]:{source,copy,connections:available,initialConnection,proposal}}));
    tell('');setRemove(null);
  }
  function closeEditor(key){setEditors(old=>{const next={...old};delete next[key];return next;});}
  useEffect(()=>{
    if(!api){fail(t('offline'));setChatDrafts([]);setDraftsUnavailable(false);return;}
    const stopRows=pollSettings(()=>api.overview(),list=>{setRows(list);fail('');},e=>fail(String(e.message??e)));
    const stopDrafts=pollSettings(()=>api.chatDrafts(),drafts=>{
      setChatDrafts(drafts);setDraftsUnavailable(false);
    },()=>{setChatDrafts([]);setDraftsUnavailable(true);});
    return ()=>{stopRows();stopDrafts();};
  },[api,epoch]);
  async function save(key,list,revision){
    const ok=await form.mutate([{op:'set',path:[key],value:list}],revision);
    if(!ok)throw Error(t('stale'));
    refresh(n=>n+1);
  }
  async function act(fn){if(busy)return;setBusy(true);tell('');try{await fn();refresh(n=>n+1);}catch(e){tell(String(e.message??e));}finally{setBusy(false);}}
  const selected=rows?.find(r=>r.id===picked)??rows?.[0];
  const label=k=>k&&Object.hasOwn(words,k)?t(k):String(k??t('none'));
  function button(key,fn,disabled=false,style=''){return h('button',{type:'button',className:'op-'+key+' '+style,disabled:busy||disabled,onClick:fn},t(key));}
  async function commit(editor,draft,checkTarget) {
    if(busy)return;
    setBusy(true);
    try {
      const replace=editor.source&&!editor.copy;
      if(replace&&JSON.stringify(routes.find(r=>r.id===draft.id))!==JSON.stringify(editor.source))throw Error(t('staleDraft'));
      const connection=list=>list.find(c=>c.id===draft.connection);
      if(JSON.stringify(connection(editor.connections))!==JSON.stringify(connection(connections)))throw Error(t('staleDraft'));
      if(!replace&&routes.some(r=>r.id===draft.id))throw Error(t('duplicateId'));
      if(checkTarget)await checkTarget();
      await api.validateRoute(draft);
      await save('subscriptions',replace?routes.map(r=>r.id===draft.id?draft:r):[...routes,draft],state.revision);
      closeEditor(draftKey(editor.source));pick(draft.id);tell(t('ok'));
    }finally{setBusy(false);}
  }
  function renderEditor(key,row){
    const editor=editors[key];
    return editor?h(RouteEditor,{source:editor.source,copy:editor.copy,proposal:editor.proposal,connections:editor.connections,initialConnection:editor.initialConnection,api,t,row,showConnection:id=>setLocate({id}),
      pause:()=>act(async()=>{if(!await api.pause(row.id))throw Error(t('stale'));}),
      commit:(draft,checkTarget)=>commit(editor,draft,checkTarget),close:()=>closeEditor(key),busy:busy||!ready}):null;
  }
  function subscription(row) {
    const route=routes.find(r=>r.id===row.id),key='row:'+row.id;
    const paused=['blocked','cancelled'].includes(row.status);
    const review=remove?.id===row.id?remove:null;
    async function preview(){
      setRemove({id:row.id,revision:state.revision,...await api.reviewRemoval(row.id)});
    }
    async function finish(){
      try {
        if(review.revision!==state.revision)throw Error('removalChanged');
        await api.confirmRemoval({id:row.id,token:review.token});
      }catch(error){
        setRemove({...review,error:label(error.message)});
        return;
      }
      try {
        await save('subscriptions',routes.filter(r=>r.id!==row.id),review.revision);
        setRemove(null);
      }catch{
        setRemove({...review,error:t('removalSaveFailed')});
      }
    }
    return h('article',{className:'subscription'+(selected?.id===row.id?' current':''),key:row.id,onClick:e=>{if(!e.target.closest('button,input,select,textarea,a,summary,label,fieldset,.diagnostic'))pick(row.id);},'aria-label':row.id,tabIndex:-1,ref:el=>{if(el)routeRefs.current.set(row.id,el);else routeRefs.current.delete(row.id);}},
      h('div',{className:'ruleTop'},h('strong',{title:row.id},ruleTitle(route,t)??row.id),
        h('span',{className:'routeMeta'},h('i',{className:'signal '+row.status,'aria-hidden':true}),label(row.status))),
      h('div',{className:'ruleContext'},route?.connection?h('span',null,t('connection')+' · '+route.connection):null,
        route?.wake?h(React.Fragment,null,h('span',{className:'pill accent'},t('session')+' · '+row.sessionId),h('span',{className:'pill neutral'},label(route.sandboxMode??'read-only'))):h('span',{className:'pill neutral'},t('observe-only'))),
        h('div',{className:'actions'},
          row.status==='blocked'?button('pause',()=>act(()=>api.pause(row.id))):null,
          button(paused?'resume':'pause',()=>act(async()=>{if(!await api[paused?'resume':'pause'](row.id))throw Error(t('stale'));})),
          route?button('edit',()=>openEditor(route),!ready||!!editors[key]):null,
          h('button',{type:'button',className:'op-history'+(selected?.id===row.id?' active':''),'aria-label':t('history'),'aria-current':selected?.id===row.id||undefined,disabled:busy,onClick:()=>{pick(row.id);historyRef.current?.scrollIntoView({block:'start'});}},t('historyAction')),
          route?button('duplicate',()=>openEditor(route,true),!ready||!!editors[key]):null,
          route?button('delete',()=>act(preview),!ready||!!editors[key]||!!review):null),
      review?h('div',{className:'diagnostic '+(review.error||review.blocked?'danger':review.events?'warn':'info'),role:'group','aria-label':t('delete')+' '+row.id},
        h('strong',null,t('delete')+' '+row.id),
        h('p',null,review.error||t(review.blocked?'removalHeld':review.events?'removalQueued':'removalClean').replace('{n}',String(review.events))),
        h('div',{className:'actions'},review.blocked||review.error?button('refresh',()=>act(preview)):
          button(review.events?'skipAndRemove':'confirm',()=>act(finish),!ready,'dangerBtn'),button('cancel',()=>setRemove(null)))):null,
      row.lastError||row.waiting||row.activation||row.gaps||row.possibleGaps?h('div',{className:'diagnostic '+(row.lastError||row.status==='blocked'?'danger':row.waiting||row.gaps||row.possibleGaps?'warn':'info')},...[
        row.lastError&&label(row.lastError),row.waiting&&label(row.waiting),
        row.hostMode&&route&&t('modeComparison')+' · '+label(row.hostMode)+' / '+label(route.sandboxMode),
        row.waiting==='wake-limit'&&t('budgetHelp'),row.activation&&label(row.activation),
        row.gaps&&t('gap')+' · '+row.gaps,row.possibleGaps&&t('possibleGap')+' · '+row.possibleGaps,
      ].filter(Boolean).map((line,i)=>h('p',{key:i},line))):null,
      row.status==='cancelled'&&row.queue?.pending>0?h(PendingDisposition,{id:row.id,api,t,refresh:()=>refresh(n=>n+1)}):null,
      renderEditor(key,row));
  }
  const connectionPanel=h(Connections,{key:'connections',connections,routes,api,t,save,busy,ready:ready&&!!api,revision:state?.revision,startSubscription:c=>openEditor(null,false,c),creating:!!editors.new,locate,onConnectionHealth,showRoute:id=>{pick(id);focusEntry(routeRefs.current.get(id));}});
  return h('div',{className:'mcp-events'},
    h('header',{className:'heading pageHeading'},h('h3',null,t('eventSubscriptions'),rows?h('span',{className:'count'},rows.length):null),
      h('div',{className:'actions'},button('refresh',()=>refresh(x=>x+1)),button('add',()=>openEditor(null),!ready||!api||!connections.length||!!editors.new))),
    !connections.length?connectionPanel:null,
    h('div',{className:'ruleDesk'+(selected&&api&&!Object.keys(editors).length?' split':'')},
    h('section',{className:'ruleList','aria-label':t('subscriptions')},
      ...chatDrafts.filter(d=>!routes.some(r=>r.id===d.id)).map(d=>h('div',{key:d.id,className:'route'},
        h('div',null,h('strong',null,t('chatDraft')),h('div',{className:'routeMeta'},d.connection+' · '+d.event)),
        button('reviewDraft',()=>act(async()=>{
          let route;
          try{route=await api.readChatDraft(d.id);}catch(error){if(error.message==='chatDraftExpired')throw Error(t('chatDraftExpired'));throw error;}
          const connection=connections.find(c=>c.id===route.connection);
          if(!connection)throw Error(t('staleDraft'));
          openEditor(null,false,connection,route);
        }),!ready||!!editors.new))),
      draftsUnavailable&&!error?h('p',{className:'muted',role:'status'},t('draftsUnavailable')):null,
      error?h('p',{role:'alert'},error):null,
      !rows&&!error?h('p',{role:'status'},t('working')):rows?.length===0?h('p',{className:'muted'},t(connections.length?'noRoutes':'noSource')):null,
      editors.new?h('div',{ref:newEditorRef},renderEditor('new')):null,
      ...(rows??[]).map(subscription)),
    selected&&api?h('div',{className:'historyPane',ref:historyRef},h(EventHistory,{key:selected.id,id:selected.id,title:ruleTitle(routes.find(r=>r.id===selected.id),t),api,t,epoch,navigate})):null),
    connections.length?connectionPanel:null,
    api?h(DiagnosticReport,{api,t}):null,
    notice?h('p',{className:'notice',role:'status'},notice):null);
}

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

}});
