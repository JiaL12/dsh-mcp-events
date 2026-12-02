function openReceiptSession(ctx,id){
    const sessions=ctx.get('sessions')?.list?.getSnapshot(), workspaces=ctx.get('workspaces')?.list?.getSnapshot();
    const navigation=ctx.get('uiWorkspace');
    if(sessions?.phase==='pending'||workspaces?.phase==='pending'||!navigation||!sessions?.ids?.includes(id)||workspaces?.state==='error'||!workspaces?.archivedSessionIds||workspaces.archivedSessionIds.includes(id))return false;
    navigation.openSession(id);return true;
  }

function HostConnectionPicker({api,t,choose}) {
  const [listing,setListing]=useState(null),[error,fail]=useState(''),[busy,setBusy]=useState(false);
  async function load() {
    setBusy(true);fail('');
    try {setListing(await api.hostConnections());} catch(e){fail(e.message);}
    finally{setBusy(false);}
  }
  if(!listing)return h('div',{className:'actions'},h('button',{type:'button',disabled:busy,onClick:load},t(busy?'working':'importNative')),
    error?h('span',{role:'alert'},error):null);
  if(!listing.available||!listing.servers.length)return h('small',null,t('noHostConnections'));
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
      h('strong',null,t('decision-'+visible.result.decision)),h('div',null,visible.result.sessionId,' · ',visible.result.sandboxMode,' · ',visible.result.transport),
      visible.result.reason?h('p',null,visible.result.reason):null,visible.result.projected?h('pre',null,JSON.stringify(visible.result.projected,null,2)):null):null);
}

