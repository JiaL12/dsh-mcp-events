// Usage: node bench/faults.mjs <plugin checkout> <new evidence directory> [scenario ...]
import {fork} from 'node:child_process';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {append,records,source} from './fault-source.mjs';

export const scenarios=['before-ingress-commit','after-ingress-commit','before-host','after-effect-before-session',
  'after-session-before-settle','after-queued-inbox','abort-ingress','abort-settle','network-replay','network-emit-only','pause-switch','expiry'];
const crashes=new Set(scenarios.slice(0,6));
const key=id=>createHash('sha256').update(id).digest('hex');
const save=(dir,name,data)=>writeFileSync(join(dir,name),JSON.stringify(data,null,2)+'\n');
async function until(check,label){
  const deadline=Date.now()+18000;
  while(!check()){if(Date.now()>deadline)throw Error('Timed out at '+label);await sleep(20);}
}
function worker(plugin,dir,phase,mode='poll',busy=false){
  const child=fork(fileURLToPath(new URL('./fault-worker.mjs',import.meta.url)),[plugin,dir,phase,mode,busy?'busy':'idle'],
    {silent:true,windowsHide:true,env:{...process.env,DSH_HOME:join(dir,'profile')}});
  const startAt=Date.now(),ended=once(child,'exit');let status;const messages=new Set();
  for(const [stream,label] of [[child.stderr,'stderr'],[child.stdout,'stdout']])stream.on('data',b=>append(dir,'process.jsonl',{label,text:b.toString()}));
  child.on('message',m=>{messages.add(m.kind);if(m.kind==='status')status=m;});
  const wait=(condition,label)=>until(()=>{if(child.exitCode!==null||child.signalCode)throw Error('Worker exited at '+label);return condition(status);},label);
  return {startAt,wait,async command(name,ack){child.send(name);await wait(()=>messages.has(ack),ack);},
    async stop(kill=false){if(child.exitCode===null&&!child.signalCode){if(kill)child.kill('SIGKILL');else child.send('stop');}
      const timer=setTimeout(()=>child.kill('SIGKILL'),3000);try{await ended;}finally{clearTimeout(timer);}}};
}
function snapshot(dir){
  // A writable open permits SQLite to roll back a hot journal after process death.
  const db=new DatabaseSync(join(dir,'queue.sqlite'));
  try{
    const cursor=db.prepare('SELECT cursor FROM subscriptions').get().cursor;
    const rows=db.prepare(`SELECT e.seq,e.key,e.state,e.reason,s.leader,s.correlation,t.message_id AS receipt,t.task,t.reason AS outcome,t.held
      FROM events e LEFT JOIN scheduled s USING(seq) LEFT JOIN events h ON h.seq=s.leader
      LEFT JOIN tasks t ON t.message_id=coalesce(h.message_id,e.message_id) ORDER BY e.seq`).all();
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');return {cursor,rows};
  }finally{db.close();}
}
function reconcile(dir,scenario,upstream,final,at,startAt){
  const truth=new Map(records(dir,'upstream.jsonl').map(r=>[key(r.event.eventId),r]));
  const rows=new Map(final.rows.map(r=>[r.key,r]));
  const effects=records(dir,'host-effects.jsonl'),handoffs=records(dir,'handoffs.jsonl');
  const expectedByReceipt=new Map();
  for(const row of rows.values())if(row.receipt){
    const item=truth.get(row.key);assert(item,'unknown batch member in database');
    assert.equal(JSON.parse(row.correlation),item.event.data.team);
    if(!expectedByReceipt.has(row.receipt))expectedByReceipt.set(row.receipt,[]);
    expectedByReceipt.get(row.receipt).push(item.event.eventId);
  }
  for(const call of handoffs)assert.deepEqual(call.members,expectedByReceipt.get(call.messageId),'ordered host batch membership');
  const repeatedHandoffs=handoffs.length-new Set(handoffs.map(m=>m.messageId)).size;
  assert.equal(repeatedHandoffs,scenario==='after-queued-inbox'?1:0,'unexpected handoff retry');
  const executions=new Map();
  for(const effect of effects){
    const teams=new Set();
    for(const id of effect.members){
      const k=key(id),up=truth.get(k),row=rows.get(k);assert(up&&row,'host woke on unknown event');
      assert(up.event.data.eligible,'host woke on filtered input');
      assert.equal(row.receipt,effect.messageId,'wrong batch/receipt linkage');
      teams.add(up.event.data.team);executions.set(k,(executions.get(k)??0)+1);
    }
    assert.equal(teams.size,1,'cross-key batch');
  }
  const counts={pluginLost:0,upstreamUnavailable:0,filtered:0,expired:0,quarantinedUnexecuted:0,
    quarantinedWithEffect:0,completed:0,duplicateExecutedMembers:0};
  assert.equal(rows.size,final.rows.length,'duplicate event in queue');
  for(const k of rows.keys())assert(truth.has(k),'unexpected persisted key');
  for(const [k,up] of truth){
    const row=rows.get(k),n=executions.get(k)??0;
    if(!row){counts[upstream.gaps.includes(up.event.eventId)?'upstreamUnavailable':'pluginLost']++;continue;}
    if(n>1)counts.duplicateExecutedMembers+=n-1;
    if(!up.event.data.eligible){assert.equal(row.reason,'filtered');assert.equal(n,0);counts.filtered++;continue;}
    if(row.reason==='schedule-expired'){assert.equal(n,0);counts.expired++;continue;}
    if(row.task==='unknown'){assert.equal(row.state,'rejected');assert.equal(row.reason,'handoff-unconfirmed');
      counts[n?'quarantinedWithEffect':'quarantinedUnexecuted']++;continue;}
    assert.equal(n,1,'missing or repeated host effect: '+up.event.eventId);
    assert.equal(row.state,'delivered');assert.equal(row.task,'completed');assert.equal(row.held,0);counts.completed++;
  }
  const unknown=counts.quarantinedUnexecuted+counts.quarantinedWithEffect;
  assert.equal(counts.pluginLost,0);assert.equal(counts.duplicateExecutedMembers,0);
  assert.equal(counts.upstreamUnavailable,upstream.gaps.length);
  if(['before-host','after-effect-before-session'].includes(scenario)){
    assert(unknown>0);assert.equal(scenario==='before-host'?counts.quarantinedWithEffect:counts.quarantinedUnexecuted,0);
  }else assert.equal(unknown,0);
  if(scenario==='expiry')assert.equal(counts.expired,truth.size-counts.filtered);else assert.equal(counts.expired,0);
  const duplicateWakes=effects.length-new Set(effects.map(s=>s.messageId)).size;assert.equal(duplicateWakes,0);
  return {scenario,unique:truth.size,upstreamOccurrences:records(dir,'upstream.jsonl').length,stored:rows.size,wakes:effects.length,
    duplicateWakes,handoffCalls:handoffs.length,repeatedHandoffs,...counts,recoveryToSettledMs:at===null?null:Date.now()-at,elapsedMs:Date.now()-startAt};
}

