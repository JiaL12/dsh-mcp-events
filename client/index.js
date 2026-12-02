window.__ModuleLoader__.load({id:"dsh-mcp-events",factory(require){
// Kept in the browser bundle by scripts/build-client.mjs.
const codec = (name,parse) => ({mode:'strict',typeSymbol:'dsh-mcp-events#'+name,create:()=>({parse})});
const identifier = codec('Identifier',value=>{
  if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(value)) throw Error('Invalid identifier');
  return value;
});
const descriptors = ['snapshot','pause','resume','discover','describe','validateRoute','validateConnection','history','targets','prepareRemoval','describeRoute','testConnection','overview'].map(method=>({
  id:'dsh-mcp-events#mcpEventsControl/'+method, service:'mcpEventsControl',namespace:'mcpEventsControl',method,
  invocation:{kind:'direct'},result:codec('Result',value=>value),
  parameters:['snapshot','overview','targets'].includes(method)?[]:[{name:'id',wire:'id',source:'json',codec:method.startsWith('validate') || method==='history'?codec('Draft',v=>{if(!v || typeof v!=='object' || Array.isArray(v) || JSON.stringify(v).length>16000)throw Error('Invalid draft');return v;}):identifier}],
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
  return h('div',null,h('div',{className:'fields'},...leaves(schema).map(({path,type,field})=>{
    const value=path.split('.').reduce((o,k)=>o?.[k],data);
    if(type==='array'||type==='null')return null;
    const select=field.enum??(type==='boolean'?[true,false]:null);
    return h('label',{key:path},path,
      select?h('select',{disabled:disabled||!data,value:value===undefined?'':JSON.stringify(value),onChange:e=>setValue(path,e.target.value?JSON.parse(e.target.value):undefined)},
        h('option',{value:''},t('select')),...select.map(v=>h('option',{key:JSON.stringify(v),value:JSON.stringify(v)},String(v)))):
      h('input',{disabled:disabled||!data,type:['integer','number'].includes(type)?'number':'text',value:value??'',onChange:e=>setValue(path,e.target.value===''?undefined:type==='string'?e.target.value:Number(e.target.value))}));
  })),h('details',{className:'editor'},h('summary',null,t('filter')),h('textarea',{'aria-label':t('filter'),rows:3,value:text,disabled,onChange:e=>setText(e.target.value)})));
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
function presetRoute(event) {
  if(event==='github.issues')return {event,arguments:{repository:'',actions:['opened']},issue:{repository:''},instruction:'Read the referenced issue and prepare a diagnostic summary. Do not post a reply.'};
  return structuredClone(scenarioPresets.find(p=>p.event===event));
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

function RouteEditor({source,copy,connections,api,t,commit,close,busy}) {
  const fixed=Boolean(source&&!copy);
  const [draft,setDraft]=useState(()=>routeDraft(source,connections[0]?.id??'',copy));
  const [catalog,setCatalog]=useState(null),[catalogError,showCatalogError]=useState(''),[epoch,reload]=useState(0);
  const [targets,setTargets]=useState({sessions:[],workspaces:[]}),[targetError,showTargetError]=useState('');
  const [argsText,setArgs]=useState(()=>JSON.stringify(draft.arguments??{},null,2));
  const [sample,setSample]=useState(''),[sampleMode,setSampleMode]=useState('data'),[preview,setPreview]=useState('');
  const [error,setError]=useState(''),[preset,setPreset]=useState('');
  const patch=fields=>{setDraft(old=>({...old,...fields}));setPreview('');setError('');};
  useEffect(()=>{
    let active=true;setCatalog(null);showCatalogError('');
    const request=draft.connection?api.describe(draft.connection):source?.endpoint?api.describeRoute(source.id):null;
    if(request)request.then(v=>{if(active)setCatalog(v);},e=>{if(active)showCatalogError(e.message);});
    else setCatalog([]);
    return ()=>{active=false;};
  },[draft.connection,source,epoch,api]);
  useEffect(()=>{let active=true;api.targets().then(v=>{if(active)setTargets(v);},e=>{if(active)showTargetError(e.message);});return()=>{active=false;};},[api]);
  const descriptor=catalog?.find(e=>e.name===draft.event);
  const validSchema=descriptor&&!descriptor.unsupported;
  const input=(key,label,props={})=>h('label',{key},t(label),h('input',{...props,value:draft[key]??'',onChange:e=>patch({[key]:e.target.value})}));
  const check=(key,label)=>h('label',{className:'check'},h('input',{type:'checkbox',checked:!!draft[key],onChange:e=>patch({[key]:e.target.checked})}),t(label));
  const action=(key,fn,disabled=false)=>h('button',{type:'button',disabled:disabled||busy,onClick:fn},t(key));
  function selectEvent(event,usePreset=false) {
    const fields=usePreset?presetRoute(event):{event};
    patch({issue:undefined,projection:undefined,webhook:undefined,transport:'auto',schedule:undefined,instruction:'',wake:false,...fields});
    setArgs(JSON.stringify(fields.arguments??{},null,2));setPreset(usePreset?event:'');setSample('');
  }
  function assemble() {
    if(!validSchema)throw Error(descriptor?.unsupported??t('noDescriptor'));
    const route={...draft,arguments:jsonObject(argsText,t)};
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
  const schedule=draft.schedule??{};
  const scheduling=(key,value)=>patch({schedule:{...schedule,[key]:value}});
  const outputNames=draft.projection?Object.keys(draft.projection.fields):draft.issue?['repository','number','action']:[];
  return h('fieldset',{className:'formBody',disabled:busy},
    h('div',{className:'heading'},h('h4',null,t(fixed?'edit':copy?'duplicate':'add')),action('cancel',close)),
    fixed?h('p',{className:'muted'},t('editHint')):null,
    h('div',{className:'fields'},
      h('label',null,t('connection'),h('select',{disabled:fixed,value:draft.connection??'',onChange:e=>{selectEvent('');patch({connection:e.target.value});}},h('option',{value:''},source?.endpoint??t('select')),...connections.map(c=>h('option',{key:c.id},c.id)))),
      input('id','id',{disabled:fixed,maxLength:128})),
    catalogError?h('div',{role:'alert'},catalogError,' ',action('refresh',()=>reload(n=>n+1))):null,
    !draft.connection&&!source?.endpoint?h('p',null,t('noSource')):catalog===null&&!catalogError?h('p',{role:'status'},t('discovering')):null,
    catalog?.length===0&&draft.connection?h('p',null,t('noEvents')):null,
    h('div',{className:'fields'},h('label',null,t('event'),h('select',{disabled:fixed||!catalog?.length,value:draft.event??'',onChange:e=>selectEvent(e.target.value)},h('option',{value:''},t('select')),...(catalog??[]).map(e=>h('option',{key:e.name},e.name)))),
      !fixed&&catalog?.some(d=>Object.hasOwn(presetInfo,d.name))?h('label',null,t('preset'),h('select',{value:preset,onChange:e=>{if(e.target.value)selectEvent(e.target.value,true);else setPreset('');}},h('option',{value:''},t('select')),...catalog.filter(d=>Object.hasOwn(presetInfo,d.name)).map(d=>h('option',{key:d.name,value:d.name},t('preset-'+d.name))))):null),
    preset?h('p',{className:'muted'},t('upstream-'+preset)):null,
    descriptor?.unsupported?h('p',{role:'alert'},descriptor.unsupported):null,
    validSchema?h(React.Fragment,null,
      draft.event==='github.issues'?h('label',null,t('project'),h('input',{value:draft.issue?.repository??'',disabled:fixed,onChange:e=>patch({issue:{...draft.issue,repository:e.target.value}})})):null,
      !(draft.event==='github.issues'&&draft.issue)?h(SubscriptionArguments,{schema:descriptor.inputSchema,text:argsText,setText:v=>{setArgs(v);setPreview('');},disabled:fixed,t}):null,
      h('details',{className:'editor'},h('summary',null,t('inputFields')),h('pre',null,JSON.stringify(descriptor.inputSchema,null,2))),
      h('details',{className:'editor'},h('summary',null,t('mapping')),
        h('label',{className:'check'},h('input',{type:'checkbox',checked:!!draft.projection,onChange:e=>patch({projection:e.target.checked?{fields:{},where:[]}:undefined})}),t('customMapping')),
        draft.projection?h(ProjectionEditor,{projection:draft.projection,schema:descriptor.payloadSchema,update:v=>patch({projection:v}),t}):null,
        h('label',null,t('sample'),h('textarea',{rows:3,maxLength:65536,value:sample,onChange:e=>{setSample(e.target.value);setPreview('');}})),
        h('div',{className:'actions'},h('select',{'aria-label':t('sampleFormat'),value:sampleMode,onChange:e=>{setSampleMode(e.target.value);setPreview('');}},h('option',{value:'data'},t('payload')),h('option',{value:'envelope'},t('envelope'))),action('preview',previewSample,!sample)),
        preview?h('pre',{role:'status'},preview):null),
      h('h4',null,t('destination')),targetError?h('p',{role:'alert'},targetError):null,
      h('div',{className:'fields'},
        h('label',null,t('session'),h('input',{list:'mcp-event-sessions',disabled:fixed,value:draft.sessionId,onChange:e=>{
          const id=e.target.value,target=targets.sessions.find(s=>s.id===id);patch({sessionId:id,...(target?.workspace?{workspace:target.workspace}:{})});}})),
        h('datalist',{id:'mcp-event-sessions'},...targets.sessions.map(s=>h('option',{key:s.id,value:s.id},s.workspace))),
        input('workspace','workspace',{list:'mcp-event-workspaces',disabled:fixed}),h('datalist',{id:'mcp-event-workspaces'},...targets.workspaces.map(w=>h('option',{key:w,value:w}))),
        h('label',null,t('mode'),h('select',{value:draft.sandboxMode,disabled:fixed,onChange:e=>patch({sandboxMode:e.target.value})},...['read-only','workspace-write'].map(v=>h('option',{key:v},v))))),
      check('wake','wake'),draft.wake?h('div',null,check('createSession','create'),h('label',null,t('template'),h('textarea',{rows:3,maxLength:2000,value:draft.instruction??'',onChange:e=>patch({instruction:e.target.value})}))):null,
      h('details',{className:'editor'},h('summary',null,t('advancedOptions')),
        h('div',{className:'fields'},h('label',null,t('transport'),h('select',{value:draft.transport??'auto',onChange:e=>patch({transport:e.target.value})},...['auto',...descriptor.delivery].map(v=>h('option',{key:v},v)))),
          h('label',null,t('maxWakes'),h('input',{type:'number',min:1,max:100,step:1,value:draft.maxWakes??'',onChange:e=>patch({maxWakes:e.target.value===''?undefined:Number(e.target.value)})})),
          h('label',null,t('maxAge'),h('input',{type:'number',min:0,step:1,value:draft.maxAgeMs??'',onChange:e=>patch({maxAgeMs:e.target.value===''?undefined:Number(e.target.value)})})),
          ...(draft.transport==='webhook'?Object.entries({url:'callback',port:'port',path:'path',secretRef:'secretRef'}).map(([k,label])=>h('label',{key:k},t(label),h('input',{value:draft.webhook?.[k]??'',onChange:e=>patch({webhook:{...draft.webhook,[k]:k==='port'?Number(e.target.value):e.target.value}})}))):[])),
        h('div',{className:'fields'},h('label',null,t('filename'),h('input',{value:draft.verify?.file??'',onChange:e=>patch({verify:e.target.value?{...draft.verify,file:e.target.value}:undefined})})),
          draft.verify?h('label',null,t('contains'),h('input',{value:draft.verify.contains??'',onChange:e=>patch({verify:{...draft.verify,contains:e.target.value}})})):null),
        h('h4',null,t('advanced')),h('label',null,t('by'),h('select',{value:schedule.by??'',onChange:e=>scheduling('by',e.target.value||undefined)},h('option',{value:''},t('select')),...outputNames.map(v=>h('option',{key:v},v)))),
        h('label',{className:'check'},h('input',{type:'checkbox',checked:!!schedule.merge,onChange:e=>patch({schedule:{...schedule,merge:e.target.checked,debounceMs:e.target.checked?(schedule.debounceMs||1000):0}})}),t('merge')),
        h('div',{className:'fields'},...Object.entries({...(schedule.merge?{debounceMs:'debounce'}:{}),priority:'priority',expiresMs:'expiry'}).map(([key,label])=>h('label',{key},t(label),h('input',{type:'number',min:0,value:schedule[key]??'',onChange:e=>scheduling(key,Number(e.target.value))}))))),
      error?h('p',{role:'alert'},error):null,
      action('save',async()=>{try{await commit(assemble());}catch(e){setError(e.message);}},!draft.id||!draft.workspace||!draft.sessionId)):null);
}

function EventHistory({id,api,t,epoch}) {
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
    return h('details',null,h('summary',null,row.issue_number?'#'+row.issue_number:row.key.slice(0,12)),
      h('dl',null,...fields.map(([key,value])=>h(React.Fragment,{key},h('dt',null,t(key)),h('dd',null,key==='reason'||key==='taskReason'?label(value):String(value))))),
      row.held?h('p',null,t('awaiting-idle')):null,
      row.task==='unknown'||row.reason==='handoff-unconfirmed'?h('p',{className:'diagnostic'},t('unknownHelp')):null,h('strong',null,t('persistedFields')),data==null?h('p',null,t('pruned')):h('pre',null,JSON.stringify(data,null,2)));
  }
  return h('section',null,h('h4',null,t('history'),' · ',id),
    h('form',{className:'actions',onSubmit:e=>{e.preventDefault();setQuery(search.trim());setPages([null]);}},
      h('input',{type:'search','aria-label':t('search'),placeholder:t('search'),maxLength:128,value:search,onChange:e=>{setSearch(e.target.value);if(!e.target.value){setQuery('');setPages([null]);}}}),
      h('button',{type:'submit'},t('search')),h('select',{'aria-label':t('status'),value:status,onChange:e=>{setStatus(e.target.value);setPages([null]);}},
        ...['all','pending','dispatching','delivered','rejected','tracking','completed','failed','unknown','verified'].map(s=>h('option',{key:s,value:s},t(s))))),
    error?h('div',{className:'actions'},h('p',{role:'alert'},error),h('button',{onClick:()=>reload(n=>n+1)},t('reloadHistory'))):null,!result&&!error?h('p',{role:'status'},t('working')):null,
    result?.rows.length?h('div',{className:'scroll'},h('table',null,h('thead',null,h('tr',null,...['received','identity','delivery','task','result'].map(k=>h('th',{key:k},t(k))))),
      h('tbody',null,...result.rows.map(row=>h('tr',{key:row.seq},h('td',null,new Date(row.received_at).toLocaleString()),h('td',null,details(row)),
        h('td',null,label(row.reason==='observe-only'?'observe-only':row.reason==='handoff-unconfirmed'?'unknown':row.state)),h('td',null,label(row.task)),h('td',null,label(row.verification))))))):
      result?h('div',null,h('p',{className:'muted'},t(result.partial?'noPageMatch':query||status!=='all'?'noMatch':'noHistory')),
        query||status!=='all'?h('button',{onClick:()=>{setSearch('');setQuery('');setStatus('all');setPages([null]);}},t('clearFilters')):null):null,
    (pages.length>1||result?.nextBefore!=null)?h('div',{className:'actions'},h('button',{type:'button',disabled:pages.length===1,onClick:()=>setPages(p=>p.slice(0,-1))},t('previous')),
      h('span',null,t('page'),' ',pages.length),h('button',{type:'button',disabled:result?.nextBefore==null,onClick:()=>setPages(p=>[...p,result.nextBefore])},t('next'))):null);
}

function Connections({connections,routes,api,t,save,busy,ready,revision}) {
  const [draft,setDraft]=useState(null),[editing,setEditing]=useState(false),[confirm,setConfirm]=useState('');
  const [base,setBase]=useState(null),[message,tell]=useState(''),[testing,setTesting]=useState(false);
  const [reports,setReports]=useState({});
  const dependencies=id=>routes.filter(route=>route.connection===id).map(route=>route.id);
  const signature=connection=>JSON.stringify([connection.id,connection.endpoint,connection.bearerRef]);
  function forget(id){setReports(old=>Object.fromEntries(Object.entries(old).filter(([key])=>key!==id)));}
  function open(connection){setEditing(!!connection);setDraft({...connection});setBase(revision);tell('');setConfirm('');}
  async function test(connection){
    setTesting(connection.id);tell('');
    const binding=signature(connection);
    let report;
    try{report={value:await api.testConnection(connection.id)};}
    catch(error){report={error:error.message};}
    setReports(previous=>({...previous,[connection.id]:{...report,binding,at:new Date().toLocaleTimeString()}}));
    setTesting(false);
  }
  function testResult(connection){
    if(testing===connection.id)return h('small',{role:'status'},t('working'));
    const report=reports[connection.id];
    if(!report||report.binding!==signature(connection))return null;
    const v=report.value;
    return h('small',{role:report.error?'alert':'status'},report.error??(t('connected')+' · '+v.events+' '+t('eventTypes')+' · '+v.modes.join(', ')+' · '+v.elapsedMs+' ms'),' · ',report.at);
  }
  async function persist(){
    try {
      if(!editing&&connections.some(c=>c.id===draft.id))throw Error(t('duplicateId'));
      const entry={...draft};
      if(!entry.bearerRef)delete entry.bearerRef;
      await api.validateConnection(entry);
      await save('connections',editing?connections.map(c=>c.id===entry.id?entry:c):[...connections,entry],base);
      forget(entry.id);setDraft(null);tell(t('ok'));
    }catch(e){tell(e.message);}
  }
  return h('details',{className:'editor'},h('summary',null,t('connections'),' · ',connections.length),
    ...connections.map(c=>h('div',{className:'route',key:c.id},h('div',null,h('strong',null,c.id),h('div',{className:'routeMeta'},c.endpoint),testResult(c),dependencies(c.id).length?h('details',null,h('summary',null,t('usedBy')+' · '+dependencies(c.id).length),h('small',null,dependencies(c.id).join(', '))):null),
      h('div',{className:'actions'},h('button',{disabled:testing||busy,onClick:()=>test(c)},t('testConnection')),
        h('button',{disabled:busy||!ready||dependencies(c.id).length>0,title:dependencies(c.id).length>0?t('connectionInUse'):undefined,onClick:()=>open(c)},t('edit')),
        h('button',{disabled:busy||!ready||dependencies(c.id).length>0,title:dependencies(c.id).length>0?t('connectionInUse'):undefined,onClick:async()=>{
          if(confirm!==c.id){setConfirm(c.id);setBase(revision);return;}
          try {await save('connections',connections.filter(v=>v.id!==c.id),base);forget(c.id);setConfirm('');tell(t('ok'));}catch(e){tell(e.message);}
        }},t(confirm===c.id?'confirm':'drop')),confirm===c.id?h('button',{onClick:()=>setConfirm('')},t('cancel')):null))),
    draft?h('fieldset',{className:'formBody',disabled:busy||!ready},
      h('div',{className:'fields'},...Object.entries({id:'cid',endpoint:'endpoint',bearerRef:'credential'}).map(([key,label])=>h('label',{key},t(label),h('input',{disabled:key==='id'&&editing,value:draft[key]??'',onChange:e=>setDraft({...draft,[key]:e.target.value})})))),
      h('div',{className:'actions'},h('button',{disabled:!draft.id||!draft.endpoint,onClick:persist},t('saveConnection')),h('button',{onClick:()=>setDraft(null)},t('cancel')))):
      h('button',{disabled:busy||!ready,onClick:()=>open(null)},t('addConnection')),
    message?h('p',{role:'status'},message):null);
}

function Page({form,t,api}) {
  const [rows,setRows]=useState(null),[picked,pick]=useState(''),[busy,setBusy]=useState(false);
  const [error,fail]=useState(''),[notice,tell]=useState(''),[epoch,refresh]=useState(0);
  const [editor,setEditor]=useState(null),[remove,setRemove]=useState(null);
  const state=form?.state,value=state?.value??{},connections=value.connections??[],routes=value.subscriptions??[];
  const ready=state?.status==='ready'&&state.writable!==false;
  function openEditor(source,copy=false){setEditor({source,copy,revision:state.revision});tell('');setRemove(null);}
  useEffect(()=>{
    let active=true,timer;
    async function read(){try{if(!api)throw Error(t('offline'));const list=await api.overview();if(active){setRows(list);fail('');}}
      catch(e){if(active)fail(String(e.message??e));}finally{if(active)timer=setTimeout(read,3500);}}
    read();return()=>{active=false;clearTimeout(timer);};
  },[api,epoch]);
  async function save(key,list,revision){
    const ok=await form.mutate([{op:'set',path:[key],value:list}],revision);
    if(!ok)throw Error(t('stale'));
    refresh(n=>n+1);
  }
  async function act(fn){if(busy)return;setBusy(true);tell('');try{await fn();refresh(n=>n+1);}catch(e){tell(String(e.message??e));}finally{setBusy(false);}}
  const selected=rows?.find(r=>r.id===picked)??rows?.[0];
  const route=routes.find(r=>r.id===selected?.id);
  const label=k=>k&&Object.hasOwn(words,k)?t(k):String(k??t('none'));
  function button(key,fn,disabled=false){return h('button',{type:'button',disabled:busy||disabled,onClick:fn},t(key));}
  async function commit(draft) {
    if(busy)return;
    setBusy(true);
    try {
      const replace=editor.source&&!editor.copy;
      if(!replace&&routes.some(r=>r.id===draft.id))throw Error(t('duplicateId'));
      await api.validateRoute(draft);
      await save('subscriptions',replace?routes.map(r=>r.id===draft.id?draft:r):[...routes,draft],editor.revision);
      setEditor(null);pick(draft.id);tell(t('ok'));
    }finally{setBusy(false);}
  }
  return h('div',{className:'mcp-events'},
    h(Connections,{connections,routes,api,t,save,busy,ready:ready&&!!api,revision:state?.revision}),
    h('section',null,h('div',{className:'heading'},h('h4',null,t('subscriptions')),h('div',{className:'actions'},button('refresh',()=>refresh(x=>x+1)),button('add',()=>openEditor(null),!ready||!api||!connections.length||!!editor))),
      error?h('p',{role:'alert'},error):null,
      !rows&&!error?h('p',{role:'status'},t('working')):rows?.length===0?h('p',{className:'muted'},t(connections.length?'noRoutes':'noSource')):null,
      ...(rows??[]).map(row=>h('div',{className:'route',key:row.id},h('div',null,
        h('button',{className:row===selected?'routeName chosen':'routeName','aria-pressed':row===selected,onClick:()=>{pick(row.id);setRemove(null);}},row.id),
        h('div',{className:'routeMeta'},h('i',{className:'signal '+row.status,'aria-hidden':true}),label(row.status),row.transport?' · '+row.transport:'',' · ',row.sessionId)),
        button(['blocked','cancelled'].includes(row.status)?'resume':'pause',()=>act(async()=>{
          if(!await api[['blocked','cancelled'].includes(row.status)?'resume':'pause'](row.id))throw Error(t('stale'));})))),
    selected?h('div',{className:'selectedActions'},h('div',{className:'actions'},
      route?button('edit',()=>openEditor(route),!ready||!!editor):null,route?button('duplicate',()=>openEditor(route,true),!ready||!!editor):null,
      route?button(remove?.id===route.id?'confirm':'remove',()=>{if(remove?.id!==route.id){setRemove({id:route.id,revision:state.revision});return;}
        act(async()=>{await api.prepareRemoval(route.id);await save('subscriptions',routes.filter(r=>r.id!==route.id),remove.revision);setRemove(null);});},!ready||!!editor):null,
      remove?button('cancel',()=>setRemove(null)):null),
      selected.lastError||selected.waiting||selected.activation||selected.gaps||selected.possibleGaps?h('div',{className:'diagnostic'},...[
        selected.lastError,selected.waiting&&label(selected.waiting),selected.waiting==='wake-limit'&&t('budgetHelp'),selected.activation&&label(selected.activation),
        selected.gaps&&t('gap')+' · '+selected.gaps,selected.possibleGaps&&t('possibleGap')+' · '+selected.possibleGaps,
      ].filter(Boolean).map((line,i)=>h('p',{key:i},line))):null):null),
    editor?h('section',null,h(RouteEditor,{key:(editor.source?.id??'new')+'-'+editor.copy,source:editor.source,copy:editor.copy,connections,api,t,commit,close:()=>setEditor(null),busy:busy||!ready})):null,
    selected&&api?h(EventHistory,{key:selected.id,id:selected.id,api,t,epoch}):null,
    notice?h('p',{className:'notice',role:'status'},notice):null);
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

}});
