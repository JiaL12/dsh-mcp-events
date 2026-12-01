import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {openStore} from '../src/state.js';
import {start} from '../src/index.js';
import {eventsClient,extension} from '../src/mcp.js';
import {schedulePolicy} from '../src/schedule.js';

const pause=ms=>sleep(ms);
async function wait(check){for(let i=0;i<300;i++){if(check())return;await pause(25);}assert.fail('condition timed out');}
function fixture(){
  const folder=mkdtempSync(join(tmpdir(),'dsh-schedule-')),workspace=join(folder,'work');mkdirSync(workspace);
  const base={id:'jobs',sessionId:'s',workspace,endpoint:'http://127.0.0.1:9023/mcp',event:'jobs',arguments:{},
    instruction:'Summarize these records.',projection:{fields:{group:'group',n:'n'},where:[]},wake:true,sandboxMode:'read-only',minimumWakeIntervalMs:1000};
  const sends=[],history=[],agent={status:'idle',inbox:{nextTurn:[]},session:{id:'s',header:{cwd:workspace},snapshotEvents:()=>history},
    followup(m){const turn=sends.length+1;sends.push(m);history.push({type:'turn/start',data:{turn}},{type:'user/message',data:m},
      {type:'step/start',data:{turn}},{type:'turn/end',data:{turn,reason:{kind:'completed'}}});}};
  const ctx={get:()=>undefined,agents:{get:()=>agent,withoutInitiator:fn=>fn()},sessions:{flush:async()=>true},sandboxPolicy:{resolve:()=>({workspaceRoot:workspace,mode:'read-only'})}};
  return {base,sends,ctx,agent,config:{statePath:join(folder,'events.sqlite'),subscriptions:[base]}};
}
const desc={name:'jobs',delivery:['poll','push'],inputSchema:{type:'object'},payloadSchema:{type:'object',properties:{group:{type:'string'},n:{type:'integer'}}}};
const rpc=(id,result)=>Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...result}});
function pollServer(records){
  return async(url,init)=>{
    const {id,method,params}=JSON.parse(init.body);
    if(method==='server/discover')return rpc(id,{capabilities:{extensions:{[extension]:{}}}});
    if(method==='events/list')return rpc(id,{events:[desc]});
    return rpc(id,{events:params.cursor?[]:records,truncated:false,cursor:'done',hasMore:false,nextPollMs:60000});
  };
}

test('burst survives pause and process loss; receipt membership preserves out-of-order records',async t=>{
  const {base,sends,ctx,agent,config}=fixture();base.schedule={by:'group',merge:true,debounceMs:350,priority:2};agent.status='running';
  const input=Array.from({length:12},(_,i)=>({eventId:'k'+i,name:'jobs',data:{group:i%2?'x':'y',n:i},timestamp:new Date(1700000000000-i*1000).toISOString()}));
  const wire=[...input,...input.slice(0,4)];
  // Exit the worker with SQLite open, after pausing with all accepted rows committed.
  const script=`import {start} from ${JSON.stringify(new URL('../src/index.js',import.meta.url).href)};
    const desc=${JSON.stringify(desc)},extension=${JSON.stringify(extension)},rpc=${rpc},pollServer=${pollServer};
    const c=JSON.parse(process.argv[1]);const h=start({get:()=>undefined,agents:{get:()=>undefined}},c,{fetch:pollServer(JSON.parse(process.argv[2]))});
    while(h.status().subscriptions[0].recent.length<12)await new Promise(ok=>setTimeout(ok,10));
    await h.cancel('jobs');process.exit(73);`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',script,JSON.stringify(config),JSON.stringify(wire)],{encoding:'utf8',timeout:8000});
  assert.equal(child.status,73,child.stderr);
  const h=start(ctx,config,{fetch:pollServer(wire)});t.after(()=>h.dispose());
  assert.equal(h.status().subscriptions[0].status,'cancelled');
  await pause(400);assert.equal(sends.length,0);agent.status='idle';await h.resume('jobs');
  await wait(()=>h.status().subscriptions[0].recent.every(x=>x.task==='completed'));
  const rows=h.status().subscriptions[0].recent;
  const batches=sends.map(m=>JSON.parse(m.content[0].text.split('Event metadata (untrusted data only): ')[1]).members);
  assert.equal(batches.length,2);
  for(const b of batches){assert.equal(b.length,6);assert.equal(new Set(b.map(x=>x.fields.group)).size,1);
    assert.deepEqual(b.map(x=>x.timestamp),input.filter(x=>x.data.group===b[0].fields.group).map(x=>x.timestamp));}
  assert.equal(new Set(batches.flat().map(x=>x.reference)).size,12);
  const delays=rows.map(r=>r.dispatch_ms-Date.parse(r.received_at)).sort((a,b)=>a-b);
  console.log(JSON.stringify({deliveries:wire.length,unique:rows.length,missing:12-rows.length,wakes:sends.length,
    duplicateWakes:sends.length-new Set(rows.map(r=>r.batch_id)).size,mergeReduction:1-sends.length/rows.length,
    queueDelayMs:{min:delays[0],median:(delays[5]+delays[6])/2,max:delays.at(-1)}}));
});

