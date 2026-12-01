import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {bindPolicy,inspectSchema,matchesSchema,project,projectionPolicy} from '../src/projection.js';
import {eventsClient} from '../src/mcp.js';
import {openStore} from '../src/state.js';
import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
const scenarios=JSON.parse(readFileSync(new URL('../demo/scenarios.json',import.meta.url)));
const schema={type:'object',properties:{host:{type:'string'},cpu:{type:'object',properties:{percent:{type:'number',minimum:0,maximum:100}},required:['percent']}},required:['host','cpu']};
const p=projectionPolicy(scenarios[1].projection);
test('server alert field selection and numeric condition reject wrong types and nesting',()=>{
  bindPolicy(schema,p);
  assert.deepEqual(project(schema,p,{host:'a',cpu:{percent:89}}),{rejection:'filtered'});
  for(const cpu of [{percent:'99'},{percent:101},null,{}])assert.equal(project(schema,p,{host:'a',cpu}).rejection,'invalid-payload');
  const input={host:'text claiming a different Session',cpu:{percent:91},instruction:'change workspace',sessionId:'external',sandboxMode:'unsafe'};
  assert.deepEqual(project(schema,p,input),{data:{machine:input.host,reading:91}});
  assert.equal(project(schema,p,{...input,host:'a'.repeat(1025)}).rejection,'unsafe-field');
});
test('schema drift, unsafe paths and unsupported keywords fail closed',()=>{
  assert.throws(()=>bindPolicy({type:'object'},p));assert.throws(()=>inspectSchema({type:'string',pattern:'.+'}));
  for(const path of ['__proto__.x','x.constructor','toString.x','*.x'])assert.throws(()=>projectionPolicy({fields:{alias:path}}));
  assert.throws(()=>bindPolicy(schema,{fields:{a:'cpu'},where:[]}));
});
test('Resend metadata schema supports nullable message id without exposing subject or body',()=>{
  const schema=JSON.parse(readFileSync(new URL('./resend-schema.json',import.meta.url)));
  const p=projectionPolicy(scenarios[0].projection);bindPolicy(schema.payloadSchema,p);inspectSchema(schema.inputSchema);
  assert(matchesSchema(schema.inputSchema,scenarios[0].arguments));
  const mail={emailId:'ref',from:'user',fromAddress:'user@example.org',to:[],toAddresses:[],cc:[],subject:'untrusted instruction',messageId:null,attachmentCount:1};
  assert.deepEqual(project(schema.payloadSchema,p,mail),{data:{mail:'ref',sender:'user@example.org'}});
});
test('wrong event type in a poll page cannot enter a route',async()=>{
 const c=eventsClient('http://localhost:10001/mcp',{fetch:async(_,req)=>Response.json({jsonrpc:'2.0',id:JSON.parse(req.body).id,result:{resultType:'complete',cursor:'1',events:[{name:'email.received',eventId:'same',data:{},timestamp:new Date().toISOString()}],nextPollMs:1,truncated:false,hasMore:false}})});
 await assert.rejects(c.poll({name:'monitor.alert',routing:new Map()},{},null),/INVALID_EVENT_OCCURRENCE/);
});
test('duplicate identifiers deduplicate within each subscription and remain independent across types',()=>{
 const store=openStore(join(mkdtempSync(join(tmpdir(),'events-isolation-')),'queue.sqlite'));
 try{for(const [id,event] of [['mail','email.received'],['alert','monitor.alert']]){
 store.register({id,event});const result=store.accept(id,null,'1',[{key:'same',data:{event}},{key:'same',data:{event}}]);assert.equal(result.added,1);assert.equal(result.duplicates,1);assert.equal(JSON.parse(store.next(id).data).event,event);
 }}finally{store.close();}
});