export async function runFault(plugin,root,scenario){
  assert(scenarios.includes(scenario));
  const dir=join(root,scenario);mkdirSync(dir);mkdirSync(join(dir,'work'));
  const upstream=await source(dir,scenario);
  const route={id:'build',sessionId:'build-session',workspace:join(dir,'work'),event:'build.finished',endpoint:upstream.endpoint,wake:true,
    sandboxMode:'read-only',instruction:'Record eligible build results.',minimumWakeIntervalMs:1000,
    projection:{fields:{id:'id',team:'team'},where:[{path:'eligible',op:'eq',value:true}]},
    schedule:{by:'team',merge:true,debounceMs:120,...(scenario==='expiry'?{expiresMs:400}:{})}};
  save(dir,'config.json',{statePath:join(dir,'queue.sqlite'),subscriptions:[route]});
  const switched=scenario==='pause-switch',network=scenario.startsWith('network-');
  const startAt=Date.now();let recoveryAt=null,child;
  try{
    child=worker(plugin,dir,scenario,switched?'push':'poll',switched||scenario==='expiry');
    if(crashes.has(scenario)){
      await child.wait(()=>existsSync(join(dir,'injection.jsonl')),'fault barrier '+scenario);
      await child.stop(true);child=null;
      const snap=snapshot(dir);save(dir,'at-crash.json',snap);
      if(scenario==='before-ingress-commit'){assert.equal(snap.cursor,'0');assert.equal(snap.rows.length,0);}
      else{assert.equal(snap.cursor,'9');assert.equal(snap.rows.length,8);}
      recoveryAt=Date.now();child=worker(plugin,dir,'restart');
    }else if(switched){
      await child.wait(s=>s?.cursor==='2','Push delivery');
      await child.command('pause','paused');upstream.publishWhilePaused();
      await child.stop();child=null;
      assert.equal(records(dir,'host-effects.jsonl').length,0);
      recoveryAt=Date.now();child=worker(plugin,dir,'restart','poll');
      await child.wait(s=>s?.state==='cancelled','paused restart');await child.command('resume','resumed');
    }
    const target=network?(scenario==='network-emit-only'?3:6):8;
    await child.wait(s=>s && s.recent.length===target && !s.counts.pending&&!s.counts.dispatching &&
      s.recent.every(r=>r.task!=='tracking'),'terminal '+scenario);
    const terminalAt=Date.now();
    await child.stop();child=null;
    if(scenario==='abort-ingress'||scenario==='abort-settle'){
      const [rollback]=records(dir,'rollback.jsonl');assert(rollback,'no post-rollback observation');
      if(scenario==='abort-ingress'){assert.equal(rollback.cursor,'0');assert.deepEqual(rollback.rows,[]);}
      else{assert(rollback.rows.some(r=>r.state==='dispatching'));assert(rollback.tasks.some(r=>r.task==='tracking'));}
      recoveryAt=records(dir,'injection.jsonl')[0].at;
    }
    if(network){
      recoveryAt=records(dir,'transport.jsonl').find(r=>r.action==='socket-destroy').at;
      const retry=upstream.requests.find(r=>r.method==='events/poll'&&r.at>recoveryAt);
      assert(retry);assert.equal(retry.cursor,scenario==='network-replay'?'2':null,'reconnect watermark');
    }
    if(switched){
      assert(upstream.requests.some(r=>r.method==='events/stream'));
      assert.equal(upstream.requests.find(r=>r.method==='events/poll').cursor,'2');
    }
    const final=snapshot(dir);save(dir,'final.json',final);
    const result=reconcile(dir,scenario,upstream,final,recoveryAt,startAt);
    result.recoveryToSettledMs=recoveryAt===null?null:terminalAt-recoveryAt;
    save(dir,'result.json',result);return result;
  }finally{if(child)await child.stop(true);save(dir,'requests.json',upstream.requests);await upstream.close();}
}

if(fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  const [checkout,out,...requested]=process.argv.slice(2);
  if(!checkout||!out)throw Error('Usage: node bench/faults.mjs <plugin checkout> <new output directory> [scenarios]');
  const root=resolve(out);mkdirSync(root);
  const results=[];
  for(const scenario of requested.length?requested:scenarios){
    const result=await runFault(resolve(checkout),root,scenario);results.push(result);console.log(JSON.stringify(result));
  }
  save(root,'results.json',results);
}
