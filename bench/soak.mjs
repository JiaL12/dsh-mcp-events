// Real queue, acquisition and lifecycle. The clock, burst shape and host service
// time are shared across versions; the upstream schedule and native wake log are independent.
import {mkdirSync, writeFileSync, appendFileSync, readFileSync, statSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {cpus,platform,release} from 'node:os';
import assert from 'node:assert/strict';

const [implementation,output,burstArgument='36']=process.argv.slice(2);
if (!implementation || !output) throw Error('Usage: node bench/soak.mjs <repo> <fresh-output-dir> [bursts]');
const root=resolve(implementation), dir=resolve(output), bursts=Number(burstArgument);
assert(Number.isSafeInteger(bursts) && bursts>0 && bursts<=1000);
mkdirSync(dir); // Require a fresh directory, including the workspace and database.
const workspace=join(dir,'workspace'),statePath=join(dir,'queue.sqlite');
mkdirSync(workspace);
const {start}=await import(pathToFileURL(join(root,'src/index.js')));
const {extension}=await import(pathToFileURL(join(root,'src/mcp.js')));
const json=(file,v)=>writeFileSync(join(dir,file),JSON.stringify(v,null,2));
const line=(file,v)=>appendFileSync(join(dir,file),JSON.stringify(v)+'\n');
const readLines=file=>readFileSync(join(dir,file),'utf8').trim().split('\n').filter(Boolean).map(s=>JSON.parse(s));
const hash=id=>createHash('sha256').update(id).digest('hex');
const interval=4000, serviceMs=1100, channelNames=['urgent','routine'];
const wire=Object.fromEntries(channelNames.map(k=>[k,[]]));
const sourceStart=Date.now()+750;
for(let burst=0;burst<bursts;burst++){
  for(const name of channelNames){
    const groups=name==='urgent'?4:(burst%3===0?1:0);
    if(!groups)continue;
    const due=sourceStart+burst*interval;
    const page=[];
    for(let g=0;g<groups;g++){
      const group=name+'-'+burst+'-'+g;
      // Newer source timestamp first to exercise out-of-order arrival.
      for(const n of [1,0]){
        const eventId=group+'-'+n, fields={id:eventId,group,accept:true};
        page.push({name,eventId,data:fields,timestamp:new Date(due-1000+n*100).toISOString()});
      }
    }
    page.push({...page[0],data:{...page[0].data}});
    const id=name+'-filtered-'+burst;
    page.push({name,eventId:id,data:{id,group:id,accept:false},timestamp:new Date(due).toISOString()});
    for(const event of page){wire[name].push({due,event});line('upstream.ndjson',{due,event});}
  }
}
const schema={type:'object',properties:{id:{type:'string'},group:{type:'string'},accept:{type:'boolean'}}};
const descriptors=channelNames.map(name=>({name,delivery:['poll'],inputSchema:{type:'object'},payloadSchema:schema}));
async function fetchFixture(_url,init){
  const {id,method,params}=JSON.parse(init.body);
  let result;
  if(method==='server/discover')result={capabilities:{extensions:{[extension]:{}}}};
  else if(method==='events/list')result={events:descriptors};
  else {
    assert.equal(method,'events/poll');
    const rows=wire[params.name],offset=Number(params.cursor??0),batch=[];
    let pos=offset;
    while(pos<rows.length && rows[pos].due<=Date.now() && batch.length<params.maxEvents)batch.push(rows[pos++].event);
    if(batch.length)line('poll.ndjson',{at:Date.now(),route:params.name,offset,pos,ids:batch.map(e=>e.eventId)});
    result={cursor:String(pos),events:batch,truncated:false,hasMore:pos<rows.length && rows[pos].due<=Date.now(),nextPollMs:1000};
  }
  return Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...result}});
}
const history=[];let turns=0,finishTimer;
const marker='Event metadata (untrusted data only): ';
const agent={status:'idle',inbox:{nextTurn:[]},session:{id:'soak',header:{cwd:workspace},snapshotEvents:()=>history},
  followup(message){
    assert.equal(this.status,'idle');
    const contents=message.content[0].text;
    const payload=JSON.parse(contents.slice(contents.indexOf(marker)+marker.length));
    const members=payload.members??[{reference:payload.reference,fields:payload.fields}];
    line('host.ndjson',{at:Date.now(),receipt:message.id,route:payload.type,members:members.map(m=>({id:m.fields.id,reference:m.reference,group:m.fields.group}))});
    const turn=++turns;this.status='running';
    history.push({type:'turn/start',data:{turn}},{type:'user/message',data:message},{type:'step/start',data:{turn}});
    finishTimer=setTimeout(()=>{history.push({type:'turn/end',data:{turn,reason:{kind:'completed'}}});this.status='idle';},serviceMs);
  }};
const ctx={get:()=>undefined,agents:{get:()=>agent,withoutInitiator:fn=>fn()},sessions:{flush:async()=>true},
  sandboxPolicy:{resolve:()=>({workspaceRoot:workspace,mode:'read-only'})}};
const subscriptions=channelNames.map(id=>({id,event:id,endpoint:'http://127.0.0.1:1/mcp',sessionId:'soak',workspace,
  sandboxMode:'read-only',wake:true,instruction:'Summarize the events.',minimumWakeIntervalMs:1000,
  projection:{fields:{id:'id',group:'group'},where:[{path:'accept',op:'eq',value:true}]},
  schedule:{by:'group',merge:true,debounceMs:120,priority:id==='urgent'?9:0}}));
