import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHmac} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {join} from 'node:path';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import {start} from '../src/index.js';
import {eventsClient,extension} from '../src/mcp.js';

async function until(check){for(let i=0;i<160;i++){if(check())return;await sleep(25);}assert.fail('condition timeout');}
test('authenticated webhook challenge, renewal, raw-byte signature, isolation and durable replay suppression',async t=>{
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(ok=>probe.close(ok));
  const key=randomBytes(32),name='lab.done',url='https://example.invalid/hosted-id';
  const folder=mkdtempSync(join(tmpdir(),'transport-')),workspace=join(folder,'work');mkdirSync(workspace);
  const route={id:'lab',event:name,endpoint:'http://127.0.0.1:1/mcp',transport:'webhook',bearerRef:'AUTH',
    webhook:{url,port,path:'/hooks/lab',secretRef:'SIGN'},sessionId:'lab',workspace,sandboxMode:'read-only',wake:true,instruction:'Record this test event.'};
  let signingValue='whsec_'+key.toString('base64');
  const ctx={get:()=>({resolve:async k=>({value:k==='SIGN'?signingValue:'test-bearer'})})};
  const sent=[],history=[];
  const agent={status:'idle',inbox:{nextTurn:[]},session:{id:'lab',header:{cwd:workspace},snapshotEvents:()=>history},
    followup(message){sent.push(message.id);history.push({type:'user/message',data:message});}};
  ctx.agents={get:()=>agent,withoutInitiator:fn=>fn()};ctx.sessions={flush:async()=>true};
  ctx.sandboxPolicy={resolve:()=>({workspaceRoot:workspace,mode:'read-only'})};
  const grants=[],challenges=[];let unsub=0,upstreamKey=key;
  async function post(id,p,{age=0,sub='sub1',invalid=false,signWith=upstreamKey}={}){
    const body=JSON.stringify(p),ts=String(Math.floor(Date.now()/1000)-age);
    const sig=createHmac('sha256',invalid?randomBytes(32):signWith).update(id+'.'+ts+'.'+body).digest('base64');
    return fetch('http://127.0.0.1:'+port+'/hooks/lab',{method:'POST',headers:{'content-type':'application/json',
      'webhook-id':id,'webhook-timestamp':ts,'webhook-signature':'v1,'+sig,'x-mcp-subscription-id':sub},body});
  }
  const fetchRpc=async(_url,init)=>{
    const {id,method,params}=JSON.parse(init.body);assert.equal(init.headers.authorization,'Bearer test-bearer');
    let result;
    if(method==='server/discover')result={capabilities:{extensions:{[extension]:{}}}};
    if(method==='events/list')result={events:[{name,inputSchema:{type:'object'},delivery:['webhook']}]};
    if(method==='events/subscribe'){
      assert.equal(params.delivery.url,url);
      assert(params.delivery.secret.startsWith('whsec_'));
      upstreamKey=Buffer.from(params.delivery.secret.slice(6),'base64');
      const nonce=randomBytes(12).toString('hex');
      const response=await post(nonce,{type:'verification',challenge:nonce});assert.deepEqual(await response.json(),{challenge:nonce});
      assert.equal((await post('repeat_'+nonce,{type:'verification',challenge:nonce})).status,409);
      challenges.push(nonce);grants.push(params.cursor);
      result={id:'sub1',refreshBefore:new Date(Date.now()+(grants.length===1?90:700)).toISOString(),...(grants.length===1?{}:{cursor:params.cursor}),truncated:false};
    }
    if(method==='events/unsubscribe'){unsub++;result={};}
    return Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...result}});
  };
  const config={statePath:join(folder,'state.sqlite'),subscriptions:[route]};
  const launch=()=>start(ctx,config,{fetch:fetchRpc});let host=launch();t.after(()=>host.dispose());
  const row=()=>host.status().subscriptions[0];
  const event={name,eventId:'one',data:{},cursor:'1',timestamp:new Date().toISOString()};
  await until(()=>row().status==='connected');
  assert.equal((await post('bad',event,{invalid:true})).status,401);
  assert.equal((await post('stale',event,{age:600})).status,401);
  assert.equal((await post('wrong',event,{sub:'sub2'})).status,403);
  assert.equal((await post('msg1',event)).status,200);
  await until(()=>grants.includes('1'));
  assert.equal((await post('gap',{type:'gap',cursor:'2'})).status,200);
  await host.dispose();host=launch();await until(()=>row().status==='connected');
  assert.equal(grants.at(-1),'2');
  assert.equal((await post('msg1',event)).status,200);
  assert.equal((await post('gap',{type:'gap',cursor:'2'})).status,200);
  assert.deepEqual([row().cursor,row().recent.length,row().gaps],['2',1,1]);
  await until(()=>row().queue.delivered===1);assert.equal(sent.length,1);
  assert.equal((await post('malformed-end',{type:'terminated'})).status,400);
  const {cursor:omitted,...withoutCursor}=event;
  assert.equal((await post('msg2',{...withoutCursor,eventId:'two'})).status,200);
  assert.equal(row().cursor,null);
  assert.equal((await post('gap2',{type:'gap'})).status,200);
  assert.equal(row().gaps,2);
  assert.equal((await post('invalid',{...event,cursor:17})).status,503);
  assert.equal(row().recent.length,2);
  assert(await host.cancel('lab'));assert.equal(unsub,2);
  await assert.rejects(post('after',event));
  // An upstream grant existed when this event entered SQLite. Losing the
  // callback credential must also close admission for that existing backlog.
  agent.status='running';
  await host.resume('lab');await until(()=>row().status==='connected');
  const replacement=randomBytes(32);
  signingValue='whsec_'+replacement.toString('base64');
  const previousGrants=grants.length;
  await until(()=>upstreamKey.equals(replacement)&&grants.length>previousGrants);
  assert.equal((await post('old-key',event,{signWith:key})).status,401);
  assert.equal((await post('new-key',event)).status,200);
  signingValue='';
  await until(()=>row().status==='blocked');
  assert.equal(row().lastError,'INVALID_SIGNING_SECRET');
  assert.equal(unsub,3,'the existing upstream callback is cancelled on local credential loss');
  assert.equal(host.pendingDisposition('lab').events,1);
  await host.dispose();host=launch();
  assert.equal(row().status,'cancelled');
});

test('missing Push heartbeat aborts the stream, ignoring SSE comment traffic',async()=>{
  const client=eventsClient('http://localhost:1',{fetch:async(_u,init)=>{
    const {id}=JSON.parse(init.body);const body=new ReadableStream({start(c){
      c.enqueue(Buffer.from('data: '+JSON.stringify({jsonrpc:'2.0',method:'notifications/events/active',params:{cursor:'c',truncated:false,heartbeatMs:30,_meta:{'io.modelcontextprotocol/subscriptionId':id}}})+'\n\n: keepalive\n\n'));
      init.signal.addEventListener('abort',()=>c.error(init.signal.reason),{once:true});
    }});
    return new Response(body,{headers:{'content-type':'text/event-stream'}});
  }});
  await assert.rejects(client.stream({name:'test',routing:new Map()},{},null,new AbortController().signal,()=>{},()=>{}),{code:'HEARTBEAT_TIMEOUT'});
});
