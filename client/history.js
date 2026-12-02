function EventHistory({id,api,t,epoch,navigate}) {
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
      row.attempts>0 || row.dispatch_ms!=null ? h(ReceiptLink,{id,seq:row.seq,api,t,navigate}):null,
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
