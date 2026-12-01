// Run with DSH Desktop's Electron executable in Node mode and an isolated sdk profile.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';

const {DSH_HOME,DSH_ASAR,DSH_MCP_TEST_RUN,SYSTEM_NODE,EVERYTHING_ENTRY}=process.env;
for(const value of [DSH_HOME,DSH_ASAR,DSH_MCP_TEST_RUN,SYSTEM_NODE,EVERYTHING_ENTRY])assert(path.isAbsolute(value));
assert(!fs.existsSync(DSH_MCP_TEST_RUN),'use a new evidence directory');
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
const port=await freePort(),endpoint='http://127.0.0.1:'+port+'/mcp';
const child=spawn(SYSTEM_NODE,[EVERYTHING_ENTRY,'streamableHttp'],{windowsHide:true,
  env:{SystemRoot:process.env.SystemRoot,HOST:'127.0.0.1',PORT:String(port)},stdio:['ignore','pipe','ignore']});
const exited=once(child,'exit'), trace=[],network=globalThis.fetch;
let target,fiber,ctx,remove,receipt;
try {
  await Promise.race([once(child.stdout,'data'),exited.then(()=>{throw Error('Everything exited');}),sleep(10000,undefined,{ref:false}).then(()=>{throw Error('Everything startup timeout');})]);
  globalThis.fetch=async(url,init)=>{
    const dest=new URL(url instanceof Request?url.url:url);
    if(dest.origin===new URL(endpoint).origin){trace.push({method:JSON.parse(init.body).method});return network(url,init);}
    assert.equal(dest.href,'https://api.deepseek.com/anthropic/v1/messages');
    const body=JSON.parse(init.body);
    assert.equal(body.model,'deepseek-flash');
    body.tools=body.tools.filter(t=>t.name==='save_receipt');assert.equal(body.tools.length,1);
    assert(trace.filter(row=>row.model).length<5,'model request budget exceeded');
    const response=await network(url,{...init,body:JSON.stringify(body),signal:AbortSignal.timeout(45000)});
    trace.push({model:body.model,status:response.status});return response;
  };
  ({ctx}=await runProfile({environment:loadLayeredEnv('dsh'),profile:'sdk',patchFiles:[],args:[]}));
  const sessionId=crypto.randomUUID(),file=path.join(work,'receipt.json');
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
  fiber=ctx.plugin(plugin,{historyPayloadLimit:40,statePath:path.join(DSH_MCP_TEST_RUN,'events.sqlite'),subscriptions:[{
    id:'clock',sessionId,workspace:work,event:'clock-tick',endpoint,transport:'push',arguments:{},
    projection:{fields:{tick:'tick'},where:[]},sandboxMode:'workspace-write',schedule:{priority:5},
    maxWakes:1,wake:true,instruction:'Call save_receipt with the tick from this notification and finish.',
    verify:{file:'receipt.json',contains:'"tick":'}}]});
  await fiber;
  const svc=ctx.get('dshMcpEvents'),until=Date.now()+90000;
  while(Date.now()<until){
    receipt=svc.status().subscriptions[0].recent.find(r=>r.verification==='verified');
    if(receipt)break;
    await sleep(150);
  }
  assert(receipt,'no verified receipt');
  const raw=fs.readFileSync(file);
  assert.equal(receipt.message_id,JSON.parse(raw).mcpEventReceipt);
  assert.equal(receipt.hash,createHash('sha256').update(raw).digest('hex'));
  await svc.cancel('clock');
  console.log('Verified native Push receipt in isolated sdk profile');
} finally {
  child.kill();
  try{await fiber?.dispose();await target?.dispose();remove?.();await ctx?.fiber.dispose();}
  finally{
    globalThis.fetch=network;
    fs.writeFileSync(path.join(DSH_MCP_TEST_RUN,'trace.json'),JSON.stringify({version,trace,receipt},null,2));
    await exited;
  }
}
