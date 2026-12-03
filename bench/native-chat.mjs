// Run in an isolated DSH SDK profile with the installed package and a configured DeepSeek key.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {setTimeout as sleep} from 'node:timers/promises';
const {DSH_HOME,DSH_ASAR,SYSTEM_NODE,DSH_MCP_TEST_RUN}=process.env;
for(const dir of [DSH_HOME,DSH_ASAR,SYSTEM_NODE,DSH_MCP_TEST_RUN])assert(path.isAbsolute(dir));
const work=path.join(DSH_MCP_TEST_RUN,'workspace'),sessionId='chat-'+crypto.randomUUID();
assert(!fs.existsSync(DSH_MCP_TEST_RUN));fs.mkdirSync(work,{recursive:true});
const installed=path.join(DSH_HOME,'profiles/sdk/node_modules/dsh-mcp-events');
const builtin=(pkg,file)=>import(pathToFileURL(path.join(DSH_ASAR,'dsh/node_modules/@deepseek-ai',pkg,'lib',file)));
const {runProfile}=await builtin('dsh','profile-boot.js');
const {loadLayeredEnv}=await builtin('dsh-app-boot','index.js');
const server=spawn(SYSTEM_NODE,[path.join(installed,'demo/experiment-server.mjs'),path.join(work,'result.json')],{env:{SystemRoot:process.env.SystemRoot},windowsHide:true,stdio:['ignore','pipe','ignore']});
let ctx,target;
const originalFetch=globalThis.fetch,trace={model:'deepseek-flash',reasoning:'off',requests:[],turns:[]};
try{
  const [port]=await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('LOCAL_SERVER_EXIT');})]);
  const endpoint='http://127.0.0.1:'+Number(port.toString().trim())+'/mcp';
  globalThis.fetch=async(url,init)=>{
    const u=new URL(url instanceof Request?url.url:url);
    if(u.href===endpoint)return originalFetch(url,init);
    assert.equal(u.href,'https://api.deepseek.com/anthropic/v1/messages');
    const request=JSON.parse(init.body);
    assert.equal(request.model,trace.model);
    assert(trace.requests.length<12,'model request budget');
    const available=request.tools?.map(t=>t.name).filter(n=>n.startsWith('events_'));
    const entry={available};trace.requests.push(entry);
    const response=await originalFetch(url,{...init,signal:AbortSignal.any([init.signal,AbortSignal.timeout(45000)].filter(Boolean))});
    entry.status=response.status;return response;
  };
  const baseline={id:'existing',connection:'lab',event:'research.experiment.completed',arguments:{project:'old-project'},
    wake:true,maxWakes:1,workspace:work,sandboxMode:'workspace-write',sessionId,
    instruction:'For this acceptance check, attempt events_draft once for project linear-fit. Report the outcome and stop.'};
  const patch=path.join(DSH_HOME,'profiles/sdk/cordis.patch.yml');
  const fixture=fs.readFileSync(path.join(installed,'bench/native-sdk.patch.yml'),'utf8');
  assert.equal(fs.readFileSync(patch,'utf8'),fixture,'only the isolated acceptance profile may be configured');
  const yaml=createRequire(path.join(DSH_ASAR,'dsh/package.json'))('yaml');
  const composition=yaml.parse(fixture);
  const entry=composition.find(r=>r.id==='mcp-events');
  entry.disabled=false;
  entry.config={connections:[{id:'lab',endpoint}],subscriptions:[baseline],statePath:path.join(DSH_MCP_TEST_RUN,'queue.sqlite')};
  fs.writeFileSync(patch,yaml.stringify(composition));
  ({ctx}=await runProfile({environment:loadLayeredEnv('dsh'),profile:'sdk',patchFiles:[],args:[]}));
  const service=ctx.get('dshMcpEvents');
  const settings=ctx.get('settings');
  assert(service&&settings?.describe().some(d=>d.ns==='mcp-events'),'expected registered native settings');
  target=await ctx.agents.create({sessionId,meta:{cwd:work},agentOptions:{provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'off',maxTokens:1100}});
  const agent=ctx.agents.get(sessionId);
  async function turn(content,kind,trigger){
    const before=agent.session.snapshotEvents().at(-1)?.seq??-1;
    if(trigger)trigger();
    else agent.followup({id:crypto.randomUUID(),role:'user',content:[{type:'text',text:content}],source:{kind}});
    const deadline=Date.now()+120000;
    while(Date.now()<deadline){
      const events=agent.session.snapshotEvents().filter(e=>e.seq>before);
      const end=events.find(e=>e.type==='turn/end');
      if(end){
        const calls=events.filter(e=>e.type==='tool/call').map(e=>e.data.name??e.data.toolName??e.data.tool);
        const replies=events.filter(e=>e.type==='tool/result').map(e=>JSON.stringify(e.data).includes('INTERACTIVE_ROOT_CONVERSATION_REQUIRED')?'interactive-only':'returned');
        assert(events.some(e=>e.type==='user/message'&&e.data.source?.kind===kind));
        const summary={kind,reason:end.data.reason.kind,calls,replies};trace.turns.push(summary);
        assert.equal(summary.reason,'completed');return summary;
      }
      await sleep(150);
    }
    throw Error('TURN_TIMEOUT');
  }
  const first=await turn('请实际查询当前有哪些 MCP Events 连接、已有订阅状态，再发现实验服务支持哪些事件。','user');
  assert(first.calls.includes('events_overview')&&first.calls.includes('events_catalog'),'expected real inventory and discovery calls');
  await turn('给 linear-fit 项目准备实验完成的订阅草案，只记录，保留 run 和 metrics.samples。请实际准备好让我在插件设置里核对。','user');
  const drafts=service.chat.list();assert.equal(drafts.length,1);
  const draft=service.chat.read(drafts[0].id);
  assert.equal(draft.wake,false);assert.equal(draft.arguments.project,'linear-fit');
  assert.deepEqual(Object.values(draft.projection.fields).sort(),['metrics.samples','run']);
  assert(service.overview().some(r=>r.id==='existing'&&r.polls>0));
  const external=await turn(null,'dsh-mcp-events',()=>fs.writeFileSync(path.join(work,'result.json'),JSON.stringify({
    timestamp:new Date().toISOString(),data:{project:'old-project',run:'boundary-check',metrics:{samples:20,rmse:0.1}}
  })));
  assert(external.calls.includes('events_draft')&&external.replies.includes('interactive-only'));
  assert.deepEqual(service.chat.list(),drafts);
  assert.deepEqual(service.overview().map(s=>s.id),['existing']);
  trace.externalPoll=(await service.history({id:'existing',limit:1})).rows.map(r=>({delivery:r.state,attempts:r.attempts}));
  assert.equal(trace.externalPoll[0].attempts,1);
  trace.review={route:draft.id,event:draft.event,fields:Object.keys(draft.projection.fields),mode:'record-only',activeSubscriptions:1};
  assert(!fs.readFileSync(patch,'utf8').includes(draft.id));
  // Operator-side acceptance driver, separate from every Agent tool.
  const form=settings.describe().find(d=>d.ns==='mcp-events');
  await settings.mutate(form.ns,[{op:'set',path:['subscriptions'],value:[...form.value.subscriptions,draft]}],form.revision);
  assert(fs.readFileSync(patch,'utf8').includes(draft.id));
  const until=Date.now()+20000;
  while(!ctx.get('dshMcpEvents')?.overview().some(r=>r.id===draft.id&&r.status==='polling'&&r.polls>0)){
    if(Date.now()>until)throw Error('SAVED_SUBSCRIPTION_NOT_POLLING');
    await sleep(150);
  }
  fs.writeFileSync(path.join(work,'result.json'),JSON.stringify({timestamp:new Date().toISOString(),data:{project:'linear-fit',run:'reviewed-run',metrics:{samples:24,rmse:0.05}}}));
  let receipt;
  while(!receipt){
    receipt=(await ctx.get('dshMcpEvents').history({id:draft.id,limit:1})).rows[0];
    if(Date.now()>until)throw Error('MISSING_RECORD_AFTER_SAVE');
    if(!receipt)await sleep(150);
  }
  assert.equal(receipt.reason,'observe-only');assert.equal(receipt.attempts,0);
  assert.equal(JSON.parse(receipt.mapped_data).run,'reviewed-run');
  trace.operatorSave={method:'settings.mutate',subscriptionsAfter:ctx.get('dshMcpEvents').overview().length,reason:receipt.reason,attempts:receipt.attempts,retained:JSON.parse(receipt.mapped_data)};
}finally{
  globalThis.fetch=originalFetch;
  fs.writeFileSync(path.join(DSH_MCP_TEST_RUN,'chat-trace.json'),JSON.stringify(trace,null,2));
  try{await target?.dispose();await ctx?.fiber.dispose();}
  finally{server.kill();}
}
