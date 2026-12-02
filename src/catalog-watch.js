import {setTimeout as delay} from 'node:timers/promises';

// One listener belongs to the open operator view. A notice is an invalidation,
// never a descriptor or a business event. Re-read after ack to cover the race
// between the initial snapshot and the listener becoming active.
export async function* catalogUpdates({signal,snapshot,request,ackTimeout}) {
  let failures=0;
  while (!signal.aborted) {
    const local=new AbortController();
    const active=AbortSignal.any([signal,local.signal]);
    let wake=Promise.withResolvers(),dirty=false,ack=false,declined=false,failure;
    const error=code=>Object.assign(new Error(code),{code});
    const timer=setTimeout(()=>local.abort(error('CATALOG_ACK_TIMEOUT')),ackTimeout);
    const notify=()=>wake.resolve();
    active.addEventListener('abort',notify,{once:true});
    const stream=request('subscriptions/listen',{notifications:{eventsListChanged:true}},active,{},(method,params)=>{
      if (method==='notifications/subscriptions/acknowledged' && !ack) {
        ack=true;
        clearTimeout(timer);
        if (params?.notifications?.eventsListChanged!==true) {
          declined=true;
          local.abort();
          return;
        }
      } else if (!ack || method!=='notifications/events/list_changed') {
        throw error('INVALID_CATALOG_NOTIFICATION');
      }
      dirty=true;
      notify();
    }).then(()=>{failure=error('CATALOG_STREAM_ENDED');},reason=>{failure=reason;}).finally(notify);
    try {
      let lastRefresh=0;
      while (!active.aborted && !failure) {
        if (!dirty) await wake.promise;
        wake=Promise.withResolvers();
        if (active.aborted || failure) break;
        // Coalesce bursts while retaining a notice that arrives during list().
        const wait=lastRefresh+500-performance.now();
        if (lastRefresh && wait>0) await delay(wait,undefined,{signal:active});
        dirty=false;
        const catalog=await snapshot();
        if (active.aborted || failure) break;
        lastRefresh=performance.now();
        yield catalog;
      }
      if (signal.aborted || declined) return;
      const problem=failure??active.reason;
      const code=problem?.code;
      if (['HTTP_401','HTTP_403','MISSING_OR_INVALID_BEARER','INVALID_CATALOG_NOTIFICATION','WRONG_STREAM',
        'FRAME_TOO_LARGE','INVALID_STREAM'].includes(code) || typeof code==='number' || ++failures>3)
        throw problem;
    } finally {
      clearTimeout(timer);
      active.removeEventListener('abort',notify);
      local.abort();
      await stream;
    }
    await delay(Math.min(8000,1000*2**(failures-1)),undefined,{signal});
  }
}
