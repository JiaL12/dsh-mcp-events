import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {descriptors} from '../src/wire.js';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const scenarios=JSON.parse(read('../demo/scenarios.json'));
const editor=runInNewContext(read('../client/editor.js')+'\n;({routeDraft,presetRoute})',{structuredClone,scenarioPresets:scenarios});

test('chat task review checks host permission and current workspace regardless of how the target ID was entered',()=>{
  const review=runInNewContext(read('../client/editor.js')+'\n;taskReviewProblem');
  const target={id:'one',workspace:'F:/Lab',hostMode:'read-only'},targets={sessions:[target]};
  const route={sessionId:'one',workspace:'f:/lab/',sandboxMode:'read-only'};
  assert.equal(review(route,'existing',targets),undefined);
  for(const kind of ['existing','manual','dedicated']){
    assert.equal(review({...route,sandboxMode:'workspace-write'},kind,targets),'sandbox-mode-mismatch');
    assert.equal(review({...route,workspace:'F:/Other'},kind,targets),'session-directory-mismatch');
  }
  assert.equal(review(route,'existing',{sessions:[]}),'missingSessionHint');
});

test('a stalled draft lookup leaves subscription polling live and cannot update a closed settings page',async()=>{
  const timers=new Set(),updates=[],unexpected=[];
  const poll=runInNewContext(read('../client/manager.js')+'\n;pollSettings',{
    setTimeout:fn=>{timers.add(fn);return fn;},clearTimeout:fn=>timers.delete(fn),
  });
  let resolveDraft,polls=0;
  const stopDrafts=poll(()=>new Promise(resolve=>{resolveDraft=resolve;}),v=>updates.push(v),e=>unexpected.push(e));
  const stopRows=poll(()=>++polls,v=>updates.push(v),e=>unexpected.push(e));
  await new Promise(resolve=>setImmediate(resolve));
  const [refresh]=timers;
  timers.delete(refresh);
  await refresh();
  assert.deepEqual(updates,[1,2]);
  stopDrafts();stopRows();resolveDraft('stale');
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(updates,[1,2]);assert.deepEqual(unexpected,[]);assert.equal(timers.size,0);
});

test('receipt headings summarize only stored fields, retain zero and fall back after retention',()=>{
  const summary=runInNewContext(read('../client/history.js')+'\n;receiptSummary');
  const row={key:'0123456789abcdef'};
  assert.equal(summary({count:0,active:false},row),'count = 0 · active = false');
  assert.equal(summary(null,row),'0123456789ab');
  assert.equal(summary({label:'a\nb'},row),'label = a b');
});

test('offline examples must match the advertised payload, including for custom servers',()=>{
  const code=read('../src/projection.js').replaceAll('export function ','function ');
  const sample=runInNewContext(code+'\n'+read('../client/editor.js')+'\n;sampleFor');
  const payloadSchema={type:'object',properties:{special:{type:'string'}},required:['special'],additionalProperties:false};
  assert.equal(sample({name:'monitor.alert',payloadSchema},{}),undefined);
  payloadSchema.examples=[{special:'sample'}];
  assert.equal(sample({name:'custom',payloadSchema},{}).special,'sample');
});

test('editing a subscription preserves the complete local authorization and nested policy independently',()=>{
  const original={id:'alerts',endpoint:'http://127.0.0.1:8641/mcp',sessionId:'ops',workspace:'/opt/test',
    maxWakes:1,minimumWakeIntervalMs:60000,wake:true,createSession:true,issue:{repository:'example/issues',labels:['bug']},
    projection:{fields:{host:'host'},where:[{path:'reading',op:'gte',value:90},{path:'host',op:'eq',value:'test'}]}};
  const edit=editor.routeDraft(original,'');
  assert.deepEqual(edit,original);
  edit.projection.where[0].value=95;
  assert.equal(original.projection.where[0].value,90);
  const copy=editor.routeDraft(original,'',true);
  assert.equal(copy.id,'');assert.equal(copy.wake,false);assert.equal(copy.createSession,false);
  assert.deepEqual(copy.issue,original.issue);assert.equal(copy.maxWakes,1);
});

test('editable scenario presets give independent drafts with observe-only defaults',()=>{
  for(const event of ['github.issues','resend.email.received',...scenarios.map(r=>r.event)]){
    const draft=editor.presetRoute(event);
    assert.equal(draft.event,event);assert.ok(draft.instruction);assert.ok(!draft.wake);assert.ok(!draft.connection);
    draft.arguments.changed=true;
    assert.equal(editor.presetRoute(event).arguments.changed,undefined);
  }
});

test('packaged native client mounts using the host RPC descriptors and registers both languages',async()=>{
  let bundle,mounted,locales;
  runInNewContext(read('../client/index.js'),{window:{__ModuleLoader__:{load:b=>{bundle=b;}}},structuredClone});
  const plugin=bundle.factory(name=>{assert.equal(name,'react');return {};});
  await plugin.apply({effect(fn,label){if(label==='MCP Events locales')fn();},
    get(name){if(name==='remote')return {$mount:v=>{mounted=v;}};},
    locale:{register(_ns,v){locales=v;}},slots:{inject(){}}});
  assert.deepEqual(Array.from(mounted.descriptors,d=>d.id),descriptors.map(d=>d.id));
  for(const event of ['github.issues',...scenarios.map(r=>r.event)]){
    assert.ok(locales.en['upstream-'+event]);assert.ok(locales.zh['upstream-'+event]);
  }
});

test('receipt navigation uses the host inventory and keeps unavailable Sessions closed',()=>{
  const {openReceiptSession}=runInNewContext(read('../client/operator.js')+'\n;({openReceiptSession})');
  const opened=[],sessions={ids:['seen'],phase:'ready'},workspaces={archivedSessionIds:[],phase:'ready'};
  const services={sessions:{list:{getSnapshot:()=>sessions}},workspaces:{list:{getSnapshot:()=>workspaces}},
    uiWorkspace:{openSession:id=>opened.push(id)}};
  const ctx={get:key=>services[key]};
  assert.equal(openReceiptSession(ctx,'seen'),true);
  assert.equal(openReceiptSession(ctx,'missing'),false);
  workspaces.archivedSessionIds=['seen'];assert.equal(openReceiptSession(ctx,'seen'),false);
  workspaces.archivedSessionIds=[];sessions.phase='pending';assert.equal(openReceiptSession(ctx,'seen'),false);
  assert.deepEqual(opened,['seen']);
});
