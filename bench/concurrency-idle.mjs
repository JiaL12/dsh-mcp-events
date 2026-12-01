// Count actual SQL reads and CPU with idle Sessions at the supported route cap.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {setTimeout as sleep} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';

const [checkout,output,nArg='24']=process.argv.slice(2);
if(!checkout||!output)throw Error('Usage: node bench/concurrency-idle.mjs <checkout> <fresh-dir> [sessions]');
const count=Number(nArg);assert(Number.isInteger(count)&&count>=1&&count<=24);
const dir=resolve(output);mkdirSync(dir);
const work=join(dir,'work');mkdirSync(work);
const {start}=await import(pathToFileURL(resolve(checkout,'src/index.js')));
const {extension}=await import(pathToFileURL(resolve(checkout,'src/mcp.js')));
const sqlProbe=new DatabaseSync(':memory:'),proto=Object.getPrototypeOf(sqlProbe.prepare('SELECT 1'));sqlProbe.close();
const queueReads=new WeakSet(),prepare=DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare=function(sql){
  const statement=prepare.call(this,sql);
  if(sql.includes('AS priority FROM events'))queueReads.add(statement);
  return statement;
};
let gets=0,alls=0,nextCalls=0,started=0;
const get=proto.get,all=proto.all;
proto.get=function(...args){if(started){
    gets++;
    // The old queue query reads both states at once. The new path first
    // probes dispatching and then pending. Count the logical selection once.
    if(queueReads.has(this)&&args[1]!=='pending')nextCalls++;
  }
  return get.apply(this,args);};
proto.all=function(...args){if(started)alls++;return all.apply(this,args);};
const ids=Array.from({length:count},(_,i)=>'idle'+i);
const routes=ids.map(id=>({id,event:id,sessionId:id,endpoint:'http://127.0.0.1:1/mcp',workspace:work,wake:false,sandboxMode:'read-only'}));
const seen=new Set();
async function rpc(_url,init){
  const {method,id,params}=JSON.parse(init.body);let result;
  if(method==='server/discover')result={capabilities:{extensions:{[extension]:{}}}};
  else if(method==='events/list')result={events:ids.map(name=>({name,delivery:['poll'],inputSchema:{type:'object'},payloadSchema:{type:'object'}}))};
  else {seen.add(params.name);result={events:[],cursor:'quiet',hasMore:false,truncated:false,nextPollMs:60000};}
  return Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...result}});
}
let controller;
try{
  controller=start({get:()=>undefined},{subscriptions:routes,maxConcurrent:2,statePath:join(dir,'queue.sqlite')},{fetch:rpc});
  for(let i=0;i<100&&seen.size!==count;i++)await sleep(50);
  assert.equal(seen.size,count);await sleep(600);
  const cpu=process.cpuUsage();const beforeRss=process.memoryUsage.rss();started=performance.now();
  await sleep(6000);const elapsedMs=performance.now()-started,used=process.cpuUsage(cpu);
  const report={sessions:count,elapsedMs,getCalls:gets,allCalls:alls,nextCalls,nextPerSecond:nextCalls*1000/elapsedMs,readsPerSecond:(gets+alls)*1000/elapsedMs,
    cpuMs:(used.system+used.user)/1000,averageCpuCores:(used.system+used.user)/(1000*elapsedMs),rssDeltaBytes:process.memoryUsage.rss()-beforeRss};
  started=0;writeFileSync(join(dir,'summary.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await controller?.dispose();proto.get=get;proto.all=all;DatabaseSync.prototype.prepare=prepare;}
