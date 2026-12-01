import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {repack} from '../scripts/repack-state.mjs';
import {start} from '../src/index.js';
import {openStore} from '../src/state.js';
import {maintainHistory} from '../src/retention.js';

test('retention protects active batches and uncertain work, and preserves replay and wake limits after restart',t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const path=join(mkdtempSync(join(tmpdir(),'retention-')),'queue.sqlite');
  const id='r', route={id,schedule:{by:'code',merge:true,debounceMs:1,priority:0,expiresMs:0}};
  let db=openStore(path);
  const accept=(key,extra)=>db.accept(id,null,null,[{key,data:{value:key},...extra}]);
  const current=()=>Object.fromEntries(db.history(id).map(r=>[r.key,r]));
  try {
    db.register(route);
    db.accept(id,null,null,['a','b'].map(key=>({key,data:{code:'same',value:key}})));
    now+=10;
    const head=db.history(id)[0];
    assert.equal(db.history(id)[1].batch_id,head.batch_id);
    accept('pending');
    accept('filtered',{rejection:'condition'});
    accept('newest',{rejection:'condition'});
    const clean=db.retention(1);
    assert.equal(clean(id).pruned,1);
    assert.equal(current().filtered.mapped_data,'null');
    assert.notEqual(current().pending.mapped_data,'null');
    assert.equal(db.next(id).key,'a');
    assert(db.begin(id,'a',null,1));
    const item=db.held(id)[0];
    db.finish(id,'a','delivered');
    accept('last',{rejection:'condition'});
    clean(id);clean(id);
    assert.notEqual(current().a.mapped_data,'null');
    assert.notEqual(current().b.mapped_data,'null');
    db.settle(id,item,'delivered','completed',{verification:'not-configured',reason:'completed'},false);
    clean(id);clean(id);assert.notEqual(current().b.mapped_data,'null');
    db.release(item.message_id);
    clean(id);clean(id);
    assert.equal(current().a.mapped_data,'null');assert.equal(current().b.mapped_data,'null');
    db.close();db=openStore(path);db.register(route);
    assert.equal(accept('b').duplicates,1);assert.equal(db.begin(id,'pending',null,1),false);
    assert(db.begin(id,'pending',null,2));
    const uncertain=db.held(id)[0];
    db.settle(id,uncertain,'rejected','unknown',{verification:'not-run',reason:'observation-timeout'},true);
    const again=db.retention(1);again(id);
    assert.notEqual(current().pending.mapped_data,'null');
    assert.equal(db.summary(id).delivered,2);
  } finally {db.close();}
});

test('maintenance rotates through paused and active routes and stops on disposal',t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const visited=[],notices=[];
  const stop=maintainHistory(previous=>['paused','retired'].find(id=>id>previous),id=>{
    visited.push(id);if(id==='paused')throw Error('injected');
    return {examined:2,pruned:1};
  },(id,kind)=>notices.push([id,kind]));
  t.mock.timers.tick(1000);t.mock.timers.tick(1000);stop();t.mock.timers.tick(5000);
  assert.deepEqual(visited,['paused','retired']);
  assert.deepEqual(notices,[['paused','history-maintenance-error'],['retired','history-compacted']]);
});

test('offline repack preserves pending work, refuses a live queue and never overwrites a copy',()=>{
  const dir=mkdtempSync(join(tmpdir(),'offline-repack-')),src=join(dir,'source.sqlite'),copy=join(dir,'packed');
  const route={id:'offline'};
  let q=openStore(src);
  q.register(route);q.accept(route.id,null,'accepted',[{key:'existing',data:{x:1}}]);
  try {assert.throws(()=>repack(src,copy),/locked/i);} finally {q.close();}
  assert.equal(repack(src,copy).events,1);
  assert.throws(()=>repack(src,copy),/new destination/);
  assert.throws(()=>repack(src,src+'-journal'),/new destination/);
  q=openStore(join(copy,'state.sqlite'));
  try {q.register(route);assert.equal(q.next(route.id).key,'existing');
    assert.equal(q.accept(route.id,'accepted','again',[{key:'existing',data:{x:1}}]).duplicates,1);
  } finally {q.close();}
});

test('removed subscriptions still compact without recreating a Session or admitting queued work',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'removed-history-')),file=join(dir,'events.sqlite');
  const route={id:'retired'};
  let db=openStore(file);
  db.register(route);
  db.accept(route.id,null,'cursor',Array.from({length:4},(_,i)=>({
    key:'event-'+i,data:{i},...(i===2?{}:{rejection:'observe-only'})
  })));db.close();
  t.mock.timers.enable({apis:['setInterval']});
  const service=start({}, {subscriptions:[],statePath:file,historyPayloadLimit:1});
  t.mock.timers.tick(1000);
  assert.equal(service.status().subscriptions.length,0);
  await service.dispose();
  db=openStore(file);
  try {assert.deepEqual(db.history(route.id).map(r=>r.mapped_data),['null','null','{"i":2}','{"i":3}']);
    assert.equal(db.next(route.id).key,'event-2');
  } finally {db.close();}
});
