// Drive the public store API on a real database with FULL synchronous commits.
// The source ledger is written before ingress. The host ledger is recorded separately.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,writeFileSync,readFileSync,statSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {cpus,release} from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';

const [implementation,output,scale='10000']=process.argv.slice(2);
if(!implementation||!output)throw Error('Usage: node bench/storage.mjs <checkout> <new-output-dir> [events]');
const count=Number(scale);
assert(Number.isSafeInteger(count)&&count>=100&&count<=100000);
const dir=resolve(output),dbPath=join(dir,'queue.sqlite');
if(existsSync(dir))throw Error('Use a new directory');
mkdirSync(dir,{recursive:true});
const write=(file,data)=>writeFileSync(join(dir,file),JSON.stringify(data,null,2));
const lines=(file,data)=>writeFileSync(join(dir,file),data.map(x=>JSON.stringify(x)).join('\n')+'\n');
const {openStore}=await import(pathToFileURL(resolve(implementation,'src/state.js')));
const routes=['lab0','lab1','lab2','lab3'];
const source=Array.from({length:count},(_,n)=>{
  const page=Math.floor(n/16),route=routes[page%4],ordinal=Math.floor(page/4)*16+n%16;
  const data={run:Math.floor(ordinal/8),metric:ordinal%59,summary:'worker finished experiment '+ordinal};
  return {route,key:'evt-'+ordinal,data,rejection:n%37===0?'filtered':undefined,
    timestamp:new Date(Date.UTC(2025,0,1)+((page*16)+(15-n%16))*1000).toISOString()};
});
lines('expected.ndjson',source);
const sqlSeen=new Set(),prepare=DatabaseSync.prototype.prepare;
let prepared=0,prepareMs=0;
DatabaseSync.prototype.prepare=function(sql){
  sqlSeen.add(sql);const start=performance.now(),statement=prepare.call(this,sql);
  prepared++;prepareMs+=performance.now()-start;return statement;
};
const store=openStore(dbPath);
const merged=id=>id==='lab1'||id==='lab3';
for(const id of routes)store.register({id,sessionId:'s',...(merged(id)?{schedule:{merge:true,by:'run',debounceMs:50,priority:0,expiresMs:0}}:{})});
const cpuStart=process.cpuUsage(),start=performance.now(),host=[],samples=[],ops=new Map();
const checkpoints=new Map(routes.map(r=>[r,null]));
function timed(name,fn) {
  const before=performance.now(),v=fn();
  if(!ops.has(name))ops.set(name,[]);
  ops.get(name).push(performance.now()-before);return v;
}
const sample=()=>samples.push({elapsedMs:performance.now()-start,rss:process.memoryUsage.rss(),db:statSync(dbPath).size});
let sent=0,replays=0;
async function drain() {
  for(const id of routes){
    while(true){
      const entry=timed('next',()=>store.next(id));
      if(!entry){
        if(!store.summary(id).pending) break;
        await sleep(10);continue;
      }
      assert(timed('begin',()=>store.begin(id,entry.key)));
      const members=merged(id)?store.members(entry.seq).map(x=>x.reference):[entry.key];
      host.push({route:id,id:entry.message_id,members,at:Date.now()});
      timed('settle',()=>store.settle(id,entry,'delivered','completed',{verification:'not-configured',reason:'finish'},true));
      if(host.length%128===0)sample();
    }
  }
}
for(let offset=0;offset<count;offset+=16){
  const page=source.slice(offset,offset+16),id=page[0].route,cursor=String(offset);
  const result=timed('accept',()=>store.accept(id,checkpoints.get(id),cursor,page));
  assert.equal(result.added,page.length);sent+=page.length;checkpoints.set(id,cursor);
  if(offset%64===0){
    const replay=timed('replay',()=>store.accept(id,cursor,cursor,page));
    assert.equal(replay.duplicates,page.length);replays+=page.length;
  }
  if((offset+16)%1600===0||offset+16>=count){await drain();sample();}
}
const elapsedMs=performance.now()-start,cpu=process.cpuUsage(cpuStart);
function distribution(a){
  const sorted=[...a].sort((x,y)=>x-y),p=q=>sorted[Math.max(0,Math.ceil(q*sorted.length)-1)];
  return {n:a.length,p50:p(.5),p95:p(.95),p99:p(.99),max:sorted.at(-1)};
}
const capacities=store.summary('lab0');
const route='pressure';
store.register({id:route,sessionId:'s'});
const input=Array.from({length:1000},(_,n)=>({key:'p'+n,data:{run:n}}));
for(let i=0;i<1000;i+=16)store.accept(route,store.subscription(route).cursor,String(i),input.slice(i,i+16));
const cursor=store.subscription(route).cursor;
assert.throws(()=>store.accept(route,cursor,'future',[{key:'overflow',data:{}}]),/QUEUE_CAPACITY/);
assert.equal(store.subscription(route).cursor,cursor);assert.equal(store.summary(route).pending,1000);
const allProbes={};
for(const [name,fn] of Object.entries({backloggedNext:()=>store.next(route),idleNext:()=>store.next('lab1'),
  held:()=>store.held('lab0'),history:()=>store.history('lab0',40),summary:()=>store.summary('lab0')})){
  for(let i=0;i<10;i++)fn();
  const time=[];for(let i=0;i<100;i++){const begin=performance.now();fn();time.push(performance.now()-begin);}
  allProbes[name]=distribution(time);
}
const freed=store.next(route);store.finish(route,freed.key,'rejected','test-drain');
assert.equal(store.accept(route,cursor,'future',[{key:'overflow',data:{}}]).added,1);assert.equal(store.summary(route).pending,1000);
store.close();DatabaseSync.prototype.prepare=prepare;
const db=new DatabaseSync(dbPath,{readOnly:true});
const queryPlans=[];
for(const sql of sqlSeen){
  if(!/^\s*(SELECT|UPDATE events AS e)/i.test(sql))continue;
  const plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all(...Array((sql.match(/\?/g)??[]).length).fill('lab0'));
  queryPlans.push({sql,plan:plan.map(x=>x.detail)});
}
const actual=db.prepare("SELECT e.subscription AS route,e.key,e.state,e.reason,e.received_at,e.message_id,coalesce(h.message_id,e.message_id) AS batch FROM events e LEFT JOIN scheduled s USING(seq) LEFT JOIN events h ON h.seq=s.leader WHERE e.subscription<>'pressure'").all();
const sqlVersion=db.prepare('SELECT sqlite_version() AS version').get().version;
db.close();
const key=(r,k)=>r+'/'+k,expected=new Map(source.map(x=>[key(x.route,x.key),x]));
assert.equal(actual.length,expected.size);
const observed=new Map(),identities=new Set(),latency=[];
for(const h of host){
  assert(!identities.has(h.id));identities.add(h.id);
  assert(h.members.length>0 && h.members.length<=16);
  let correlation;
  for(const member of h.members){
    const address=key(h.route,member),want=expected.get(address);
    assert(want&&!want.rejection);assert(!observed.has(address));
    if(correlation!==undefined)assert.equal(want.data.run,correlation);
    correlation=want.data.run;observed.set(address,h);
  }
}
for(const row of actual){
  const address=key(row.route,row.key),want=expected.get(address);assert(want);expected.delete(address);
  if(want.rejection){assert.equal(row.state,'rejected');assert.equal(row.reason,want.rejection);assert(!observed.has(address));}
  else{const wake=observed.get(address);assert(wake);assert.equal(row.state,'delivered');assert.equal(row.batch,wake.id);latency.push(wake.at-Date.parse(row.received_at));}
}
assert.equal(expected.size,0);
lines('agent.ndjson',host);lines('observed.ndjson',actual);write('query-plans.json',queryPlans);write('resources.json',samples);
const moduleDigests={};
for(const name of ['src/state.js','src/schedule.js','src/retention.js']){
  const file=resolve(implementation,name);
  if(existsSync(file))moduleDigests[name]=createHash('sha256').update(readFileSync(file)).digest('hex');
}
const report={implementation:resolve(implementation),moduleDigests,sourceEvents:count,wireDeliveries:sent+replays,replayedEvents:replays,
  filtered:count-latency.length,expired:0,upstreamUnrecoverable:0,pluginLost:0,duplicateWakes:0,
  wakes:host.length,mergeReduction:1-host.length/latency.length,elapsedMs,eventsPerSecond:count/(elapsedMs/1000),
  receiptToHostMs:distribution(latency),operationsMs:Object.fromEntries([...ops].map(([k,v])=>[k,distribution(v)])),
  probesMs:allProbes,cpuMs:(cpu.user+cpu.system)/1000,cpuAverageCores:(cpu.user+cpu.system)/1000/elapsedMs,
  peakSampledRssBytes:Math.max(...samples.map(x=>x.rss)),databaseBeforePressureBytes:samples.at(-1).db,
  initialRouteCounts:capacities,queueOverflow:{rolledBack:true,retryAfterDrain:true},
  statementCompilation:{calls:prepared,totalMs:prepareMs,includesPressureAndProbes:true},
  setup:{node:process.version,sqlite:sqlVersion,os:process.platform+' '+release(),arch:process.arch,cpu:cpus()[0]?.model,
    cpuCount:cpus().length,start:new Date(performance.timeOrigin+start).toISOString(),
    storage:'SQLite FULL / DELETE / exclusive',scope:'public storage API, simulated instantaneous host; HTTP and worker timers excluded'}};
write('summary.json',report);console.log(JSON.stringify({count,wakes:report.wakes,elapsedMs,throughput:report.eventsPerSecond,probes:allProbes}));
