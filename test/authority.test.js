import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {start} from '../src/index.js';
import {extension} from '../src/mcp.js';

function setup(){
  const dir=mkdtempSync(join(tmpdir(),'events-authority-')),workspace=join(dir,'work');mkdirSync(workspace);
  const route={id:'route',sessionId:'s',workspace,event:'job',endpoint:'http://127.0.0.1:1/mcp',
    sandboxMode:'read-only',wake:true,instruction:'Summarize the notice.'};
  const config={subscriptions:[route],statePath:join(dir,'queue.sqlite')};
  const sends=[],history=[];
  const agent={status:'running',inbox:{nextTurn:[]},session:{id:'s',header:{cwd:workspace},snapshotEvents:()=>history},
    followup(m){sends.push(m.id);history.push({type:'user/message',data:m});}};
  const ctx={agents:{get:()=>agent,withoutInitiator:fn=>fn()},sessions:{flush:async()=>true},
    get:()=>undefined,sandboxPolicy:{resolve:()=>({workspaceRoot:workspace,mode:'read-only'})}};
  let revoked=false;
  async function fetch(_,init){
    const {method,id,params}=JSON.parse(init.body);
    if(method==='events/poll' && revoked)return Response.json({jsonrpc:'2.0',id,error:{code:-32024,message:'Forbidden'}});
    const result=method==='server/discover'?{capabilities:{extensions:{[extension]:{}}}}:
      method==='events/list'?{events:[{name:'job',inputSchema:{type:'object'},delivery:['poll']}]}:
      {cursor:'one',events:params.cursor?[]:[{eventId:'one',name:'job',data:{},timestamp:new Date().toISOString()}],
        hasMore:false,truncated:false,nextPollMs:1000};
    return Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...result}});
  }
  return {ctx,agent,sends,route,config,launch:()=>start(ctx,config,{fetch}),setRevoked:value=>{revoked=value;}};
}

async function until(fn){for(let i=0;i<200;i++){if(fn())return;await delay(25);}assert.fail('condition timed out');}

test('Forbidden freezes pending handoffs through restart and unsuccessful operator resume',async t=>{
  const f=setup();let runtime=f.launch();t.after(()=>runtime.dispose());
  const row=()=>runtime.status().subscriptions[0];
  await until(()=>row().queue.pending===1);
  f.setRevoked(true);
  await until(()=>row().status==='blocked');
  f.agent.status='idle';
  await delay(350);assert.deepEqual(f.sends,[]);
  await runtime.dispose();runtime=f.launch();
  assert.equal(row().status,'cancelled');
  await runtime.resume('route');await until(()=>row().status==='blocked');
  assert.deepEqual(f.sends,[]);assert.equal(row().queue.pending,1);
  f.setRevoked(false);await runtime.resume('route');
  await until(()=>row().queue.delivered===1);assert.equal(f.sends.length,1);
});

test('restoring a cold native subagent never delivers the queued event',async t=>{
  const f=setup();let restores=0;
  f.agent.session.header.origin='subagent';f.agent.status='idle';
  f.ctx.agents.get=()=>undefined;
  f.ctx.get=name=>name==='sessionController'?{resolveAgent:async()=>{restores++;return {agent:f.agent};}}:undefined;
  const runtime=f.launch();t.after(()=>runtime.dispose());
  await until(()=>restores>0 && runtime.status().subscriptions[0].waiting==='session-unavailable');
  assert.deepEqual(f.sends,[]);assert.equal(runtime.status().subscriptions[0].queue.pending,1);
});

test('route workspaces must have a stable absolute local root',()=>{
  const {route,config,ctx}=setup();
  route.workspace='relative/work';
  assert.throws(()=>start(ctx,config),/absolute local workspace/);
  if(process.platform==='win32'){
    for(const value of ['/workspace','//host.invalid/share/work','C:/work:stream']){
      route.workspace=value;
      assert.throws(()=>start(ctx,config),/local drive path/);
    }
  }
});

test('a namespaced remote event can be authorized with a simple local route ID',async t=>{
  const f=setup();f.route.event='lab/experiment done';const runtime=f.launch();
  t.after(()=>runtime.dispose());
  assert.equal(runtime.status().subscriptions[0].id,'route');
});
