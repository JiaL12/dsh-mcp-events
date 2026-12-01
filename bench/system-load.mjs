// Paired system load through TCP, Streamable HTTP and real plugin lifecycle.
import assert from 'node:assert/strict';
import {execFile,fork} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync,appendFileSync,readFileSync,readdirSync,statSync} from 'node:fs';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';

const [implementation,output]=process.argv.slice(2);
if(!implementation||!output)throw Error('Usage: node bench/system-load.mjs <implementation> <fresh-output-dir>');
const dir=resolve(output),checkout=resolve(implementation);
mkdirSync(dir);mkdirSync(join(dir,'workspace'));
const save=(file,data)=>writeFileSync(join(dir,file),JSON.stringify(data,null,2));
const append=(file,data)=>appendFileSync(join(dir,file),JSON.stringify(data)+'\n');
const readLines=file=>readFileSync(join(dir,file),'utf8').trim().split('\n').map(l=>JSON.parse(l));
const hash=s=>createHash('sha256').update(s).digest('hex');
const srcHashes=()=>Object.fromEntries(readdirSync(join(checkout,'src')).filter(f=>f.endsWith('.js')).sort()
  .map(f=>[f,hash(readFileSync(join(checkout,'src',f)))]));
const code=srcHashes(),names=Array.from({length:8},(_,i)=>'lab'+i),count=1250,now=Date.now();
const fixture=new Map(),planned=[],plannedWire=[];
for(const name of names){
  const wire=[];
  for(let n=0;n<count;n++){
    const group='run-'+Math.floor(n/16),eventId=name+'-'+n;
    const event={name,eventId,timestamp:new Date(1700000000000+Math.floor(n/16)*16000-(n%16)*1000).toISOString(),
      data:{id:eventId,group,accept:n%97!==0}};
    planned.push({route:name,n,event});wire.push(event);
    if(n%127===31)wire.push(event);
  }
  fixture.set(name,wire);plannedWire.push(...wire.map(e=>[name,e.eventId]));
}
const upstreamBytes=planned.map(x=>JSON.stringify(x)+'\n').join('');
writeFileSync(join(dir,'upstream.ndjson'),upstreamBytes);save('wire.json',plannedWire);
save('setup.json',{checkout,srcHashes:code,sourceSha256:hash(upstreamBytes),wireSha256:hash(JSON.stringify(plannedWire)),
  total:planned.length,wire:plannedWire.length,routeCount:8,sessionCount:8,maxConcurrent:4,hostServiceMs:30,groupSize:16,
  debounceMs:300,cooldownMs:1000,perRouteLimit:1000,hostInitiallyBusy:true,deadlineMs:220000,node:process.version,sqlite:process.versions.sqlite});
const payloadSchema={type:'object',properties:{id:{type:'string'},group:{type:'string'},accept:{type:'boolean'}}};
const descriptors=names.map(name=>({name,delivery:['poll'],inputSchema:{type:'object'},payloadSchema}));
const started=new Set(),cursorEnd=new Map(),seenPages=new Map();
let published=false,requestBytes=0,responseBytes=0,requestCount=0,offered=0,repeatPages=0;
const srv=createServer(async(req,res)=>{
  try{
    assert.equal(req.method,'POST');assert.equal(req.url,'/mcp');
    let text='';for await(const bytes of req){requestBytes+=bytes.length;text+=bytes;}
    const {id,method,params}=JSON.parse(text);let reply;requestCount++;
    if(method==='server/discover')reply={capabilities:{extensions:{'io.modelcontextprotocol/events':{}}}};
    else if(method==='events/list')reply={events:descriptors};
    else{
      assert.equal(method,'events/poll');assert.equal(params.maxEvents,16);
      const name=params.name,wire=fixture.get(name);assert(wire);
      const offset=Number(params.cursor??0);assert(Number.isInteger(offset)&&offset>=0&&offset<=wire.length);
      // A null position starts at the current empty stream; publish only when all eight routes have it.
      if(params.cursor==null){assert(!published);started.add(name);}
      const batch=published?wire.slice(offset,offset+16):[],next=offset+batch.length;
      reply={events:batch,cursor:String(next),hasMore:published && next<wire.length,truncated:false,nextPollMs:1000};
      if(batch.length){
        offered+=batch.length;
        const key=name+'/'+offset;
        repeatPages+=Number(seenPages.has(key));seenPages.set(key,next);cursorEnd.set(name,next);
      }
      append('rpc.ndjson',{at:Date.now(),route:name,offset,next,bytesIn:Buffer.byteLength(text),ids:batch.map(e=>e.eventId)});
    }
    const data=JSON.stringify({jsonrpc:'2.0',id,result:{resultType:'complete',...reply}});
    responseBytes+=Buffer.byteLength(data);res.writeHead(200,{'content-type':'application/json'});res.end(data);
  }catch(e){res.writeHead(500);res.end();append('errors.ndjson',{at:Date.now(),error:e.message});}
});
srv.listen(0,'127.0.0.1');await once(srv,'listening');
const endpoint='http://127.0.0.1:'+srv.address().port+'/mcp';
const child=fork(fileURLToPath(new URL('./system-load-host.mjs',import.meta.url)),[checkout,dir],{
  env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,DSH_HOME:join(dir,'profile')},silent:true,windowsHide:true});
