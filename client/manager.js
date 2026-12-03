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
