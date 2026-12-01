// node bench/webhook-soak.mjs <checkout> <new output directory> [seconds, min 650] [candidate|baseline]
import {fork} from 'node:child_process';
import {createServer} from 'node:http';
import {createServer as probePort} from 'node:net';
import {createHmac,randomBytes,randomUUID,createHash} from 'node:crypto';
import {once} from 'node:events';
import {appendFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';

const [checkout,directory,seconds='720',mode='candidate']=process.argv.slice(2);
assert(['candidate','baseline'].includes(mode));
const retention=mode==='candidate';
if(!checkout||!directory||!Number.isFinite(Number(seconds))||Number(seconds)<650)throw Error('Specify checkout, new output directory and at least 650 seconds');
const root=resolve(directory),plugin=resolve(checkout),duration=Number(seconds)*1000;
mkdirSync(root);mkdirSync(join(root,'work'));
const record=(name,data)=>appendFileSync(join(root,name),JSON.stringify(data)+'\n',{flush:true});
const save=(name,data)=>writeFileSync(join(root,name),JSON.stringify(data,null,2)+'\n');
const ledger=name=>readFileSync(join(root,name),'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x));
const key=randomBytes(32),secret='whsec_'+key.toString('base64'),bearer=randomUUID(),name='build.finished';
const portProbe=probePort();portProbe.listen(0,'127.0.0.1');await once(portProbe,'listening');const port=portProbe.address().port;await new Promise(ok=>portProbe.close(ok));
let grants=0,unsub=0,leaseEnd=0,first,duplicateChecked=false,nextId=0;
async function post(id,event,issued=Math.floor(Date.now()/1000)){
  const body=JSON.stringify(event),signature=createHmac('sha256',key).update(id+'.'+issued+'.'+body).digest('base64');
  return fetch('http://127.0.0.1:'+port+'/events',{method:'POST',signal:AbortSignal.timeout(5000),headers:{
    'content-type':'application/json','webhook-id':id,'webhook-timestamp':String(issued),'x-mcp-subscription-id':'lease1','webhook-signature':'v1,'+signature},body});
}
const rpc=createServer(async(req,res)=>{
  try{
    assert.equal(req.headers.authorization,'Bearer '+bearer);
    let text='';for await(const data of req)text+=data;const {id,method,params}=JSON.parse(text);let result={};
    if(method==='server/discover')result={capabilities:{extensions:{'io.modelcontextprotocol/events':{}}}};
    else if(method==='events/list')result={events:[{name,delivery:['webhook'],inputSchema:{type:'object'},payloadSchema:{type:'object',properties:{
      id:{type:'string'},group:{type:'string'},note:{type:'string'}}}}]};
    else if(method==='events/subscribe'){
      assert.equal(params.delivery.secret,secret);assert.equal(params.delivery.url,'https://soak.invalid/events');
      const challenge=randomUUID(),verified=await post('challenge_'+challenge,{type:'verification',challenge});
      assert.equal(verified.status,200);assert.deepEqual(await verified.json(),{challenge});
      const now=Date.now();record('leases.jsonl',{at:now,remainingPreviousMs:leaseEnd?leaseEnd-now:null,type:'grant'});
      leaseEnd=now+25000;grants++;result={id:'lease1',refreshBefore:new Date(leaseEnd).toISOString(),truncated:false};
    }else if(method==='events/unsubscribe'){unsub++;record('leases.jsonl',{at:Date.now(),type:'unsubscribe'});}
    else throw Error('unexpected method');
    res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({jsonrpc:'2.0',id,result:{resultType:'complete',...result}}));
  }catch(e){res.writeHead(500);res.end();record('errors.jsonl',{at:Date.now(),error:e.message.replaceAll(secret,'redacted').replaceAll(bearer,'redacted')});}
});
rpc.listen(0,'127.0.0.1');await once(rpc,'listening');
const proc=fork(fileURLToPath(new URL('./webhook-soak-host.mjs',import.meta.url)),[plugin,root],{silent:true,windowsHide:true,
  env:{...process.env,DSH_HOME:join(root,'profile')}});
proc.stdout.on('data',x=>record('worker.jsonl',{out:x.toString()}));proc.stderr.on('data',x=>record('worker.jsonl',{err:x.toString()}));
const ended=once(proc,'exit');let serial=0;
function exchange(msg,predicate){
  return new Promise((ok,fail)=>{
    const handle=x=>{if(predicate(x)){clean();ok(x);}},exit=()=>{clean();fail(Error('worker exited before '+msg.kind));};
    const timeout=setTimeout(()=>{clean();fail(Error('worker did not answer '+msg.kind));},10000);
    const clean=()=>{clearTimeout(timeout);proc.off('message',handle);proc.off('exit',exit);};
    proc.on('message',handle);proc.on('exit',exit);proc.send(msg);
  });
}
async function sample(){const id=++serial;const value=await exchange({kind:'sample',id},x=>x.kind==='sample'&&x.id===id);record('samples.jsonl',value);return value;}
async function business(id,event,reason,ts){
  assert(Date.now()<leaseEnd,'upstream grant expired during producer activity');
  const r=await post(id,event,ts);record('http.jsonl',{at:Date.now(),id,eventId:event.eventId,status:r.status,reason});
  await r.arrayBuffer();return r.status;
}
let closed=false;
try{
  await exchange({kind:'start',endpoint:'http://127.0.0.1:'+rpc.address().port+'/mcp',port,bearer,secret,retention},x=>x.kind==='ready');
  const start=Date.now();const srcHashes=Object.fromEntries(['index.js','retention.js','state.js','webhook.js','schedule.js','lifecycle.js','transport.js'].filter(f=>existsSync(join(plugin,'src',f))).map(f=>[f,createHash('sha256').update(readFileSync(join(plugin,'src',f))).digest('hex')]));
  save('run.json',{start,duration,mode,keepPayloads:retention?25:null,periodMs:3000,leaseMs:25000,node:process.version,platform:process.platform,srcHashes});
  let zero=await sample(),lastSample=0,round=0,proof;
  while(Date.now()-start<duration){
    for(let i=0;i<5;i++){
      const n=++nextId,event={name,eventId:'build-'+n,timestamp:new Date().toISOString(),data:{id:'build-'+n,group:'rollup',note:'x'.repeat(400)}};
      record('upstream.jsonl',{at:Date.now(),id:event.eventId,round});const issued=Math.floor(Date.now()/1000);
      assert.equal(await business('msg_'+n,event,'initial',issued),200);
      if(!first){first={event,issued};zero=await sample();assert(zero.originalReceiptExpires-Date.now()>605000,'unexpected production replay TTL');}
      if(n%79===0)assert.equal(await business('msg_'+n,event,'immediate-repeat',issued),200);
    }
    const now=Date.now();
    if(now-lastSample>=9500){const s=await sample();lastSample=now;
      if(now-start>620000 && !duplicateChecked){
        assert.equal(s.originalReceiptExpires,null,'first transport receipt still present');
        assert.equal(s.oldPayloadCleared,retention);assert.equal(s.oldState,'delivered');assert.equal(s.oldTask,'completed');
        assert.equal(await business('msg_1',first.event,'old-signature',first.issued),401);
        assert.equal(await business('msg_1',first.event,'fresh-signature-expired-receipt'),200);
        assert.equal(await business('different_delivery_for_build_1',first.event,'new-delivery-same-event'),200);
        const after=await sample();assert(after.originalReceiptExpires>s.at+605000);
        duplicateChecked=true;proof={before:s,after,originalExpiry:zero.originalReceiptExpires};save('replay-proof.json',proof);
      }
    }
    round++;
    await sleep(Math.max(0,Math.min(start+round*3000,start+duration)-Date.now()));
  }
  assert(duplicateChecked);assert(grants>=30);
  let last;
  for(let n=0;n<100;n++){last=await sample();if(last.queue.delivered===nextId && last.compacted===(retention?Math.max(0,nextId-25):0))break;await sleep(100);}
  assert.equal(last.queue.delivered,nextId);assert.equal(last.compacted,retention?nextId-25:0);
  proc.send({kind:'stop'});await ended;closed=true;assert.equal(unsub,1);
  const generated=ledger('upstream.jsonl'),effects=ledger('host.jsonl'),actual=effects.flatMap(e=>e.ids),expected=generated.map(e=>e.id);
  assert.deepEqual(actual.toSorted(),expected.toSorted(),'host member loss or duplicates');assert.equal(new Set(effects.map(x=>x.messageId)).size,effects.length);
  const db=new DatabaseSync(join(root,'queue.sqlite'),{readOnly:true});
  try{
    const check=db.prepare('SELECT e.key,t.message_id,t.task FROM events e JOIN scheduled s USING(seq) JOIN events h ON h.seq=s.leader JOIN tasks t ON t.message_id=h.message_id').all();
    const byKey=new Map(check.map(row=>[row.key,row]));assert.equal(byKey.size,nextId);
    for(const e of effects)for(const id of e.ids){const row=byKey.get(createHash('sha256').update(id).digest('hex'));assert.equal(row.message_id,e.messageId);assert.equal(row.task,'completed');}
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  }finally{db.close();}
  const samples=ledger('samples.jsonl'),beg=samples[0],leases=ledger('leases.jsonl').filter(l=>l.type==='grant');
  assert(leases.slice(1).every(l=>l.remainingPreviousMs>0));
  const received=new Map(generated.map(e=>[e.id,e.at]));
  const delays=effects.flatMap(e=>e.ids.map(id=>e.at-received.get(id))).sort((a,b)=>a-b);
  const result={mode,wallMs:Date.now()-start,unique:expected.length,http:ledger('http.jsonl').length,wakes:effects.length,duplicateWakes:0,
    missing:0,compacted:last.compacted,leaseGrants:grants,successfulRenewals:grants-1,unsubscribe:unsub,
    replayAfterMs:proof.before.at-start,productionReceiptTtlMs:zero.originalReceiptExpires-zero.at,
    cpuSeconds:(last.cpu.user+last.cpu.system-beg.cpu.user-beg.cpu.system)/1e6,initialRss:beg.rss,peakSampledRss:Math.max(...samples.map(s=>s.rss)),lastRss:last.rss,
    initialDb:beg.dbBytes,finalDb:last.dbBytes,maxSampledPending:Math.max(...samples.map(s=>s.queue.pending+s.queue.dispatching)),
    sourceToHostMs:Object.fromEntries([50,95,99].map(p=>['p'+p,delays[Math.ceil(delays.length*p/100)-1]]))};
  save('result.json',result);console.log(JSON.stringify(result));
}finally{
  if(!closed && proc.exitCode===null && !proc.signalCode){proc.kill('SIGKILL');await ended;}
  rpc.closeAllConnections();await new Promise(ok=>rpc.close(ok));key.fill(0);
}
