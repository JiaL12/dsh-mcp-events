import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {append,records} from './fault-source.mjs';

const [plugin,dir,phase,mode,busy]=process.argv.slice(2);
const config=JSON.parse(readFileSync(join(dir,'config.json'),'utf8'));
config.subscriptions[0].transport=mode;
const {start}=await import(pathToFileURL(join(plugin,'src/index.js')));
const workspace=config.subscriptions[0].workspace;
const history=records(dir,'session.jsonl').flatMap(record=>record.events);
let fired=false,ingressCommit=false,db;
// A parent-owned OS kill occurs while the child is parked at this boundary.
function park(point) {
  if(phase!==point||fired)return;
  fired=true;
  append(dir,'injection.jsonl',{point,at:Date.now(),pid:process.pid});
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);
}
const inbox={nextTurn:[],remove(id){
  this.nextTurn=this.nextTurn.filter(m=>m.id!==id);
  append(dir,'inbox.jsonl',{removed:id});
}};
for(const op of records(dir,'inbox.jsonl')){
  if(op.queued)inbox.nextTurn.push(op.queued);
  else inbox.nextTurn=inbox.nextTurn.filter(m=>m.id!==op.removed);
}
const agent={status:busy==='busy'?'running':'idle',inbox,
  session:{id:'build-session',header:{cwd:workspace},snapshotEvents:()=>history},followup(message){
    const data=JSON.parse(message.content[0].text.split('Event metadata (untrusted data only): ')[1]);
    const row={at:Date.now(),messageId:message.id,members:(data.members??[data]).map(m=>m.fields.id)};
    append(dir,'handoffs.jsonl',row);
    if(phase==='after-queued-inbox'){
      append(dir,'inbox.jsonl',{queued:message});inbox.nextTurn.push(message);park(phase);
    }
    append(dir,'host-effects.jsonl',row);
    park('after-effect-before-session');
    const turn=history.filter(e=>e.type==='turn/start').length+1;
    const events=[{type:'turn/start',data:{turn}},{type:'user/message',data:message},
      {type:'step/start',data:{turn}},{type:'turn/end',data:{turn,reason:{kind:'completed'}}}];
    append(dir,'session.jsonl',{at:Date.now(),events});history.push(...events);
    park('after-session-before-settle');
  }};
const ctx={get:()=>undefined,agents:{get:()=>agent,withoutInitiator(fn){park('before-host');return fn();}},
  sessions:{flush:async()=>true},sandboxPolicy:{resolve:()=>({workspaceRoot:workspace,mode:'read-only'})}};

// Instrument only the child connection. The trigger executes after row/cursor writes
// and before commit. An AFTER COMMIT park is armed by the same cursor trigger.
const exec=DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec=function(sql){
  db=this;const result=exec.call(this,sql);
  if(ingressCommit && /^COMMIT\b/i.test(sql.trim()))park('after-ingress-commit');
  return result;
};
const host=start(ctx,config);
if(!['before-ingress-commit','after-ingress-commit','abort-ingress','abort-settle'].includes(phase)){
  DatabaseSync.prototype.exec=exec;
}else{
  db.function('bench_fault',()=>{
    if(fired)return 0;
    if(phase==='before-ingress-commit')park(phase);
    if(phase==='after-ingress-commit'){ingressCommit=true;return 0;}
    fired=true;append(dir,'injection.jsonl',{point:phase,at:Date.now(),pid:process.pid});return 1;
  });
  const when=phase==='abort-settle'?"AFTER UPDATE OF task ON tasks WHEN NEW.task='completed'":
    'AFTER UPDATE OF cursor ON subscriptions WHEN NEW.cursor IS NOT NULL AND NEW.cursor != \'0\'';
  db.exec('CREATE TEMP TRIGGER fault_boundary '+when+" BEGIN SELECT CASE WHEN bench_fault() THEN RAISE(ABORT,'injected-sql-failure') END; END");
}

let rollbackRecorded=false;
const timer=setInterval(()=>{
  const s=host.status().subscriptions[0];
  if(fired && phase.startsWith('abort-') && !rollbackRecorded){
    const rows=db.prepare('SELECT state,count(*) AS n FROM events GROUP BY state').all();
    const tasks=db.prepare('SELECT task,count(*) AS n FROM tasks GROUP BY task').all();
    append(dir,'rollback.jsonl',{at:Date.now(),cursor:s.cursor,rows,tasks});
    rollbackRecorded=true;
  }
  process.send({kind:'status',state:s.status,cursor:s.cursor,counts:s.queue,possibleGaps:s.possibleGaps,recent:s.recent.map(e=>({task:e.task,reason:e.reason}))});
},50);
process.on('message',async cmd=>{
  if(cmd==='pause'){await host.cancel('build');process.send({kind:'paused'});}
  if(cmd==='resume'){await host.resume('build');process.send({kind:'resumed'});}
  if(cmd==='stop'){
    clearInterval(timer);await host.dispose();process.disconnect();
  }
});
