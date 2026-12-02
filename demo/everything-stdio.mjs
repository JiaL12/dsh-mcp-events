import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {channel} from 'node:diagnostics_channel';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import {start} from '../src/index.js';

// Usage: node demo/everything-stdio.mjs /absolute/path/to/server-everything/dist/index.js [existing-evidence-parent]
if (!process.argv[2]) throw Error('Supply the official server-everything dist/index.js');
const entry=resolve(process.argv[2]);
const manifest=JSON.parse(readFileSync(join(dirname(entry),'../package.json'),'utf8'));
assert.equal(manifest.name,'@modelcontextprotocol/server-everything');
const folder=mkdtempSync(join(resolve(process.argv[3]??tmpdir()),'everything-stdio-'));
const workspace=join(folder,'workspace');mkdirSync(workspace);
const ids=['push','poll'];
const config={statePath:join(folder,'queue.sqlite'),connections:[{id:'clock',stdio:{
  authorized:true,command:process.execPath,args:[entry,'stdio'],cwd:folder,credentialEnv:{},
}}],subscriptions:ids.map(id=>({id,sessionId:id,workspace,sandboxMode:'read-only',event:'clock-tick',connection:'clock',transport:id,
  arguments:{label:id},projection:{fields:{tick:'tick',label:'label'}},wake:true,instruction:'Record this clock tick.',
  minimumWakeIntervalMs:1000}))};

// Keep the model out of this transport test; record every simulated host handoff independently of SQLite.
const sessions=new Map(),sends=[];
for(const id of ids) {
  const log=[];
  const agent={status:'idle',session:{id,header:{cwd:workspace},snapshotEvents:()=>log},inbox:{nextTurn:[]},
    followup(message) {
      const turn=log.length+1;
      sends.push({session:id,message:message.id});
      log.push({type:'turn/start',data:{turn}}, {type:'step/start',data:{turn}}, {type:'user/message',data:message},
        {type:'turn/end',data:{turn,reason:{kind:'completed'}}});
    }};
  sessions.set(id,agent);
}
const ctx={agents:{get:id=>sessions.get(id),withoutInitiator:fn=>fn()},get:()=>undefined,
  sessions:{flush:async()=>true},sandboxPolicy:{resolve:()=>({workspaceRoot:workspace,mode:'read-only'})}};

const children=[],stages=[];
const spawned=channel('child_process');
function observeChild({process:child}) {
  child.once('spawn',()=>{if(child.spawnargs[1]===entry && child.spawnargs[2]==='stdio')children.push(child);});
}
spawned.subscribe(observeChild);
const alive=()=>children.filter(c=>c.exitCode===null && c.signalCode===null);
let runtime;
const rows=()=>runtime.status().subscriptions;
const ticks=row=>row.recent.map(e=>JSON.parse(e.mapped_data).tick);
async function wait(label,ready) {
  const deadline=Date.now()+35000;
  while(Date.now()<deadline) {
    if(ready())return;
    await sleep(100);
  }
  throw Error(label+': '+JSON.stringify(rows().map(r=>({id:r.id,status:r.status,cursor:r.cursor,error:r.lastError,waiting:r.waiting}))));
}
function record(stage) {
  const state=rows().map(r=>({id:r.id,status:r.status,cursor:r.cursor,ticks:ticks(r),gaps:r.gaps}));
  stages.push({stage,at:new Date().toISOString(),livePids:alive().map(c=>c.pid),state});
}
try {
  runtime=start(ctx,config);
  await wait('first delivery',()=>rows().every(r=>r.recent.some(e=>e.task==='completed')));
  assert.equal(alive().length,1);assert.equal(children.length,1);
  const first=rows().map(r=>ticks(r).at(-1));
  record('shared-process');
  assert(alive()[0].kill('SIGKILL'));
  await wait('restart',()=>children.length>=2 && alive().length===1 &&
    rows().every((r,i)=>ticks(r).at(-1)>first[i]));
  assert.equal(children.length,2);
  record('upstream-killed-and-restarted');

  await runtime.cancel('push');
  const paused=rows()[0].cursor, prior=rows()[1].cursor, sharedPid=alive()[0].pid;
  await wait('remaining lease',()=>rows()[1].cursor!==prior);
  assert.equal(rows()[0].cursor,paused);assert.equal(alive().length,1);assert.equal(alive()[0].pid,sharedPid);
  record('push-paused-poll-advances');
  await runtime.cancel('poll');await wait('last lease closed',()=>alive().length===0);
  record('both-paused');
  const checkpoints=rows().map(r=>r.cursor);
  await runtime.dispose();
  // Miss a real tick while the plugin is stopped; the deterministic upstream can replay it after restart.
  await sleep(5200);
  runtime=start(ctx,config);assert.deepEqual(rows().map(r=>r.cursor),checkpoints);
  assert(rows().every(r=>r.status==='cancelled'));assert.equal(alive().length,0);
  record('reopened-paused-checkpoints');
  await Promise.all(ids.map(id=>runtime.resume(id)));
  await wait('persisted replay with completed tasks',()=>rows().every((r,i)=>r.cursor!==checkpoints[i] && r.recent.every(e=>e.task==='completed')));
  record('replayed-after-reload');
  await runtime.dispose();await wait('unload closed active server',()=>alive().length===0);
  record('unloaded');
  const summary=rows().map(r=>{
    const values=ticks(r);
    assert(values.length>=3);
    const expected=Array.from({length:values.at(-1)-values[0]+1},(_,i)=>values[0]+i);
    assert.deepEqual(values,expected);
    assert.equal(r.gaps,0);
    for(const e of r.recent) {
      const {label,tick}=JSON.parse(e.mapped_data);
      assert.equal(label,r.id);
      assert.equal(e.key,createHash('sha256').update('tick-'+tick).digest('hex'));
      assert.equal(sends.filter(s=>s.session===r.id && s.message===e.message_id).length,1);
    }
    assert.equal(sends.filter(s=>s.session===r.id).length,values.length);
    return {route:r.id,first:values[0],last:values.at(-1),events:values.length,gaps:r.gaps,wakes:values.length};
  });
  const report={upstream:manifest.name+'@'+manifest.version,host:'simulated Agent',summary,stages,sends,
    childrenStarted:children.length,liveAfterDisposal:alive().length};
  writeFileSync(join(folder,'evidence.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({folder,summary,childrenStarted:children.length,liveAfterDisposal:alive().length}));
} finally {
  try {await runtime?.dispose();}
  finally {
    spawned.unsubscribe(observeChild);
    for(const child of alive())child.kill();
  }
}
