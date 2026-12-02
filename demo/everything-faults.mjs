// Supply the absolute path of the official server-everything dist/index.js.
import {spawn} from 'node:child_process';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {start} from '../src/index.js';
import {eventsClient} from '../src/mcp.js';
import {createServer} from 'node:net';
if(process.argv[2]==='worker'){
  const [folder,endpoint,transport]=process.argv.slice(3);
  const route={id:'ticks',event:'clock-tick',endpoint,transport,arguments:{},sessionId:'s',workspace:join(folder,'work'),sandboxMode:'read-only',wake:false};
  const host=start({}, {statePath:join(folder,'queue.sqlite'),subscriptions:[route]});
  process.on('message',()=>process.send(host.status().subscriptions[0]));
}else{
  const official=resolve(process.argv[2]);
  const folder=mkdtempSync(join(tmpdir(),'everything-push-'));mkdirSync(join(folder,'work'));
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(ok=>probe.close(ok));
  const endpoint='http://127.0.0.1:'+port+'/mcp';
  const launch=()=>spawn(process.execPath,[official,'streamableHttp'],{env:{...process.env,PORT:String(port),HOST:'127.0.0.1'},stdio:'ignore',windowsHide:true});
  const worker=mode=>spawn(process.execPath,[fileURLToPath(import.meta.url),'worker',folder,endpoint,mode],{stdio:['ignore','ignore','inherit','ipc'],windowsHide:true});
  async function stop(child){if(child.exitCode===null && !child.signalCode){const done=once(child,'exit');child.kill();await done;}}
  let server=launch(),client=worker('push');
  async function wait(test){
    const end=Date.now()+45000;let row;
    while(Date.now()<end){const next=once(client,'message');client.send('status');[row]=await next;if(test(row))return row;await sleep(150);}
    throw Error(JSON.stringify(row));
  }
  try {
    const first=await wait(row=>row.recent.length>=1);
    await stop(server);await wait(row=>row.status==='backoff');await sleep(5200);server=launch();
    const resumed=await wait(row=>row.recent.length>=first.recent.length+1);
    await stop(client);await sleep(5200);client=worker('poll');
    const last=await wait(row=>row.recent.length>resumed.recent.length);
    assert.equal(new Set(last.recent.map(e=>e.key)).size,last.recent.length);
    const firstTick=Number(first.cursor.match(/\d+$/)[0]),lastTick=Number(last.cursor.match(/\d+$/)[0]);
    assert.equal(last.recent.length-first.recent.length,lastTick-firstTick);
    // An explicit age floor asks the upstream to skip an old real checkpoint.
    const bounded=eventsClient(endpoint,{maxAgeMs:0});
    const descriptor=(await bounded.discover()).get('clock-tick');
    const fresh=await bounded.poll(descriptor,{},null);
    assert.equal(fresh.truncated,false);assert.equal(fresh.events.length,0);
    const page=await bounded.poll(descriptor,{},first.cursor);
    assert.equal(page.truncated,true);assert.notEqual(page.cursor,first.cursor);
    const stopStream=new AbortController();
    const signal=AbortSignal.any([stopStream.signal,AbortSignal.timeout(10000)]);
    let activation;
    await assert.rejects(bounded.stream(descriptor,{},first.cursor,signal,result=>{
      activation=result;stopStream.abort();
    }),{name:'AbortError'});
    assert.equal(activation.truncated,true);
    console.log(JSON.stringify({first:first.cursor,reconnected:resumed.cursor,afterClientCrashAndSwitchToPoll:last.cursor,
      uniqueEvents:last.recent.length,gaps:last.gaps,maxAgeMs:0,pollTruncated:page.truncated,pushTruncated:activation.truncated,
      nullCursorTruncated:fresh.truncated,folder}));
  }finally{await stop(client);await stop(server);}
}
