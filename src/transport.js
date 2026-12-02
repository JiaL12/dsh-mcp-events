import {selectTransport} from './delivery-mode.js';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {McpError,validateOccurrence} from './mcp.js';
import {inspectSchema,matchesSchema,bindPolicy} from './projection.js';
import {selectedData} from './event-data.js';
import {webhook} from './webhook.js';

export async function acquire(state,{client,secret,preference,store,note,errorCode}) {
  const {route,abort:{signal}}=state;
  const cursor=()=>store.subscription(route.id).cursor;
  const notice=code=>{state.pollError=code;note(state,'transport-warning',{code});};
  let descriptor;
  let firstCheckpoint=true;
  let failures = 0;
  let nextPoll = 0;
  while (!signal.aborted) {
    if (Date.now() >= nextPoll && state.status !== 'blocked') {
      try {
        if (!descriptor) {
          firstCheckpoint=true;
          const catalog = await client.discover(signal,code => note(state,'catalog-descriptor-rejected',{code}));
          state.catalog = [...catalog.keys()];
          descriptor = catalog.get(route.event);
          if (descriptor && route.projection) {
            try {
              inspectSchema(descriptor.inputSchema);bindPolicy(descriptor.payloadSchema,route.projection);
              if(!matchesSchema(descriptor.inputSchema,route.args))throw Error('invalid-arguments');
            }catch(error){state.status='blocked';throw new McpError('SCHEMA_POLICY_'+error.message);}
          }
          const modes=descriptor?.delivery??[];
          state.availableModes=modes.filter(m=>['poll','push','webhook'].includes(m));
          state.transport=selectTransport(modes,preference);
          if(!modes.includes(state.transport))throw new McpError('TRANSPORT_UNAVAILABLE');
        }
        function commit(result,deliveryIds=[]){
          signal.throwIfAborted();
          const checkpoint=result.cursor??null;
          if(checkpoint!==null && (typeof checkpoint!=='string'||Buffer.byteLength(checkpoint)>131072))throw new McpError('INVALID_CURSOR');
          const batch=result.events.map(event=>{
            validateOccurrence(event,route.event);
            const projected=selectedData(route,descriptor,event.data);
            return {key:createHash('sha256').update(event.eventId).digest('hex'),timestamp:event.timestamp,...projected,rejection:projected.rejection??(!route.wake?'observe-only':undefined)};
          });
          // Separate upstream authorization from local capacity. Even if the new
          // page fills the queue, existing work must be able to drain.
          if(state.reauthorizing && !result.controlOnly){
            store.setEnabled(route.id,true);
            state.reauthorizing=false;
          }
          const saved=store.accept(route.id,cursor(),checkpoint,batch,result.truncated,
            {deliveryIds,firstCheckpoint,controlOnly:result.controlOnly,terminate:result.terminate,
              pendingChallenge:state.reauthorizing && result.controlOnly && !result.terminate});
          if(!result.controlOnly)firstCheckpoint=false;
          if(batch.length||result.truncated)note(state,'ingress-committed',{...saved,gap:!!result.truncated});
          return saved;
        }
        const connected=()=>{state.status=state.transport==='poll'?'polling':'connected';state.pollError=undefined;failures=0;};
        if(state.transport==='push'){
          await client.stream(descriptor,route.args,cursor(),signal,result=>{commit(result);connected();},notice);
          continue;
        }else if(state.transport==='webhook'){
          await webhook({route:{...route,webhook:preference.webhook},descriptor,client,signal,secret,commit,cursor,notice,ready:connected});
          continue;
        }
        const prior=cursor();
        const result=await client.poll(descriptor,route.args,prior,signal);
        const resultState=commit(result);
        state.polls++;connected();
        const advanced=result.cursor!==null && prior!==result.cursor;
        if(result.hasMore && !advanced)notice('NON_ADVANCING_CURSOR');
        nextPoll=Date.now()+(result.hasMore && advanced ? 0 : Math.max(route.pollFloorMs,result.nextPollMs));
        if (result.hasMore || resultState.added) continue;
      } catch (error) {
        if (signal.aborted) break;
        const code=errorCode(error);
        state.pollError=code;
        if(['EVENT_TERMINATED','HTTP_401','HTTP_403','STDIO_CREDENTIAL_UNAVAILABLE','MISSING_OR_INVALID_BEARER',-32024].includes(code))store.setEnabled(route.id,false);
        note(state,'transport-error',{code});
        if (state.status==='blocked' || ['HTTP_401','HTTP_403',-32024,-32601,-32602,-32023,-32026,'EVENTS_NOT_ADVERTISED','EVENT_TERMINATED','WEBHOOK_AUTH_REQUIRED','INVALID_SIGNING_SECRET','TRANSPORT_UNAVAILABLE','INVALID_HEADER_ARGUMENT','STDIO_CREDENTIAL_UNAVAILABLE','MISSING_OR_INVALID_BEARER'].includes(code)) {
          state.status='blocked';
        } else {
          descriptor=undefined;
          state.status='backoff';
          const exponential=Math.min(60_000,route.pollFloorMs*2**Math.min(++failures,6));
          nextPoll=Date.now()+Math.max(error.retryMs ?? 0,exponential+Math.floor(Math.random()*Math.min(1000,exponential/4)));
        }
      }
    }
    try {await sleep(250,undefined,{signal});} catch {break;}
  }
}
