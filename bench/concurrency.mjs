// Four equal-cost agents become idle at the same time with full queues. Measure
// actual host intervals independently of SQLite's internal claim bookkeeping.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync,appendFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';

const [checkout,output,order='forward',eventsPerSession='12']=process.argv.slice(2);
if(!checkout||!output||!['forward','reverse'].includes(order))throw Error('Usage: node bench/concurrency.mjs <checkout> <fresh-output-dir> [forward|reverse] [events-per-session]');
const dir=resolve(output);mkdirSync(dir);
const work=join(dir,'workspace'),file=join(dir,'state.sqlite');mkdirSync(work);
const {start}=await import(pathToFileURL(resolve(checkout,'src/index.js')));
const {extension}=await import(pathToFileURL(resolve(checkout,'src/mcp.js')));
const sessions=['s1','s2','s3','s4'];
const count=Number(eventsPerSession);
assert(Number.isSafeInteger(count)&&count>=2&&count<=32);
const serviceMs=1050,minimumWakeIntervalMs=1000,limit=2,steadyWindowMs=8000;
const source=sessions.flatMap(session=>Array.from({length:count},(_,n)=>({session,eventId:session+'-'+n,n})));
const line=(file,data)=>appendFileSync(join(dir,file),JSON.stringify(data)+'\n');
for(const row of source)line('source.ndjson',row);
const events=id=>source.filter(row=>row.session===id).map(x=>({name:id,eventId:x.eventId,timestamp:new Date(1700000000000+x.n*1000).toISOString(),data:{id:x.eventId}}));
const descriptor=id=>({name:id,delivery:['poll'],inputSchema:{type:'object'},payloadSchema:{type:'object',properties:{id:{type:'string'}}}});
async function fetchFixture(_url,init){
  const {method,params,id}=JSON.parse(init.body);
  let result;
  if(method==='server/discover')result={capabilities:{extensions:{[extension]:{}}}};
  else if(method==='events/list')result={events:sessions.map(descriptor)};
  else {
    assert.equal(method,'events/poll');
    const records=events(params.name),offset=Number(params.cursor??0);
    const page=records.slice(offset,offset+params.maxEvents),next=offset+page.length;
    result={events:page,truncated:false,cursor:String(next),hasMore:next<records.length,nextPollMs:60000};
  }
  return Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...result}});
}
let released=0,peak=0;
const host=[],timers=new Set(),active=new Set(),agents=new Map();
for(const session of sessions){
  let turn=0;const history=[];
  agents.set(session,{status:'running',inbox:{nextTurn:[]},session:{id:session,header:{cwd:work},snapshotEvents:()=>history},
    followup(message){
      const text=message.content[0].text,marker='Event metadata (untrusted data only): ';
      const payload=JSON.parse(text.slice(text.indexOf(marker)+marker.length));
      const row={session,eventId:payload.fields.id,messageId:message.id,start:Date.now()};
      assert(released);assert.equal(this.status,'idle');assert(!active.has(session));active.add(session);
      peak=Math.max(peak,active.size);line('host.ndjson',{...row,phase:'start',active:[...active]});
      host.push(row);this.status='running';turn++;
      history.push({type:'turn/start',data:{turn}},{type:'user/message',data:message},{type:'step/start',data:{turn}});
      const timer=setTimeout(()=>{row.end=Date.now();history.push({type:'turn/end',data:{turn,reason:{kind:'completed'}}});
        this.status='idle';active.delete(session);timers.delete(timer);line('host.ndjson',{...row,phase:'end',active:[...active]});},serviceMs);
      timers.add(timer);
    }});
}
const ctx={get:()=>undefined,agents:{get:id=>agents.get(id),withoutInitiator:fn=>fn()},sessions:{flush:async()=>true},sandboxPolicy:{resolve:()=>({workspaceRoot:work,mode:'read-only'})}};
const ids=order==='forward'?sessions:[...sessions].reverse();
const routes=ids.map(id=>({id,sessionId:id,event:id,endpoint:'http://127.0.0.1:1/mcp',workspace:work,arguments:{},
  sandboxMode:'read-only',wake:true,minimumWakeIntervalMs,instruction:'Count the result.',projection:{fields:{id:'id'},where:[]}}));
const controller=start(ctx,{maxConcurrent:limit,subscriptions:routes,statePath:file},{fetch:fetchFixture});
async function until(fn,timeout){
  const deadline=Date.now()+timeout;
  while(!fn()){if(Date.now()>deadline)throw Error('wait timed out');await sleep(50);}
}
try{
  await until(()=>controller.status().subscriptions.every(s=>s.queue.pending===count),10000);
  released=Date.now();for(const agent of agents.values())agent.status='idle';
  await until(()=>controller.status().subscriptions.every(s=>s.recent.length===count&&s.recent.every(r=>r.task==='completed')),120000);
}finally{await controller.dispose();for(const timer of timers)clearTimeout(timer);}
const db=new DatabaseSync(file,{readOnly:true});
const rows=db.prepare('SELECT e.key,e.subscription,e.message_id,e.state,e.received_at,t.task FROM events e LEFT JOIN tasks t USING(message_id)').all();db.close();
const sourceIds=new Map(source.map(row=>[createHash('sha256').update(row.eventId).digest('hex'),row]));
const hostIds=new Map(host.map(turn=>[turn.eventId,turn]));
const duplicateWakes=host.length-hostIds.size;
assert.equal(rows.length,source.length);assert.equal(duplicateWakes,0);assert.equal(host.length,source.length);
for(const row of rows){
  const expected=sourceIds.get(row.key),actual=hostIds.get(expected.eventId);
  assert.equal(actual.session,expected.session);assert.equal(row.subscription,expected.session);
  assert.equal(actual.messageId,row.message_id);assert.equal(row.state,'delivered');assert.equal(row.task,'completed');
  actual.received=Date.parse(row.received_at);
}
const perSession=sessions.map(session=>{
  const runs=host.filter(x=>x.session===session);
  const waits=runs.map((x,i)=>x.start-(i?Math.max(runs[i-1].end,runs[i-1].start+minimumWakeIntervalMs):released));
  return {session,firstWaitMs:waits[0],maxEligibleWaitMs:Math.max(...waits),maxReceiptToWakeMs:Math.max(...runs.map(x=>x.start-x.received)),
    firstWindowStarts:runs.filter(x=>x.start<released+steadyWindowMs).length,count:runs.length};
});
let overlapMs=0;const edges=host.flatMap(t=>[[t.start,1],[t.end,-1]]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
let last=released,n=0;for(const [at,change] of edges){if(n>=2)overlapMs+=at-last;n+=change;last=at;}
const report={routes:ids,serviceMs,limit,minimumWakeIntervalMs,simultaneouslyReleased:released,steadyWindowMs,perSession,
  maxActualConcurrency:peak,timeWithTwoActiveMs:overlapMs,elapsedMs:last-released,sourceEvents:source.length,wakes:host.length,missing:source.length-hostIds.size,duplicateWakes};
writeFileSync(join(dir,'summary.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
assert.equal(peak,limit);assert(overlapMs>0);
