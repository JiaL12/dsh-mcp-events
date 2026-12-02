import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {start} from '../src/index.js';
import {extension} from '../src/mcp.js';

test('operator can review and close an unavailable Session backlog; resuming a replay never wakes for the dismissed event',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'mcp-disposition-host-')),workspace=join(folder,'work');
  mkdirSync(workspace);
  const id='trial',cfg={statePath:join(folder,'events.sqlite'),subscriptions:[{
    id,event:'ready',sessionId:'native',workspace,endpoint:'http://127.0.0.1:9991/mcp',
    sandboxMode:'read-only',wake:true,instruction:'Summarize the test result',minimumWakeIntervalMs:1000,
  }]};
  let available=false,serverId='original';
  const sends=[];
  const agent={status:'idle',session:{id:'native',header:{cwd:workspace},snapshotEvents:()=>[]},
    inbox:{nextTurn:[]},followup:m=>sends.push(m)};
  const ctx={get:()=>undefined,agents:{get:()=>available?agent:undefined,withoutInitiator:work=>work()},
    sandboxPolicy:{resolve:()=>({workspaceRoot:workspace,mode:'read-only'})},sessions:{flush:async()=>true}};
  const descriptor={name:'ready',delivery:['poll'],inputSchema:{type:'object'},payloadSchema:{type:'object'}};
  const options={fetch:async(_url,init)=>{
    const rpc=JSON.parse(init.body);
    const result=rpc.method==='server/discover'?{capabilities:{extensions:{[extension]:{}}}}:
      rpc.method==='events/list'?{events:[descriptor]}:
      {events:[{name:'ready',eventId:serverId,timestamp:new Date().toISOString(),data:{}}],cursor:'checkpoint',truncated:false,hasMore:false,nextPollMs:1000};
    return Response.json({jsonrpc:'2.0',id:rpc.id,result:{resultType:'complete',...result}});
  }};
  const controller=start(ctx,cfg,options);
  t.after(async()=>{await controller.dispose();rmSync(folder,{recursive:true,force:true});});
  async function until(check) {
    const deadline=Date.now()+8000;
    while (!check()){if(Date.now()>deadline)throw Error('operator test timed out');await sleep(25);}
  }
  await until(()=>controller.overview()[0].queue.pending===1);
  assert.throws(()=>controller.pendingDisposition(id),/Pause/);
  await controller.cancel(id);
  const preview=controller.pendingDisposition(id);
  assert.deepEqual([preview.events,preview.batches],[1,1]);
  assert.throws(()=>controller.discardPending({id,token:'old preview'}),/preview/);
  assert.deepEqual(controller.discardPending({id,token:preview.token}),{events:1,batches:1});
  const history=await controller.history({id});
  assert.equal(history.rows[0].reason,'operator-discarded');
  assert.equal(history.rows[0].attempts,0);
  assert.equal(controller.overview()[0].status,'cancelled');
  const sqlMessage=history.rows[0].message_id;
  available=true;assert(await controller.resume(id));
  await until(()=>controller.status().audit.some(row=>row.duplicates>0));
  assert.equal(sends.length,0);
  serverId='fresh';
  await until(()=>sends.length===1);
  assert.notEqual(sends[0].id,sqlMessage);
  assert.equal((await controller.history({id})).rows.length,2);
});
