import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {start} from '../src/index.js';
import {supportReport} from '../src/debug.js';
import {findReceiptTurn} from '../src/receipt-target.js';

test('an armed draft can be checked and simulated offline without touching the host or creating a queue', async t=>{
  const root=mkdtempSync(join(tmpdir(),'event-debug-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const workspace=join(root,'work'), statePath=join(root,'private','queue.sqlite');
  mkdirSync(workspace);
  const host=new Proxy({}, {get(){throw Error('unexpected host access');}});
  const runner=start(host,{statePath,subscriptions:[],connections:[
    {id:'source',endpoint:'https://example.invalid/mcp',bearerRef:'EXAMPLE_KEY'},
  ]},{fetch:()=>assert.fail('unexpected network request')});
  t.after(()=>runner.dispose());
  const route={id:'debug',connection:'source',sessionId:'one',workspace,event:'custom.alert',wake:true,
    createSession:true,sandboxMode:'read-only',instruction:'Inspect the selected reading',
    arguments:{group:'lab'},projection:{fields:{reading:'value'},where:[{path:'value',op:'gte',value:3}]}};
  const descriptor={name:route.event,delivery:['poll'],inputSchema:{type:'object',required:['group'],properties:{group:{type:'string'}}},
    payloadSchema:{type:'object',properties:{value:{type:'integer'}}}};
  const run=(more={})=>runner.dryRun({route,descriptor,format:'data',...more});
  assert.equal(run().decision,'checked');
  assert.equal(run({sample:{value:1}}).reason,'filtered');
  assert.deepEqual(run({sample:{value:4,irrelevant:'sensitive text'}}),{transport:'poll',sessionId:'one',sandboxMode:'read-only',decision:'eligible',projected:{reading:4}});
  assert.equal(run({sample:{value:4},route:{...route,wake:false}}).decision,'record-only');
  assert.throws(()=>run({format:'envelope',sample:{name:'wrong'}}),/OCCURRENCE/);
  assert.throws(()=>run({route:{...route,arguments:{}}}),/arguments/);
  assert.throws(()=>run({route:{...route,transport:'push'}}),/TRANSPORT/);
  assert.throws(()=>run({route:{...route,workspace:root}}),/outside/);
  assert.equal(existsSync(join(root,'private')),false);
  assert.equal(runner.overview().length,0);
});

test('shareable diagnostics select only fixed enums and counters, omitting operator and upstream strings',()=>{
  const privateValue='PRIVATE_SUPPORT_CANARY';
  const report=supportReport([{id:privateValue,endpoint:privateValue,sessionId:privateValue,waiting:privateValue,
    status:privateValue,transport:privateValue,checkpoint:true,gaps:2,possibleGaps:1,lastError:privateValue,
    queue:{pending:4,delivered:5,dispatching:0,rejected:1,details:privateValue},recent:[privateValue],audit:[privateValue]}]);
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE_SUPPORT_CANARY/);
  assert.deepEqual(report.routes[0],{phase:'other',mode:null,waiting:'other',error:'other',checkpoint:true,gaps:2,
    possibleGaps:1,queue:{pending:4,dispatching:0,delivered:5,rejected:1}});
});

test('receipt navigation observes only the authorized native Session and disposes the read without resolving an Agent',async t=>{
  const workspace=realpathSync.native(tmpdir()),binding={sessionId:'target',messageId:'message'};
  const route={sessionId:'target',workspace};
  const event=(type,data)=>({type,data});
  const marker=event('user/message',{id:'message',source:{kind:'dsh-mcp-events'}});
  const events=[event('turn/start',{turn:1}),marker,event('turn/start',{turn:4}),event('user/message',{id:'message',source:{kind:'other'}}),
    event('turn/end',{turn:4}),event('turn/start',{turn:7}),{...marker,time:1720000000000,seq:53}];
  let releases=0,origin;
  const ctx={get(name){if(name==='sessionQuery')return {async observeSession(id,options){
    assert.equal(id,'target');assert.equal(options.projectionMode,'none');
    return {events,header:{id,cwd:workspace,origin},inheritedEventCount:2,[Symbol.dispose](){releases++;}};
  }};},get agents(){assert.fail('navigation activated an Agent');}};
  const read=()=>findReceiptTurn(ctx,binding,route,realpathSync.native,new AbortController().signal);
  assert.deepEqual(await read(),{...binding,turn:7,messageTime:1720000000000,nativeSeq:53});
  events.pop();
  assert.deepEqual(await read(),binding);
  origin='subagent';assert.equal(await read(),null);
  assert.equal(releases,3);
});

test('real connection probes distinguish network refusal without echoing raw causes or addresses',async t=>{
  const runtime=start({},{subscriptions:[],connections:[{id:'a',endpoint:'https://example.invalid/mcp'}]},{
    fetch:async()=>{throw new TypeError('private endpoint',{cause:{code:'ECONNREFUSED'}});}
  });
  t.after(()=>runtime.dispose());
  assert.deepEqual(runtime.diagnostics().connections,[{state:'untested'}]);
  await assert.rejects(runtime.testConnection('a'),{message:'CONNECTION_REFUSED'});
  const report=runtime.diagnostics();
  assert.equal(report.connections[0].state,'failed');
  assert.equal(report.connections[0].error,'CONNECTION_REFUSED');
  assert.doesNotMatch(JSON.stringify(report),/example.invalid|private endpoint/);
});
