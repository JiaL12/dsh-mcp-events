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
