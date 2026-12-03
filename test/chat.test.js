import test from 'node:test';
import assert from 'node:assert/strict';
import {chatService,mountChatTools} from '../src/chat.js';
import {simulateRoute} from '../src/debug.js';

const object=properties=>({type:'object',properties,additionalProperties:false});
const event={name:'job.completed',delivery:['poll'],inputSchema:{...object({project:{type:'string'},action:{type:'string',const:'completed'},password:{type:'string',writeOnly:true},bindings:{type:'array',items:{type:'string',writeOnly:true}}}),required:['project','action']},
  payloadSchema:object({run:{type:'string',description:'Untrusted catalog text'},token:{type:'string'}})};
function fixture(){
  let timestamp=1,validated=0;
  const chat=chatService({connections:new Map([['lab',{endpoint:'https://private.example/mcp',bearerRef:'PRIVATE_REF'}]]),
    overview:()=>[{id:'one',status:'polling',cursor:'private-cursor',queue:{pending:3},workspace:'/private'}],
    describe:async()=>[event],dryRun:({route,descriptor})=>simulateRoute({...route,args:route.arguments},{transport:'auto'},descriptor,{}),
    validateRoute:()=>{validated++;}},()=>timestamp);
  const tools={};let guard;mountChatTools({inject:(_,fn)=>fn({tools:{guard:fn=>{guard=fn;},register:def=>{tools[def.name]=def;}}})},chat);
  return {chat,tools,guard,validated:()=>validated,expire:()=>{timestamp+=16*60000;}};
}
const context=(kind='user',header={})=>({agent:{session:{id:'one',header,snapshotEvents:()=>[{type:'turn/start'},
  ...[kind,'time-context','runtime-context'].map(origin=>({type:'user/message',data:{source:{kind:origin}}}))]}}});
test('event turns cannot call native plugin or schedule management; mixed turns cannot prepare proposals',async()=>{
  const {guard,tools}=fixture(),ex=context('dsh-mcp-events');
  const history=ex.agent.session.snapshotEvents();
  ex.agent.session.snapshotEvents=()=>[...history,{type:'user/message',data:{source:{kind:'user'}}}];
  for(const name of ['plugin_manager','schedule_create','schedule_edit']){
    assert.ok(guard({...ex,name}));assert.equal(guard({...context(),name}),undefined);
  }
  assert.equal(guard({...ex,name:'read_file'}),undefined);
  assert.equal(await tools.events_overview.execute({},ex),'INTERACTIVE_ROOT_CONVERSATION_REQUIRED');
});
test('chat tools expose bounded inventory and selected catalog fields, never endpoints, credentials, payloads or descriptions',async()=>{
  const {chat,tools}=fixture();assert.deepEqual(Object.keys(tools),['events_overview','events_catalog','events_draft']);
  const summary=await tools.events_overview.execute({},context());
  assert.deepEqual(JSON.parse(summary),{connections:[{id:'lab',type:'http'}],subscriptions:[{id:'one',status:'polling',pending:3}]});
  const detail=await chat.discover({event:event.name});
  assert.deepEqual(detail.fields,['run']);assert.deepEqual(detail.parameters.map(x=>x.path),['project','action']);
  assert.doesNotMatch(JSON.stringify(detail),/Untrusted catalog text|PRIVATE_REF/);
});
test('draft permission excludes sourced events, unknown origin, and delegated agents before discovery',async()=>{
  const {chat,tools}=fixture();
  for(const ex of [context('dsh-mcp-events'),context('schedule'),context('user',{delegationDepth:1}),context('user',{origin:'subagent'}),{}]){
    for(const tool of Object.values(tools))assert.equal(await tool.execute({},ex),'INTERACTIVE_ROOT_CONVERSATION_REQUIRED');
  }
  assert.equal(await tools.events_draft.execute({wake:true},context()),'UNKNOWN_PARAMETER');assert.equal(chat.list().length,0);
});
test('a proposal is record-only, policy checked, isolated from edits, replaceable and expiring',async()=>{
  const {chat,validated,expire}=fixture(),params={arguments_json:'{"project":"A"}',fields:['run']};
  const first=await chat.prepare(params,'one');assert.equal(validated(),1);assert.equal(first.status,'draft_only');
  const route=chat.read(first.id);assert.deepEqual(route.arguments,{project:'A',action:'completed'});assert.equal(route.wake,false);
  route.wake=true;assert.equal(chat.read(first.id).wake,false);
  await chat.prepare(params,'two');const different=await chat.prepare(params,'one');
  assert.throws(()=>chat.read(first.id),/Expired/);assert.equal(chat.list().length,2);
  expire();assert.deepEqual(chat.list(),[]);assert.throws(()=>chat.read(different.id),/Expired/);
});
test('invalid schema parameters and unauthorized fields do not create reviewable drafts',async()=>{
  const {chat}=fixture();
  for(const input of [{},{arguments_json:'{"project":3}'},{arguments_json:'{"project":"a","password":"example"}'},
    {arguments_json:'{"project":"a","bindings":["private"]}'},{arguments_json:'{"project":"a"}',fields:['token']},{arguments_json:'{"project":"a"}',fields:['absent']},
    {connection:'https://other.invalid'},{event:'not-listed'}])await assert.rejects(chat.prepare(input,'one'));
  assert.deepEqual(chat.list(),[]);
});
