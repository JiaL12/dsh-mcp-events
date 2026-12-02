import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {start} from '../src/index.js';
import {extension} from '../src/mcp.js';

test('a blocked cold restore cannot park the global slot or create a paused Session',async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'cold-admission-')),work=join(tmp,'workspace');
  mkdirSync(work);
  let finishLookup;
  const lookup=new Promise(resolve=>{finishLookup=resolve;});
  let lookups=0,creates=0,wakes=0;
  const agent={status:'idle',session:{id:'warm',header:{cwd:work},snapshotEvents:()=>[]},inbox:{nextTurn:[]},
    followup(){wakes++;this.status='running';}};
  const ctx={agents:{get:id=>id==='warm'?agent:undefined,withoutInitiator:fn=>fn()},
    get:name=>name==='sessionController'?{resolveAgent:async()=>{lookups++;return lookup;},create:async()=>{creates++;}}:undefined,
    sandboxPolicy:{resolve:()=>({workspaceRoot:work,mode:'read-only'})},sessions:{flush:async()=>true}};
  const route=id=>({id,sessionId:id,workspace:work,sandboxMode:'read-only',endpoint:'http://127.0.0.1:1/mcp',
    event:'message',arguments:{},wake:true,createSession:id==='cold',instruction:'Record the message.'});
  const event={name:'message',eventId:'one',data:{},timestamp:new Date().toISOString()};
  async function fetch(_url,init){
    const {id,params,method}=JSON.parse(init.body);
    const result=method==='server/discover'?{capabilities:{extensions:{[extension]:{}}}}:
      method==='events/list'?{events:[{name:'message',inputSchema:{type:'object'},delivery:['poll']}]}:
      {events:params.cursor?[]:[event],cursor:'one',hasMore:false,truncated:false,nextPollMs:60000};
    return Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...result}});
  }
  const service=start(ctx,{statePath:join(tmp,'queue.sqlite'),maxConcurrent:1,subscriptions:['cold','warm'].map(route)},{fetch});
  t.after(()=>service.dispose());
  const until=performance.now()+2500;
  while((lookups===0 || wakes===0) && performance.now()<until)await sleep(20);
  assert.equal(lookups,1);assert.equal(wakes,1);
  await service.cancel('cold');
  finishLookup({error:{code:'session/not-found'}});
  await sleep(30);
  assert.equal(creates,0);assert.equal(service.status().subscriptions.find(s=>s.id==='cold').queue.pending,1);
});

test('discarding a queued event and resuming does not revive its cancelled cold Session creation',{timeout:5000},async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'cold-discard-')),workspace=join(tmp,'work');
  mkdirSync(workspace);
  const started=Promise.withResolvers(),lookup=Promise.withResolvers();
  let creates=0;
  const ctx={agents:{get:()=>undefined},get:name=>name==='sessionController'?{
    resolveAgent:async()=>{started.resolve();return lookup.promise;},
    create:async()=>{creates++;},
  }:undefined};
  const source={id:'cold',sessionId:'cold',workspace,sandboxMode:'read-only',event:'job',
    endpoint:'http://127.0.0.1:1/mcp',wake:true,instruction:'Review job status.',createSession:true};
  async function fetch(_,init){
    const {id,method,params}=JSON.parse(init.body);
    const result=method==='server/discover'?{capabilities:{extensions:{[extension]:{}}}}:
      method==='events/list'?{events:[{name:'job',inputSchema:{type:'object'},delivery:['poll']}]}:
      {events:params.cursor?[]:[{name:'job',eventId:'first',timestamp:new Date().toISOString(),data:{}}],
        cursor:'first',hasMore:false,truncated:false,nextPollMs:60000};
    return Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...result}});
  }
  const service=start(ctx,{statePath:join(tmp,'queue.sqlite'),subscriptions:[source]},{fetch});
  t.after(()=>service.dispose());
  await started.promise;
  await service.cancel(source.id);
  const preview=service.pendingDisposition(source.id);
  assert.deepEqual(service.discardPending({id:source.id,token:preview.token}),{events:1,batches:1});
  await service.resume(source.id);
  for(let i=0;i<100&&service.overview()[0].status!=='polling';i++)await sleep(20);
  assert.equal(service.overview()[0].status,'polling');
  lookup.resolve({error:{code:'session/not-found'}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(creates,0);
  assert.equal(service.overview()[0].queue.pending,0);
});