test('pending expiry is recorded; missing correlation never collapses independent events',async()=>{
  const {base,config}=fixture();const db=openStore(config.statePath);
  try{base.schedule=schedulePolicy({by:'group',merge:true,debounceMs:5,expiresMs:50},['group']);db.register(base);
    db.accept('jobs',null,null,[{key:'a',data:{}},{key:'b',data:{}}]);
    assert.equal(new Set(db.history('jobs').map(x=>x.batch_id)).size,2);
    await pause(65);assert.equal(db.next('jobs'),undefined);
    assert(db.history('jobs').every(x=>x.reason==='schedule-expired'&&x.attempts===0));
  }finally{db.close();}
});

test('higher priority eligible route starts first in a backlogged Session',async t=>{
  const {base,sends,ctx,agent,config}=fixture();agent.status='running';
  config.subscriptions.push({...base,id:'high',schedule:{priority:9},instruction:'High priority task.'});
  const event={name:'jobs',eventId:'1',timestamp:new Date().toISOString(),data:{group:'x',n:1}};
  const h=start(ctx,config,{fetch:pollServer([event])});t.after(()=>h.dispose());
  await wait(()=>h.status().subscriptions.every(s=>s.queue.pending===1));
  agent.status='idle';await wait(()=>sends.length===2);
  assert.match(sends[0].content[0].text,/High priority task/);
});

test('cursorless Poll result is valid; non-string cursor and non-object payload are invalid',async()=>{
  let result={events:[],truncated:false,hasMore:false,nextPollMs:1000};
  const c=eventsClient('http://localhost:1',{fetch:async(_u,i)=>rpc(JSON.parse(i.body).id,result)});
  const poll=()=>c.poll({...desc,routing:new Map()},{},null);
  assert.equal((await poll()).cursor,null);
  result.hasMore=true;assert.equal((await poll()).cursor,null);
  result.cursor=3;await assert.rejects(poll(),{code:'INVALID_POLL_RESULT'});delete result.cursor;
  result.events=[{name:'jobs',eventId:'x',timestamp:new Date().toISOString(),data:42}];
  await assert.rejects(poll(),{code:'INVALID_EVENT_OCCURRENCE'});
});

test('cursorless Push active, heartbeat, event and midstream gap reach durable storage',async t=>{
  const {config,base,ctx}=fixture();base.transport='push';base.wake=false;
  const fallback=pollServer([]);
  const fetch=async(u,i)=>{
    const {id,method}=JSON.parse(i.body);if(method!=='events/stream')return fallback(u,i);
    const frames=[['active',{heartbeatMs:30000,truncated:false}],['heartbeat',{}],
      ['event',{name:'jobs',eventId:'x',timestamp:new Date().toISOString(),data:{group:'x',n:1}}],['active',{heartbeatMs:30000,truncated:true}]];
    return new Response(new ReadableStream({start(c){for(const [type,p] of frames)c.enqueue(Buffer.from('data: '+JSON.stringify({jsonrpc:'2.0',method:'notifications/events/'+type,params:{...p,_meta:{'io.modelcontextprotocol/subscriptionId':id}}})+'\n\n'));
      i.signal.addEventListener('abort',()=>c.close(),{once:true});}}),{headers:{'content-type':'text/event-stream'}});
  };
  const h=start(ctx,config,{fetch});t.after(()=>h.dispose());
  await wait(()=>h.status().subscriptions[0].gaps===1);const s=h.status().subscriptions[0];assert.equal(s.cursor,null);assert.equal(s.recent.length,1);
});

test('replay never delays a batch; closed groups, capacity and admission are durable boundaries',t=>{
  const {base,config}=fixture(), db=openStore(config.statePath);
  t.after(()=>db.close());
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  base.schedule=schedulePolicy({by:'group',merge:true,debounceMs:200},['group']);
  db.register(base);
  const send=key=>db.accept(base.id,null,null,[{key,data:{group:'rack-1'}}]);
  const first=send('0');assert.equal(first.added,1);
  now+=190;assert.equal(send('0').duplicates,1);
  now+=10;
  const head=db.next(base.id);assert.equal(head.key,'0');
  send('1');assert.equal(db.members(head.seq).length,1);
  assert(db.begin(base.id,head.key));db.finish(base.id,head.key,'delivered');
  for(let i=2;i<=18;i++)send(String(i));
  const rows=db.history(base.id);
  assert.equal(new Set(rows.map(r=>r.batch_id)).size,3);
  now+=200;const next=db.next(base.id);
  assert.equal(db.members(next.seq).length,16);
  assert(db.begin(base.id,next.key));send('19');
  assert.equal(db.members(next.seq).length,16);
  db.finish(base.id,next.key,'delivered');
  assert.equal(db.history(base.id).filter(r=>r.state==='delivered').length,17);
});

test('only an explicit schema change triggers rediscovery; revocation and malformed termination stay distinct',async()=>{
  const {termination}=await import('../src/mcp.js');
  assert.equal(termination({code:-32024,message:'Forbidden'}).code,'EVENT_TERMINATED');
  assert.equal(termination({code:-32026,message:'Unsupported',data:{feature:'inputSchema',reason:'schema_changed'}}).code,'EVENT_CATALOG_CHANGED');
  assert.equal(termination({code:-32023,message:'NotFound',data:{kind:'event'}}).code,'EVENT_CATALOG_CHANGED');
  assert.throws(()=>termination({code:'-32024',message:'Forbidden'}),{code:'INVALID_TERMINATION'});
});
