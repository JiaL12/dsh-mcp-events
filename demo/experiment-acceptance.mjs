import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';import {pathToFileURL} from 'node:url';import {setTimeout as sleep} from 'node:timers/promises';
const root=path.dirname(import.meta.dirname),out=process.env.DSH_MCP_TEST_RUN,work=path.join(out,'workspace'),file=path.join(out,'measurement.json');
fs.mkdirSync(work,{recursive:true});if(fs.existsSync(file))throw Error('Use a fresh evidence directory');
const builtin=(p,f)=>import(pathToFileURL(path.join(process.env.DSH_ASAR,'dsh/node_modules/@deepseek-ai',p,'lib',f)).href);
const {runProfile}=await builtin('dsh','profile-boot.js'),{loadLayeredEnv}=await builtin('dsh-app-boot','index.js');
const plugin=await import(pathToFileURL(path.join(process.env.DSH_HOME,'profiles/sdk/node_modules/dsh-mcp-events/src/index.js')).href);
const child=spawn(process.env.SYSTEM_NODE,[path.join(root,'demo/experiment-server.mjs'),file],{windowsHide:true,env:{SystemRoot:process.env.SystemRoot},stdio:['ignore','pipe','inherit']});
const port=await new Promise((ok,fail)=>{child.stdout.once('data',s=>ok(Number(s.toString().trim())));child.once('error',fail);});
const endpoint='http://127.0.0.1:'+port+'/mcp', trace=[],http=globalThis.fetch;let ctx,target,fiber,drop;
const wait=async f=>{let until=Date.now()+90000;while(!f()){if(Date.now()>until)throw Error('timeout');await sleep(150);}};
globalThis.fetch=async(u,i)=>{const url=new URL(u instanceof Request?u.url:u);
 if(url.origin===new URL(endpoint).origin){const res=await http(u,i);const q=JSON.parse(i.body),m=await res.clone().json();if(q.method!=='events/poll'||m.result?.events?.length)trace.push({method:q.method,events:m.result?.events});return res;}
 if(url.href!=='https://api.deepseek.com/anthropic/v1/messages')throw Error('unexpected origin');
 const body=JSON.parse(i.body);body.tools=body.tools.filter(t=>t.name==='save_receipt');assert.equal(body.tools.length,1);assert.equal(body.model,'deepseek-flash');
 if(trace.filter(x=>x.model).length>=5)throw Error('model budget');const res=await http(u,{...i,body:JSON.stringify(body)});trace.push({model:body.model,status:res.status});return res;};
try{
 ({ctx}=await runProfile({environment:loadLayeredEnv('dsh'),profile:'sdk',patchFiles:[],args:[]}));
 const sessionId='experiment-'+crypto.randomUUID();
 drop=ctx.tools.register({name:'save_receipt',description:'Save an experiment receipt with its run identifier and held-out sample count.',parameters:{type:'object',properties:{run:{type:'string'},samples:{type:'integer'}},required:['run','samples']},output:{schema:{type:'string'},render:(_,v)=>[{type:'text',text:v}]},execute({run,samples},ex){assert.equal(ex.agent.session.id,sessionId);const actual=JSON.parse(fs.readFileSync(file)).data;assert.equal(run,actual.run);assert.equal(samples,actual.metrics.samples);const msg=ex.agent.session.snapshotEvents().findLast(e=>e.type==='user/message'&&e.data.source?.kind==='dsh-mcp-events');assert(msg);fs.writeFileSync(path.join(work,'receipt.json'),JSON.stringify({run,samples,mcpEventReceipt:msg.data.id}));trace.push({tool:'save_receipt',run,samples});return 'saved';}});
 target=await ctx.agents.create({sessionId,meta:{cwd:work},agentOptions:{provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'off',maxTokens:600}});
 const config={statePath:path.join(out,'state.sqlite'),subscriptions:[{id:'experiment',sessionId,workspace:work,event:'research.experiment.completed',endpoint,arguments:{project:'linear-fit'},projection:{fields:{experiment:'run',count:'metrics.samples'},where:[{path:'metrics.samples',op:'gte',value:20}]},sandboxMode:'workspace-write',maxWakes:1,wake:true,instruction:'Call save_receipt once using the experiment identifier and count in the event metadata, then finish.',verify:{file:'receipt.json',contains:'"samples":20'}}]};
 fiber=ctx.plugin(plugin,config);await fiber;const svc=ctx.get('dshMcpEvents');await wait(()=>svc.status().subscriptions[0].cursor);
 execFileSync(process.env.SYSTEM_NODE,[path.join(root,'demo/run-regression.mjs'),file],{env:{SystemRoot:process.env.SystemRoot}});
 await wait(()=>svc.status().subscriptions[0].recent[0]?.verification==='verified');trace.push({receipt:svc.status().subscriptions[0].recent[0]});
 await svc.cancel('experiment');console.log('PASS');
}finally{fs.writeFileSync(path.join(out,'trace.json'),JSON.stringify(trace,null,2));await fiber?.dispose();await target?.dispose();drop?.();await ctx?.fiber.dispose();child.kill();globalThis.fetch=http;}

