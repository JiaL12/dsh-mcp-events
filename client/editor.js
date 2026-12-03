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
