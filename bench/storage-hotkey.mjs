// Planner probe. Seed long-dead correlation windows in an isolated DB and time
// the exact SELECT prepared by the supplied checkout, without host or commit I/O.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';

const [checkout,output]=process.argv.slice(2);
if(!checkout||!output)throw Error('Usage: node bench/storage-hotkey.mjs <checkout> <new-output-dir>');
const dir=resolve(output);
if(existsSync(dir))throw Error('Use a new output directory');
mkdirSync(dir,{recursive:true});
const {openStore}=await import(pathToFileURL(resolve(checkout,'src/state.js')));
const prepare=DatabaseSync.prototype.prepare;
let groupSql;
DatabaseSync.prototype.prepare=function(sql) {
  if(sql.includes('s.correlation=?')&&sql.includes('s.ready>?'))groupSql=sql;
  return prepare.call(this,sql);
};
const path=join(dir,'hot.sqlite'),store=openStore(path);
const routes=Array.from({length:12},(_,i)=>'route'+i);
for(const id of routes)store.register({id,schedule:{merge:true,by:'service',priority:0,expiresMs:0,debounceMs:1000}});
store.close();DatabaseSync.prototype.prepare=prepare;assert(groupSql);
const db=new DatabaseSync(path);
let seq=0;
const insertEvent=db.prepare('INSERT INTO events(subscription,key,data,received_at,message_id,state) VALUES(?,?,?,?,?,?)');
const insertWindow=db.prepare('INSERT INTO scheduled VALUES(?,?,?,?,?,?,?)');
const now=Date.now(),primary=routes[0],oldTime=now-86400000;
function seed(route,key,open=false){
  const id=String(++seq),received=open?now:oldTime;
  const {lastInsertRowid}=insertEvent.run(route,id,JSON.stringify({service:key}),new Date(received).toISOString(),id,open?'pending':'delivered');
  insertWindow.run(lastInsertRowid,lastInsertRowid,JSON.stringify(key),null,received+1000,0,0);
}
const samples=[];
function measure(depth,variant,open) {
  const stmt=db.prepare(groupSql);
  const cases=[['own-key','same'],['only-other-routes','other'],['absent','missing']];
  for(const [name,key] of cases){
    const args=[primary,JSON.stringify(key),now,now],expected=name==='own-key'&&open;
    const plan=db.prepare('EXPLAIN QUERY PLAN '+groupSql).all(...args).map(x=>x.detail);
    for(let i=0;i<15;i++)assert.equal(!!stmt.get(...args),expected);
    const ms=[];
    for(let i=0;i<100;i++){const start=performance.now(),v=stmt.get(...args);ms.push(performance.now()-start);assert.equal(!!v,expected);}
    const sorted=[...ms].sort((a,b)=>a-b);
    samples.push({depth,variant,open,name,p50:sorted[49],p95:sorted[94],p99:sorted[98],ms,plan});
  }
}
function compare(depth,open){
  // Compare both indexes inside a transaction like the actual ingress path.
  db.exec('SAVEPOINT prototype');
  try{
    measure(depth,'shipped',open);
    const newIndex=db.prepare("SELECT 1 FROM sqlite_schema WHERE name='scheduled_open_window'").get();
    if(newIndex){
      db.exec('DROP INDEX scheduled_open_window; CREATE INDEX legacy_key ON scheduled(correlation,seq) WHERE seq=leader');
      measure(depth,'legacy-sequence-index',open);
    }else{
      db.exec('DROP INDEX scheduled_key; CREATE INDEX candidate_ready ON scheduled(correlation,ready) WHERE seq=leader');
      measure(depth,'prototype-range-index',open);
    }
  }finally{db.exec('ROLLBACK TO prototype; RELEASE prototype');}
}
let loaded=0;
for(const depth of [100,1000,10000]){
  db.exec('BEGIN');
  while(loaded<depth){
    seed(primary,'same');
    seed(routes[1+loaded%(routes.length-1)],'other');
    loaded+=2;
  }
  db.exec('COMMIT');
  compare(depth,false);
  db.exec('SAVEPOINT live');
  for(const route of routes.slice(1))seed(route,'other',true);
  seed(primary,'same',true);
  compare(depth,true);
  db.exec('ROLLBACK TO live; RELEASE live');
}
const version=db.prepare('SELECT sqlite_version() AS v').get().v;
db.close();
writeFileSync(join(dir,'hotkey.json'),JSON.stringify({workload:'Synthetic SQLite read probe; equal closed heads in target route and eleven competing routes, plus optional active heads. No model calls, CPU/wall per query only.',sqlite:version,node:process.version,query:groupSql,samples},null,2));
console.log(JSON.stringify(samples.filter(x=>x.depth===10000).map(({name,variant,open,p50,p95})=>({name,variant,open,p50,p95}))));
