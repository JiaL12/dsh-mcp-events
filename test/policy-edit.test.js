import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {start} from '../src/index.js';
import {openStore} from '../src/state.js';

test('policy edits require a paused drained route, retain receipts and cannot rebind a stream',t=>{
  const folder=mkdtempSync(join(tmpdir(),'mcp-policy-')),db=openStore(join(folder,'db'));t.after(()=>db.close());
  const workspace=join(folder,'w'),second=join(folder,'w2');mkdirSync(workspace);mkdirSync(second);
  const original={id:'build',event:'run',workspace,sessionId:'s',wake:true,instruction:'first',args:{repo:'one'}};
  const revised={...original,instruction:'second'};
  db.register(original);
  assert.throws(()=>db.register(revised),/pause/);
  db.accept(original.id,null,'checkpoint',[{key:'original',data:{status:'success'}}]);
  db.setEnabled(original.id,false);
  assert.throws(()=>db.register(revised),/queued/);
  db.setEnabled(original.id,true);
  db.begin(original.id,'original',null,1);
  db.finish(original.id,'original','delivered');
  db.setEnabled(original.id,false);
  assert.throws(()=>db.register(revised),/queued/,'a delivered but still held task owns its authorization');
  db.settle(original.id,db.held(original.id)[0],'delivered','completed',{verification:'not-configured',reason:null},true);
  assert.throws(()=>db.registerAll([revised,{...original,args:{repo:'two'}}]),/new id/);
  assert.equal(JSON.parse(db.subscription(original.id).config).instruction,'first','failed multi-route activation rolls back');
  for (const change of [{args:{}},{event:'another'},{endpoint:'https://example.invalid'},{bearerRef:'DIFFERENT'}])
    assert.throws(()=>db.check({...revised,...change}),/new id/);
  db.check(revised);db.register(revised);
  const row=db.subscription(original.id);
  assert.equal(row.enabled,0);assert.equal(row.cursor,'checkpoint');assert.equal(JSON.parse(row.config).instruction,'second');
  db.setEnabled(original.id,true);
  assert.deepEqual(db.accept(original.id,'checkpoint','next',[{key:'original',data:{}}]),{added:0,duplicates:1});
  assert.equal(db.history(original.id)[0].attempts,1);
});

test('an in-flight or unexhausted finite budget cannot be raised against pending work',t=>{
  const folder=mkdtempSync(join(tmpdir(),'mcp-budget-')),db=openStore(join(folder,'db'));
  t.after(()=>db.close());
  const route={id:'finite',maxWakes:1},increase={...route,maxWakes:2};
  db.register(route);db.accept(route.id,null,'cursor',[{key:'first'},{key:'second'},{key:'third'}]);
  db.setEnabled(route.id,false);
  assert.throws(()=>db.register(increase),/queued/);
  db.setEnabled(route.id,true);db.begin(route.id,'first',null,1);
  db.setEnabled(route.id,false);assert.throws(()=>db.register(increase),/queued/);
  db.settle(route.id,db.held(route.id)[0],'delivered','unknown',{verification:'not-run',reason:'observation-timeout'},false);
  assert.throws(()=>db.register(increase),/queued/,'unknown running tasks retain their capacity');
  db.release(db.held(route.id)[0].message_id);
  assert.throws(()=>db.register({...route,maxWakes:101}),/queued/);
  db.register(increase);db.setEnabled(route.id,true);
  assert(db.begin(route.id,'second',null,increase.maxWakes));
  assert.equal(db.begin(route.id,'third',null,increase.maxWakes),false,'the original reservation still counts');
});

test('settings reload preserves pause and validates referenced connection edits at the operator API',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'mcp-reload-')),workspace=join(dir,'work');mkdirSync(workspace);
  const conn={id:'local',endpoint:'http://127.0.0.1:9000/mcp'};
  const route={id:'one',event:'example',connection:conn.id,sessionId:'demo',workspace,sandboxMode:'read-only',wake:false};
  const cfg={statePath:join(dir,'db'),connections:[conn],subscriptions:[route]};
  const ctx={get:()=>undefined},options={fetch:async()=>new Response('',{status:503})};
  let ctl=start(ctx,cfg,options);t.after(()=>ctl.dispose());
  assert.throws(()=>ctl.validateConnection({...conn,bearerRef:'OTHER'}),/in use/);
  assert(ctl.validateConnection({...conn,id:'new'}));
  const edit={...route,wake:true,instruction:'Read selected facts'};
  assert.throws(()=>ctl.validateRoute(edit),/pause/);
  await ctl.cancel(route.id);
  assert(ctl.validateRoute(edit));await ctl.dispose();
  ctl=start(ctx,{...cfg,subscriptions:[edit]},options);
  assert.equal(ctl.overview()[0].status,'cancelled');
  assert(ctl.validateRoute({...edit,sessionId:'another'}));
  assert(ctl.validateRoute({...edit,id:'copy',sessionId:'another'}));
});

test('retargeting preserves queued deliveries and pins each historical handoff to its original destination across restarts',t=>{
  const folder=mkdtempSync(join(tmpdir(),'mcp-retarget-')),file=join(folder,'db');
  let db=openStore(file);t.after(()=>db.close());
  const first={id:'build',sessionId:'one',workspace:folder,sandboxMode:'read-only'};
  const second={...first,sessionId:'two',sandboxMode:'workspace-write'};
  db.register(first);
  db.accept('build',null,'checkpoint',[{key:'old'},{key:'waiting'}]);
  db.begin('build','old');
  db.setEnabled('build',false);
  assert.throws(()=>db.register(second),/target-in-flight/);
  db.settle('build',db.held('build')[0],'delivered','completed',{verification:'not-configured',reason:null},true);
  assert.throws(()=>db.register({...second,wake:true}),/queued/);
  db.register(second);
  assert.equal(db.subscription('build').cursor,'checkpoint');
  assert.equal(db.next('build').key,'waiting');
  db.setEnabled('build',true);db.begin('build','waiting');
  db.setEnabled('build',false);
  db.settle('build',db.held('build')[0],'delivered','completed',{verification:'not-configured',reason:null},true);
  db.register({...first,sessionId:'three'});
  db.close();db=openStore(file);
  assert.deepEqual(db.history('build').map(r=>db.receiptTarget('build',r.seq).sessionId),['one','two']);
});