child.stdout.on('data',b=>append('worker.ndjson',{out:b.toString()}));child.stderr.on('data',b=>append('worker.ndjson',{err:b.toString()}));
const exited=once(child,'exit');let serial=0,terminated=false;
function rpc(op,values={}){
  const id=++serial;
  return new Promise((ok,fail)=>{
    const cleanup=()=>{clearTimeout(timer);child.off('message',onMessage);child.off('exit',onExit);};
    const onMessage=m=>{if(m.id===id){cleanup();ok(m);}};
    const onExit=()=>{cleanup();fail(Error('Worker exited during '+op));};
    const timer=setTimeout(()=>{cleanup();fail(Error('Worker timed out during '+op));},30000);
    child.on('message',onMessage);child.once('exit',onExit);child.send({op,id,...values});
  });
}
async function ioCounters(){
  if(process.platform==='win32'){
    const cmd="$p=Get-CimInstance Win32_Process -Filter 'ProcessId="+child.pid+"'; $p | Select-Object ReadOperationCount,WriteOperationCount,ReadTransferCount,WriteTransferCount | ConvertTo-Json -Compress";
    const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],{windowsHide:true,timeout:12000});
    return {source:'Win32_Process',...JSON.parse(stdout.trim())};
  }
  if(process.platform==='linux'){
    const text=readFileSync('/proc/'+child.pid+'/io','utf8');
    return {source:'procfs',...Object.fromEntries(text.trim().split('\n').map(l=>{const [k,v]=l.split(':');return [k,Number(v.trim())];}))};
  }
  return {source:'unavailable'};
}
try{
  await rpc('start',{endpoint,names});
  const bootstrapDeadline=Date.now()+20000;
  while(started.size<names.length){assert(Date.now()<bootstrapDeadline,'bootstrap handshake timeout');await sleep(50);}
  const ioStart=await ioCounters(),start=await rpc('sample'),at=Date.now();published=true;
  const samples=[],pressure=new Map();let releasedAt=null,last,peakPending=0,peakRss=0;
  while(Date.now()-at<220000){
    const s=await rpc('sample');last=s;samples.push(s);append('samples.ndjson',s);
    peakPending=Math.max(peakPending,...s.rows.map(r=>r.queue.pending+r.queue.dispatching));
    peakRss=Math.max(peakRss,s.rss);
    for(const r of s.rows)if(r.error==='QUEUE_CAPACITY'&&!pressure.has(r.id))pressure.set(r.id,{at:s.at,offset:Number(r.cursor),queue:r.queue});
    if(!releasedAt && pressure.size===names.length){save('pressure.json',Object.fromEntries(pressure));await rpc('release');releasedAt=Date.now();}
    if(!releasedAt && Date.now()-at>45000)throw Error('Expected queue pressure on all routes');
    if(releasedAt && s.active===0 && s.rows.every(r=>r.queue.delivered+r.queue.rejected===count && r.queue.pending+r.queue.dispatching===0))break;
    await sleep(releasedAt?400:120);
  }
  assert(last.rows.every(r=>r.queue.delivered+r.queue.rejected===count),'drain timeout');assert.equal(last.active,0);
  const ioEnd=await ioCounters();await rpc('stop');await exited;terminated=true;
  const db=new DatabaseSync(join(dir,'queue.sqlite'),{readOnly:true});
  const rows=db.prepare(`SELECT e.key,e.subscription,e.state,e.reason,e.received_at,h.message_id AS receipt,t.task,t.held FROM events e
    LEFT JOIN scheduled s USING(seq) LEFT JOIN events h ON h.seq=s.leader LEFT JOIN tasks t ON t.message_id=h.message_id`).all();
  const storedCursors=Object.fromEntries(db.prepare('SELECT id,cursor FROM subscriptions').all().map(r=>[r.id,Number(r.cursor)]));
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();
  save('queue.json',rows);
  const source=readLines('upstream.ndjson'),byKey=new Map(rows.map(r=>[r.key,r])),observed=new Map(),effects=readLines('host.ndjson');
  const expected=new Map(source.map(s=>[s.event.eventId,s])),receipts=new Set(),groups=new Map(),delays=[],publicDelays=[];
  let duplicateWakes=0,duplicateMembers=0,wrongBatch=0,missing=0,filtered=0;
  for(const wake of effects){
    if(receipts.has(wake.receipt))duplicateWakes++;receipts.add(wake.receipt);
    assert.equal(wake.session,'session-'+wake.route);
    assert(wake.members.length>=1 && wake.members.length<=16);
    assert.equal(new Set(wake.members.map(x=>x.group)).size,1);
    const distinct=wake.route+'/'+wake.members[0].group;
    if(!groups.has(distinct))groups.set(distinct,[]);groups.get(distinct).push(wake.receipt);
    let previous=-1;
    for(const m of wake.members){
      const ledger=expected.get(m.id);assert(ledger);assert(ledger.n>previous);previous=ledger.n;
      assert.equal(ledger.route,wake.route);assert.equal(m.key,hash(m.id));assert.equal(m.group,ledger.event.data.group);assert(ledger.event.data.accept);
      if(observed.has(m.id))duplicateMembers++;observed.set(m.id,wake);
    }
  }
  let sampledPeakTotal=0;
  for(const s of samples)sampledPeakTotal=Math.max(sampledPeakTotal,s.rows.reduce((sum,r)=>sum+r.queue.pending+r.queue.dispatching,0));
  for(const item of source){
    const id=item.event.eventId,row=byKey.get(hash(id)),wake=observed.get(id);
    if(!row){missing++;continue;}assert.equal(row.subscription,item.route);
    if(!item.event.data.accept){assert.equal(row.reason,'filtered');assert.equal(row.state,'rejected');assert(!wake);filtered++;continue;}
    if(!wake){missing++;continue;}
    if(row.receipt!==wake.receipt || row.task!=='completed' ||row.state!=='delivered'||row.held!==0)wrongBatch++;
    delays.push(wake.at-Date.parse(row.received_at));publicDelays.push(wake.at-at);
  }
  for(const name of names){assert.equal(storedCursors[name],fixture.get(name).length);assert.equal(cursorEnd.get(name),storedCursors[name]);}
  const pages=readLines('rpc.ndjson');
  for(const name of names){const {offset}=pressure.get(name);assert(pages.filter(p=>p.route===name && p.offset===offset && p.ids.length).length>=2);}
  const percentile=values=>{const v=values.toSorted((a,b)=>a-b);return Object.fromEntries([50,95,99,100].map(q=>['p'+q,v[Math.ceil(v.length*q/100)-1]]));};
  const elapsedMs=last.at-at, eligible=source.length-filtered;
  const ioDelta=Object.fromEntries(Object.keys(ioEnd).filter(k=>k!=='source').map(k=>[k,Number(ioEnd[k])-Number(ioStart[k])]));
  const result={uniqueEvents:source.length,wireWithIntentionalDuplicates:plannedWire.length,filtered,eligible,stored:rows.length,wakes:effects.length,
    logicalGroups:groups.size,splitGroups:[...groups.values()].filter(a=>a.length>1).length,duplicateWakes,duplicateMembers,duplicateWakeRate:duplicateWakes/effects.length,
    wrongBatch,missing,pluginLossRate:missing/eligible,upstreamUnavailable:0,expired:0,mergeReduction:1-effects.length/eligible,
    elapsedMs,pressureGateMs:releasedAt-at,pressuredRoutes:pressure.size,maxSampledOutstandingPerRoute:peakPending,maxSampledOutstandingTotal:sampledPeakTotal,
    http:{requests:requestCount,requestBodyBytes:requestBytes,responseBodyBytes:responseBytes,offeredOccurrences:offered,repeatedNonemptyPages:repeatPages},
    acceptedUniquePerSec:source.length*1000/elapsedMs,receiptToHostMs:percentile(delays),publicationToHostMs:percentile(publicDelays),
    childCPUSeconds:(last.cpu.user+last.cpu.system-start.cpu.user-start.cpu.system)/1e6,peakSampledChildRSSBytes:peakRss,
    initialDbBytes:start.dbBytes,finalDbBytes:statSync(join(dir,'queue.sqlite')).size,processIO:{source:ioEnd.source,start:ioStart,end:ioEnd,delta:ioDelta},
    version:JSON.parse(readFileSync(join(checkout,'package.json'))).version,sourceSha256:hash(upstreamBytes),sourceHashes:code};
  assert.deepEqual(srcHashes(),code,'implementation changed while running');
  assert.equal(rows.length,source.length);assert.equal(pressure.size,8);assert.equal(missing+duplicateMembers+duplicateWakes+wrongBatch,0);assert(peakPending<=1000);
  save('summary.json',result);console.log(JSON.stringify({...result,sourceHashes:undefined,processIO:{source:ioEnd.source,delta:ioDelta}}));
}finally{
  if(!terminated && child.exitCode===null && !child.signalCode){child.kill('SIGKILL');await exited;}
  srv.closeAllConnections();await new Promise(ok=>srv.close(ok));
}
