import test from 'node:test';
import assert from 'node:assert/strict';
import {chatService,mountChatTools} from '../src/chat.js';
import {simulateRoute} from '../src/debug.js';
import {verificationRule} from '../src/tasks.js';
import {schedulePolicy} from '../src/schedule.js';

const object=properties=>({type:'object',properties,additionalProperties:false});
const event={name:'job.completed',delivery:['poll'],inputSchema:{...object({project:{type:'string'},action:{type:'string',const:'completed'},password:{type:'string',writeOnly:true},bindings:{type:'array',items:{type:'string',writeOnly:true}}}),required:['project','action']},
  payloadSchema:object({run:{type:'string',description:'Untrusted catalog text'},token:{type:'string'}})};
function fixture(overrides={},agents){
  let timestamp=1,validated=0;
  const chat=chatService({connections:new Map([['lab',{endpoint:'https://private.example/mcp',bearerRef:'PRIVATE_REF'}]]),
    overview:()=>[{id:'one',status:'polling',cursor:'private-cursor',queue:{pending:3},workspace:'/private'}],
    describe:async()=>[event],dryRun:({route,descriptor})=>simulateRoute({...route,args:route.arguments},{transport:route.transport},descriptor,{}),
    targets:async()=>({sessions:[{id:'one',title:'Lab',workspace:'/work/lab'}]}),
    validateRoute:()=>{validated++;},...overrides},()=>timestamp);
  const tools={};let guard;mountChatTools({inject:(_,fn)=>fn({get:key=>key==='agents'?agents:undefined,tools:{guard:fn=>{guard=fn;},register:def=>{tools[def.name]=def;}}})},chat);
  return {chat,tools,guard,validated:()=>validated,expire:()=>{timestamp+=16*60000;}};
}
const context=(kind='user',header={})=>({agent:{session:{id:'one',header,snapshotEvents:()=>[{type:'turn/start'},
  ...[kind,'time-context','runtime-context'].map(origin=>({type:'user/message',data:{source:{kind:origin}}}))]}}});
test('Desktop skill inventories accompany a user turn without granting one',async()=>{
  const {tools,chat,guard}=fixture();
  const user={kind:'user'},catalog={kind:'skill-catalog',form:'catalog',entries:[]};
  const turn=(...sources)=>({agent:{session:{id:'one',header:{},snapshotEvents:()=>[{type:'turn/start'},
    ...sources.map(source=>({type:'user/message',data:{source}}))]}}});
  const ex=turn(user,{kind:'runtime-context'},catalog,{kind:'time-context'},{...catalog,update:true});
  assert.equal(JSON.parse(await tools.events_catalog.execute({connection:'lab'},ex)).events[0].name,event.name);
  assert.equal(JSON.parse(await tools.events_draft.execute({connection:'lab',arguments_json:'{"project":"A"}'},ex)).status,'draft_only');
  assert.equal(guard({...ex,name:'schedule_create'}),undefined);
  for(const origins of [[catalog],[catalog,{kind:'dsh-mcp-events'}],[user,catalog,{kind:'dsh-mcp-events'}],
    [user,{kind:'skill-catalog'}],[user,{...catalog,entries:null}]]){
    const rejected=turn(...origins);
    assert.equal(await tools.events_draft.execute({},rejected),'INTERACTIVE_ROOT_CONVERSATION_REQUIRED');
    assert.ok(guard({...rejected,name:'schedule_create'}));
  }
  assert.equal(chat.list().length,1);
});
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

test('task, target, filters and scheduling are reviewable without granting authority',async()=>{
  const {chat,tools}=fixture();
  const input={arguments_json:'{"project":"A"}',fields:['run'],filters:[{path:'run',op:'eq',value:'A'}],
    task:{session:'Lab',instruction:'Summarize this run.'},options:{transport:'poll',maxWakes:2,schedule:{priority:4}}};
  const result=JSON.parse(await tools.events_draft.execute(input,context()));
  assert.equal(result.status,'draft_only');assert.equal(result.wake,false);
  const suggestion=chat.read(result.id);
  assert.equal(suggestion.sessionId,'one');assert.equal(suggestion.workspace,'/work/lab');
  assert.equal(suggestion.sandboxMode,'read-only');assert.deepEqual(suggestion.projection.where,input.filters);
  assert.deepEqual(suggestion.schedule,input.options.schedule);
  for(const extra of [{task:{...input.task,workspace:'/elsewhere'}},{task:{...input.task,createSession:true}},
    {options:{webhook:{url:'invalid'}}},{filters:[{path:'token',op:'eq',value:'private'}]},
    {filters:[{path:'run',op:'gte',value:20}]},{options:{transport:'push'}},
    {task:{...input.task,session:'missing'}}])await assert.rejects(chat.prepare({...input,...extra},'one'));
  assert.equal(chat.list()[0].id,result.id);
  const ambiguous=fixture({targets:async()=>({sessions:[{id:'a',title:'Lab'},{id:'b',title:'Lab'}]})});
  await assert.rejects(ambiguous.chat.prepare(input,'one'),/EXACT_ID/);
});

