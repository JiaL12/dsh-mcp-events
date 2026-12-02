function Connections({connections,routes,api,t,save,busy,ready,revision}) {
  const [draft,setDraft]=useState(null),[editing,setEditing]=useState(false),[confirm,setConfirm]=useState('');
  const [argsText,setArgs]=useState('[]'),[envText,setEnv]=useState('{}'),[approved,approve]=useState(false);
  function launchField(field,value){approve(false);setDraft(old=>({...old,stdio:{...old.stdio,[field]:value}}));}
  const [base,setBase]=useState(null),[message,tell]=useState(''),[testing,setTesting]=useState(false);
  const [reports,setReports]=useState({});
  const [expanded,expand]=useState(connections.length===0);
  const dependencies=id=>routes.filter(route=>route.connection===id).map(route=>route.id);
  const signature=connection=>JSON.stringify([connection.id,connection.endpoint,connection.bearerRef,connection.stdio]);
  function forget(id){setReports(old=>Object.fromEntries(Object.entries(old).filter(([key])=>key!==id)));}
  function open(connection){setArgs(JSON.stringify(connection?.stdio?.args??[]));setEnv(JSON.stringify(connection?.stdio?.credentialEnv??{}));approve(false);setEditing(!!connection);setDraft({...connection});setBase(revision);tell('');setConfirm('');}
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
    return h('small',{role:report.error?'alert':'status'},(report.error&&(Object.hasOwn(words,report.error)?t(report.error):report.error))??(t('connected')+' · '+v.events+' '+t(v.events===1?'oneEvent':'eventTypes')+' · '+v.modes.join(', ')+' · '+v.elapsedMs+' ms'),' · ',report.at);
  }
  async function persist(){
    try {
      if(!editing&&connections.some(c=>c.id===draft.id))throw Error(t('duplicateId'));
      const entry={...draft};
      if(entry.stdio){
        if(!approved)throw Error(t('approveLaunch'));
        entry.stdio={...entry.stdio,args:JSON.parse(argsText),credentialEnv:JSON.parse(envText),authorized:true};
      }
      if(!entry.bearerRef)delete entry.bearerRef;
      await api.validateConnection(entry);
      await save('connections',editing?connections.map(c=>c.id===entry.id?entry:c):[...connections,entry],base);
      forget(entry.id);setDraft(null);tell(t('ok'));
    }catch(e){tell(e.message);}
  }
  return h('details',{className:'editor',open:expanded,onToggle:e=>expand(e.currentTarget.open)},h('summary',null,t('connections'),' · ',connections.length),
    ...connections.map(c=>h('div',{className:'route',key:c.id},h('div',null,h('strong',null,c.id),h('div',{className:'routeMeta'},c.stdio?'stdio':c.endpoint),testResult(c),dependencies(c.id).length?h('details',null,h('summary',null,t('usedBy')+' · '+dependencies(c.id).length),h('small',null,dependencies(c.id).join(', '))):null),
      h('div',{className:'actions'},h('button',{disabled:testing||busy,onClick:()=>test(c)},t('testConnection')),
        h('button',{disabled:busy||!ready||dependencies(c.id).length>0,title:dependencies(c.id).length>0?t('connectionInUse'):undefined,onClick:()=>open(c)},t('edit')),
        h('button',{disabled:busy||!ready||dependencies(c.id).length>0,title:dependencies(c.id).length>0?t('connectionInUse'):undefined,onClick:async()=>{
          if(confirm!==c.id){setConfirm(c.id);setBase(revision);return;}
          try {await save('connections',connections.filter(v=>v.id!==c.id),base);forget(c.id);setConfirm('');tell(t('ok'));}catch(e){tell(e.message);}
        }},t(confirm===c.id?'confirm':'drop')),confirm===c.id?h('button',{onClick:()=>setConfirm('')},t('cancel')):null))),
    draft?h('fieldset',{className:'formBody',disabled:busy||!ready},
      !editing?h('label',null,t('carrier'),h('select',{value:draft.stdio?'stdio':'http',onChange:e=>{
        setDraft(e.target.value==='stdio'?{id:draft.id,stdio:{command:'',cwd:''}}:{id:draft.id});
        approve(false);setArgs('[]');setEnv('{}');
      }},h('option',{value:'http'},'HTTP'),h('option',{value:'stdio'},'stdio'))):null,
      !editing&&!draft.stdio?h(HostConnectionPicker,{api,t,choose:server=>setDraft({...draft,id:draft.id||(/^[A-Za-z0-9._-]{1,128}$/.test(server.name)?server.name:''),endpoint:server.endpoint,bearerRef:server.bearerRef})}):null,
      h('div',{className:'fields'},...Object.entries(draft.stdio?{id:'cid'}:{id:'cid',endpoint:'endpoint',bearerRef:'credential'}).map(([key,label])=>h('label',{key},t(label),h('input',{disabled:key==='id'&&editing,value:draft[key]??'',onChange:e=>setDraft({...draft,[key]:e.target.value})})))),
      draft.stdio?h('div',{className:'fields'},
        ...['command','cwd'].map(key=>h('label',{key},t('launch_'+key),h('input',{value:draft.stdio[key],onChange:e=>launchField(key,e.target.value)}))),
        h('label',null,t('launch_args'),h('textarea',{value:argsText,onChange:e=>{approve(false);setArgs(e.target.value);}})),
        h('label',null,t('launch_env'),h('textarea',{value:envText,onChange:e=>{approve(false);setEnv(e.target.value);}})),
        h('label',null,h('input',{type:'checkbox',checked:approved,onChange:e=>approve(e.target.checked)}),t('approveLaunch'))):null,
      h('div',{className:'actions'},h('button',{disabled:!draft.id||(draft.stdio?!approved:!draft.endpoint),onClick:persist},t('saveConnection')),h('button',{onClick:()=>setDraft(null)},t('cancel')))):
      h('button',{disabled:busy||!ready,onClick:()=>open(null)},t('addConnection')),
    message?h('p',{role:'status'},message):null);
}