const expectedUnique=new Set(Object.values(wire).flat().map(x=>x.event.eventId)).size;
const begin=Date.now(),cpu0=process.cpuUsage();
const config={statePath,subscriptions,maxConcurrent:1};
const h=start(ctx,config,{fetch:fetchFixture});
let peakRss=0,peakDb=0,peakPending=0,drained=false;
try{
  while(Date.now()<sourceStart+bursts*interval*2.5+15000){
    await sleep(1000);
    const rows=h.status().subscriptions.map(r=>({route:r.id,...r.queue,status:r.status}));
    const rss=process.memoryUsage().rss,dbBytes=statSync(statePath).size;
    peakRss=Math.max(peakRss,rss);peakDb=Math.max(peakDb,dbBytes);
    peakPending=Math.max(peakPending,rows.reduce((s,r)=>s+r.pending,0));
    line('samples.ndjson',{at:Date.now(),rss,dbBytes,cpu:process.cpuUsage(cpu0),rows,turns});
    const done=rows.reduce((sum,r)=>sum+r.delivered+r.rejected,0);
    if(done===expectedUnique && agent.status==='idle'){await sleep(500);drained=true;break;}
  }
} finally {await h.dispose();clearTimeout(finishTimer);}
const end=Date.now(),cpu=process.cpuUsage(cpu0);
const db=new DatabaseSync(statePath,{readOnly:true});
const rows=db.prepare(`SELECT e.key,e.state,e.reason,e.received_at,e.subscription AS route,
  h.message_id AS receipt,t.started,t.task FROM events e LEFT JOIN scheduled m ON m.seq=e.seq
  LEFT JOIN events h ON h.seq=m.leader LEFT JOIN tasks t ON t.message_id=h.message_id`).all();
db.close();json('queue.json',rows);
const upstream=readLines('upstream.ndjson'),expected=new Map(upstream.map(x=>[x.event.eventId,x]));
const wakes=readLines('host.ndjson'),observed=new Map(),nativeReceipt=new Set();
let repeatReceipts=0;
for(const w of wakes){
  if(nativeReceipt.has(w.receipt))repeatReceipts++;
  nativeReceipt.add(w.receipt);
  assert.equal(new Set(w.members.map(m=>m.group)).size,1);
  for(const m of w.members){
    assert.equal(m.reference,hash(m.id));
    assert.equal(expected.get(m.id)?.event.name,w.route);
    assert.equal(expected.get(m.id).event.data.group,m.group);
    const seen=observed.get(m.id)??[];seen.push(w);observed.set(m.id,seen);
  }
}
const byHash=new Map(rows.map(r=>[r.key,r]));
const delays={urgent:[],routine:[]},upstreamDelays={urgent:[],routine:[]};
let missing=0,filtered=0,extra=0,expiry=0,repeatMembers=0,batchMismatch=0;
for(const [id,source] of expected){
  const row=byHash.get(hash(id)),got=observed.get(id)??[];
  if(!row || row.route!==source.event.name){missing++;continue;}
  if(!source.event.data.accept){
    if(row.reason==='filtered' && !got.length)filtered++;else extra++;
    continue;
  }
  if(row.reason==='schedule-expired'){expiry++;continue;}
  if(!got.length){missing++;continue;}
  repeatMembers+=got.length-1;
  if(row.receipt!==got[0].receipt || row.task!=='completed' ||row.state!=='delivered')batchMismatch++;
  delays[row.route].push(got[0].at-Date.parse(row.received_at));
  upstreamDelays[row.route].push(got[0].at-source.due);
}
const distribution=values=>{
  const v=values.toSorted((a,b)=>a-b);
  return Object.fromEntries([['n',v.length],...[[50,.5],[95,.95],[99,.99],[100,1]].map(([n,q])=>['p'+n,v[Math.ceil(q*v.length)-1]??null])]);
};
const accepted=[...expected.values()].filter(x=>x.event.data.accept).length;
const loadEnd=sourceStart+(bursts-1)*interval;
const report={node:process.version,sqlite:process.versions.sqlite,platform:platform()+' '+release(),cpuModel:cpus()[0].model,
  durationMs:end-begin,productionMs:loadEnd-sourceStart,serviceMs,burstIntervalMs:interval,bursts,drained,
  wire:upstream.length,unique:expected.size,eligible:accepted,filtered,expiry,upstreamUnreplayable:0,pluginMissing:missing,
  pluginLossRate:missing/accepted,unexpected:extra,batchMismatch,duplicateNativeReceipts:repeatReceipts,duplicateWakeRate:repeatReceipts/wakes.length,
  repeatedMembers:repeatMembers,wakes:wakes.length,mergeReduction:1-wakes.length/accepted,
  wakesDuringProduction:Object.fromEntries(channelNames.map(n=>[n,wakes.filter(w=>w.route===n&&w.at<loadEnd).length])),
  firstRoutineWakeMs:wakes.find(w=>w.route==='routine')?.at-sourceStart,uniqueEventsPerSecond:expected.size*1000/(end-begin),
  latencyMs:{all:distribution(Object.values(delays).flat()),...Object.fromEntries(channelNames.map(n=>[n,distribution(delays[n])]))},
  productionToWakeMs:distribution(Object.values(upstreamDelays).flat()),
  cpuMs:(cpu.user+cpu.system)/1000,meanCpuCores:(cpu.user+cpu.system)/(1000*(end-begin)),
  peakRssBytes:peakRss,peakDbBytes:peakDb,finalDbBytes:statSync(statePath).size,peakPending};
json('summary.json',report);console.log(JSON.stringify(report));
if(!drained || missing || extra || batchMismatch || repeatReceipts || repeatMembers || rows.length!==expected.size)process.exitCode=1;
