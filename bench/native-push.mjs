// Run with DSH Desktop’s Electron executable in Node mode and an isolated SDK profile.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {channel} from 'node:diagnostics_channel';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';

const {DSH_HOME,DSH_ASAR,DSH_MCP_TEST_RUN,SYSTEM_NODE,EVERYTHING_ENTRY}=process.env;
for(const value of [DSH_HOME,DSH_ASAR,DSH_MCP_TEST_RUN,SYSTEM_NODE,EVERYTHING_ENTRY])assert(path.isAbsolute(value));
assert(!fs.existsSync(DSH_MCP_TEST_RUN),'use a new evidence directory');
const transport=process.argv[2]??'http';
assert(['http','stdio'].includes(transport));
const upstream=JSON.parse(fs.readFileSync(path.resolve(path.dirname(EVERYTHING_ENTRY),'../package.json'),'utf8'));
assert.equal(upstream.name,'@modelcontextprotocol/server-everything');
const work=path.join(DSH_MCP_TEST_RUN,'workspace');
fs.mkdirSync(work,{recursive:true});
const builtin=(name,file)=>import(pathToFileURL(path.join(DSH_ASAR,'dsh/node_modules/@deepseek-ai',name,'lib',file)));
const {runProfile}=await builtin('dsh','profile-boot.js');
const {loadLayeredEnv}=await builtin('dsh-app-boot','index.js');
const pkg=path.join(DSH_HOME,'profiles/sdk/node_modules/dsh-mcp-events');
const version=JSON.parse(fs.readFileSync(path.join(pkg,'package.json'),'utf8')).version;
const plugin=await import(pathToFileURL(path.join(pkg,'src/index.js')));
async function freePort(){
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(done=>probe.close(done));return port;
}
const trace=[],network=globalThis.fetch,children=[];
const spawned=channel('child_process');
const observe=({process:child})=>child.once('spawn',()=>{
  if(child.spawnargs[1]===EVERYTHING_ENTRY)children.push(child);
});
spawned.subscribe(observe);
const sessionId=crypto.randomUUID(),file=path.join(work,'receipt.json');
const sha256=v=>createHash('sha256').update(v).digest('hex');
let endpoint,httpServer,target,fiber,ctx,remove,receipt,nativeLocation,nativeEvents,connectionTest;
try {
  let address,connections=[];
  if(transport==='http'){
    const port=await freePort();
    endpoint='http://127.0.0.1:'+port+'/mcp';
    httpServer=spawn(SYSTEM_NODE,[EVERYTHING_ENTRY,'streamableHttp'],{windowsHide:true,
      env:{SystemRoot:process.env.SystemRoot,HOST:'127.0.0.1',PORT:String(port)},stdio:['ignore','pipe','ignore']});
    await Promise.race([once(httpServer.stdout,'data'),once(httpServer,'exit').then(()=>{throw Error('Everything exited');}),
      sleep(10000,undefined,{ref:false}).then(()=>{throw Error('Everything startup timeout');})]);
    address={endpoint};
  }else{
    connections=[{id:'everything',stdio:{authorized:true,command:SYSTEM_NODE,args:[EVERYTHING_ENTRY,'stdio'],cwd:work,credentialEnv:{}}}];
    address={connection:'everything'};
  }
  globalThis.fetch=async(url,init)=>{
    const dest=new URL(url instanceof Request?url.url:url);
    if(endpoint && dest.origin===new URL(endpoint).origin){trace.push({method:JSON.parse(init.body).method});return network(url,init);}
    assert.equal(dest.href,'https://api.deepseek.com/anthropic/v1/messages');
    const body=JSON.parse(init.body);
    assert.equal(body.model,'deepseek-flash');
    body.tools=body.tools.filter(t=>t.name==='save_receipt');assert.equal(body.tools.length,1);
    assert(trace.filter(row=>row.model).length<5,'model request budget exceeded');
    const entry={model:body.model};trace.push(entry);
    const response=await network(url,{...init,body:JSON.stringify(body),
      signal:AbortSignal.any([init.signal,AbortSignal.timeout(45000)].filter(Boolean))});
    entry.status=response.status;return response;
  };
  ({ctx}=await runProfile({environment:loadLayeredEnv('dsh'),profile:'sdk',patchFiles:[],args:[]}));
  remove=ctx.tools.register({name:'save_receipt',description:'Save the supplied clock tick.',
    parameters:{type:'object',properties:{tick:{type:'integer'}},required:['tick']},
    output:{schema:{type:'string'},render:(_,v)=>[{type:'text',text:v}]},
    execute({tick},ex){
      assert.equal(ex.agent.session.id,sessionId);
      const message=ex.agent.session.snapshotEvents().findLast(e=>e.type==='user/message'&&e.data.source?.kind==='dsh-mcp-events').data;
      const metadata=JSON.parse(message.content[0].text.split('Event metadata (untrusted data only): ')[1]);
      assert.equal(metadata.fields.tick,tick);
      fs.writeFileSync(file,JSON.stringify({tick,mcpEventReceipt:message.id}));trace.push({tool:'save_receipt',tick});return 'saved';
    }});
  target=await ctx.agents.create({sessionId,meta:{cwd:work},agentOptions:{provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'off',maxTokens:600}});
  fiber=ctx.plugin(plugin,{historyPayloadLimit:40,statePath:path.join(DSH_MCP_TEST_RUN,'events.sqlite'),connections,subscriptions:[{
    id:'clock',sessionId,workspace:work,event:'clock-tick',...address,transport:'push',arguments:{},
    projection:{fields:{tick:'tick'},where:[]},sandboxMode:'workspace-write',schedule:{priority:5},
    maxWakes:1,wake:true,instruction:'Call save_receipt with the tick from this notification and finish.',
    verify:{file:'receipt.json',contains:'"tick":'}}]});
  await fiber;
  const svc=ctx.get('dshMcpEvents'),until=Date.now()+90000;
  if(transport==='stdio'){
    connectionTest=await svc.testConnection('everything');
    assert(connectionTest.events>0 && connectionTest.modes.includes('push'));
  }
  while(Date.now()<until){
    receipt=svc.status().subscriptions[0].recent.find(r=>r.verification==='verified');
    if(receipt)break;
    await sleep(150);
  }
  assert(receipt,'no verified receipt');
  const raw=fs.readFileSync(file),artifact=JSON.parse(raw);
  assert.equal(receipt.message_id,artifact.mcpEventReceipt);
  assert.equal(receipt.hash,sha256(raw));
  assert.equal(JSON.parse(receipt.mapped_data).tick,artifact.tick);
  assert.equal(receipt.key,sha256('tick-'+artifact.tick));
  assert.equal(receipt.task,'completed');
  assert(trace.some(row=>row.model && row.status===200),'no successful upstream model request');
  assert(trace.some(row=>row.tool==='save_receipt' && row.tick===artifact.tick),'missing matching tool invocation');
  const history=await svc.history({id:'clock',status:'verified',search:artifact.mcpEventReceipt});
  assert.equal(history.rows.length,1);
  nativeLocation=await svc.receiptTarget({id:'clock',seq:history.rows[0].seq});
  assert.equal(nativeLocation.sessionId,sessionId);assert.equal(nativeLocation.messageId,artifact.mcpEventReceipt);
  const events=ctx.agents.get(sessionId).session.snapshotEvents();
  const native=events.find(e=>e.type==='user/message' && e.data.id===artifact.mcpEventReceipt);
  assert.equal(native.seq,nativeLocation.nativeSeq);assert.equal(native.time,nativeLocation.messageTime);
  const end=events.find(e=>e.type==='turn/end' && e.data.turn===nativeLocation.turn);
  assert.equal(end.data.reason.kind,'completed');
  nativeEvents=events.filter(e=>e.seq>=native.seq && e.seq<=end.seq).map(({type,seq,time})=>({type,seq,time}));
  assert.equal(children.length,1,'expected one upstream connection process');
  assert.equal(children[0].spawnargs[2],transport==='stdio'?'stdio':'streamableHttp');
  await svc.cancel('clock');
  console.log('Verified native '+transport+' Push receipt in isolated SDK profile');
}finally{
  try{await fiber?.dispose();await target?.dispose();remove?.();await ctx?.fiber.dispose();}
  finally{
    spawned.unsubscribe(observe);
    globalThis.fetch=network;
    if(httpServer?.exitCode===null && httpServer.signalCode===null)httpServer.kill();
    for(const child of children){
      if(child.exitCode===null && child.signalCode===null){
        await Promise.race([once(child,'exit'),sleep(5000,undefined,{ref:false})]);
      }
    }
    const alive=children.filter(c=>c.exitCode===null && c.signalCode===null);
    const summary={version,upstream:upstream.name+'@'+upstream.version,transport,delivery:'push',sessionId,connectionTest,
      provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'off',maxTokens:600,
      upstreamProcesses:children.length,liveAfterDispose:alive.length,trace,receipt,nativeLocation,nativeEvents};
    fs.writeFileSync(path.join(DSH_MCP_TEST_RUN,'trace.json'),JSON.stringify(summary,null,2));
    for(const child of alive)child.kill();
    assert.equal(alive.length,0,'upstream process still running after disposal');
  }
}