function Page({form,t,api,navigate}) {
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
        row.status==='blocked'?button('pause',()=>act(async()=>{await api.pause(row.id);})):null,
        button(['blocked','cancelled'].includes(row.status)?'resume':'pause',()=>act(async()=>{
          if(!await api[['blocked','cancelled'].includes(row.status)?'resume':'pause'](row.id))throw Error(t('stale'));})))),
    selected?h('div',{className:'selectedActions'},h('div',{className:'actions'},
      route?button('edit',()=>openEditor(route),!ready||!!editor):null,route?button('duplicate',()=>openEditor(route,true),!ready||!!editor):null,
      route?button(remove?.id===route.id?'confirm':'remove',()=>{if(remove?.id!==route.id){setRemove({id:route.id,revision:state.revision});return;}
        act(async()=>{await api.prepareRemoval(route.id);await save('subscriptions',routes.filter(r=>r.id!==route.id),remove.revision);setRemove(null);});},!ready||!!editor):null,
      remove?button('cancel',()=>setRemove(null)):null),
      selected.status==='cancelled'&&selected.queue?.pending>0?h(PendingDisposition,{key:selected.id,id:selected.id,api,t,refresh:()=>refresh(n=>n+1)}):null,
      selected.lastError||selected.waiting||selected.activation||selected.gaps||selected.possibleGaps?h('div',{className:'diagnostic'},...[
        selected.lastError&&label(selected.lastError),selected.waiting&&label(selected.waiting),selected.waiting==='wake-limit'&&t('budgetHelp'),selected.activation&&label(selected.activation),
        selected.gaps&&t('gap')+' · '+selected.gaps,selected.possibleGaps&&t('possibleGap')+' · '+selected.possibleGaps,
      ].filter(Boolean).map((line,i)=>h('p',{key:i},line))):null):null),
    editor?h('section',null,h(RouteEditor,{key:(editor.source?.id??'new')+'-'+editor.copy,source:editor.source,copy:editor.copy,connections,api,t,commit,close:()=>setEditor(null),busy:busy||!ready})):null,
    selected&&api?h(EventHistory,{key:selected.id,id:selected.id,api,t,epoch,navigate}):null,
    api?h(DiagnosticReport,{api,t}):null,
    notice?h('p',{className:'notice',role:'status'},notice):null);
}