test('chat-only tasks accept empty optional controls and report invalid partial settings',async()=>{
  const {chat,tools}=fixture({
    targets:async()=>({sessions:[{id:'one',workspace:'/work/lab',hostMode:'workspace-write'}]}),
    validateRoute:route=>{
      verificationRule(route.verify);
      schedulePolicy(route.schedule,Object.keys(route.projection?.fields??{}));
    },
  });
  const task={instruction:'Reply with the run.',sandboxMode:'read-only',verify:{file:'',contains:''}};
  const schedule={by:'',merge:false,debounceMs:0,priority:0,expiresMs:0};
  const propose=(t,s)=>tools.events_draft.execute({arguments_json:'{"project":"A"}',fields:['run'],task:t,
    options:{transport:'poll',maxWakes:1,schedule:s}},context()).then(JSON.parse);
  const draft=await propose(task,schedule);
  assert.equal(draft.status,'draft_only');assert.equal(draft.targetSessionMode,'workspace-write');
  const route=chat.read(draft.id);
  assert.equal(route.sandboxMode,'read-only');assert.equal(route.maxWakes,1);
  assert.equal(route.verify,undefined);assert.equal(route.schedule.by,undefined);
  for(const verify of [{file:'',contains:'DONE'},{file:'report.txt',contains:''},{file:'../report.txt',contains:'DONE'}]){
    const feedback=await propose({...task,verify},schedule);
    assert.equal(feedback.field,'task.verify');assert.ok(feedback.correction);
  }
  for(const change of [{by:'unlisted'},{merge:true},{priority:10},{by:'run',merge:true,debounceMs:10,expiresMs:5}]){
    const feedback=await propose(task,{...schedule,...change});
    assert.equal(feedback.status,'invalid_draft');assert.ok(feedback.field.startsWith('options.schedule'));
  }
  assert.equal(chat.list()[0].id,draft.id);
  const valid=await propose({...task,verify:{file:'report.txt',contains:'DONE'}},{...schedule,by:'run',merge:true,debounceMs:10});
  assert.deepEqual(chat.read(valid.id).verify,{file:'report.txt',contains:'DONE'});
  assert.equal(chat.read(valid.id).schedule.by,'run');
});

test('a turn that becomes mixed, ends or is replaced during discovery cannot stage a task',async()=>{
  for(const next of [[{type:'user/message',data:{source:{kind:'dsh-mcp-events'}}}],[{type:'turn/end'}],
    [{type:'turn/start',seq:12},{type:'user/message',data:{source:{kind:'user'}}}]]){
    let finish;const ex=context(),events=ex.agent.session.snapshotEvents();
    ex.agent.session.snapshotEvents=()=>events;
    const {chat,tools}=fixture({describe:()=>new Promise(resolve=>{finish=resolve;})});
    const result=tools.events_draft.execute({arguments_json:'{"project":"A"}',task:{instruction:'Summarize'}},ex);
    events.push(...next);finish([event]);
    assert.equal(await result,'INTERACTIVE_ROOT_CONVERSATION_REQUIRED');assert.deepEqual(chat.list(),[]);
  }
});

test('delegation metadata and mixed sources also block the native management tools',()=>{
  const {guard}=fixture();
  const child=context();child.agent.options={subagentDepth:1};
  const mixed=context();mixed.agent.session.snapshotEvents=()=>[{type:'turn/start'},...['user','schedule'].map(kind=>({type:'user/message',data:{source:{kind}}}))];
  for(const ex of [child,mixed,context('user',{origin:'subagent'}),context('dsh-mcp-events')])
    for(const name of ['plugin_manager','schedule_create','schedule_edit'])assert.ok(guard({...ex,name}));
});

test('host policies handle inventory, unrelated single-source automation and independently delegated work',()=>{
  const parent=context().agent,child=context('user',{origin:'subagent',parentSession:'root'});
  const {guard}=fixture({},{get:id=>id==='root'?parent:undefined});
  for(const action of ['list_plugins','list_bundles','list_version_exemptions']){
    assert.equal(guard({...context('dsh-mcp-events'),name:'plugin_manager',arguments:{action}}),undefined);
  }
  for(const name of ['plugin_manager','schedule_create','schedule_edit']){
    for(const ex of [context('schedule'),context('third-party'),child,{}])assert.equal(guard({...ex,name,arguments:{action:'set_plugin'}}),undefined);
    assert.ok(guard({...context('dsh-mcp-events'),name,arguments:{action:'set_plugin'}}));
  }
  parent.session.snapshotEvents=context('dsh-mcp-events').agent.session.snapshotEvents;
  assert.ok(guard({...child,name:'plugin_manager',arguments:{action:'set_plugin'}}));
  assert.equal(guard({...child,name:'other_plugin_tool'}),undefined);
});
