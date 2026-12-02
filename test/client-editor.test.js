import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {descriptors} from '../src/wire.js';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const scenarios=JSON.parse(read('../demo/scenarios.json'));
const editor=runInNewContext(read('../client/editor.js')+'\n;({routeDraft,presetRoute})',{structuredClone,scenarioPresets:scenarios});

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
