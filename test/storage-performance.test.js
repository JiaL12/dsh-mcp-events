import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openStore} from '../src/state.js';

const database=()=>join(mkdtempSync(join(tmpdir(),'dsh-storage-')),'state.sqlite');

test('refused changes to an authorized route cannot change the in-memory queue policy',()=>{
  const store=openStore(database());
  try {
    const route={id:'build',sessionId:'s'};
    store.register(route);
    assert.throws(()=>store.register({...route,schedule:{merge:true,by:'repo',debounceMs:60000,priority:0,expiresMs:0}}),/changed/);
    store.accept(route.id,null,'2',[{key:'a',data:{repo:'A'}},{key:'b',data:{repo:'A'}}]);
    assert.equal(store.next(route.id).key,'a');
    assert(store.history(route.id).every(row=>row.batch_id===null));
  }finally{store.close();}
});

test('recent history and backlog head use ordered indexes; idle observation starts with active claims',t=>{
  const file=database(),prepared=[];
  const original=DatabaseSync.prototype.prepare;
  const capture=t.mock.method(DatabaseSync.prototype,'prepare',function(sql) {
    prepared.push(sql);
    return original.call(this,sql);
  });
  const store=openStore(file);
  try {
    store.register({id:'one',sessionId:'s'});
    store.accept('one',null,'a',[{key:'first',data:{}}]);
    assert.equal(store.next('one').key,'first');
    store.history('one');store.held('one');
  }finally{store.close();capture.mock.restore();}
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    function plan(pattern) {
      const sql=prepared.find(query=>pattern.test(query));
      assert(sql,'the measured read path must be exercised');
      return db.prepare('EXPLAIN QUERY PLAN '+sql).all(...Array((sql.match(/\?/g)??[]).length).fill('one')).map(r=>r.detail);
    }
    for(const pattern of [/AS mapped_data/i,/AS priority FROM events/i]){
      const steps=plan(pattern);
      assert(!steps.some(step=>step.includes('TEMP B-TREE')),steps.join('\n'));
    }
    assert.match(plan(/SELECT t\.\*,e\.state/)[0],/tasks_held/);
  }finally{db.close();}
});


test('v4 index migration preserves pending batches and isolates the same business key across routes',t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const file=database(),route=id=>({id,schedule:{merge:true,by:'service',debounceMs:500,priority:0,expiresMs:0}});
  let store=openStore(file);
  for(const id of ['build','deploy']){
    store.register(route(id));
    store.accept(id,null,'1',[{key:'first',data:{service:'api'}}]);
  }
  store.close();
  // Reproduce the index state from the previous v4 release on the same rows.
  const old=new DatabaseSync(file);
  old.exec('DROP INDEX scheduled_open_window; CREATE INDEX scheduled_key ON scheduled(correlation,seq) WHERE seq=leader');
  assert.equal(old.prepare('PRAGMA user_version').get().user_version,4);
  old.close();

  store=openStore(file);
  const batches=[];
  try{
    for(const id of ['build','deploy']){
      store.register(route(id));
      store.accept(id,'1','2',[{key:'second-'+id,data:{service:'api'}}]);
    }
    now+=500;
    for(const id of ['build','deploy']){
      const row=store.next(id);
      assert.deepEqual(store.members(row.seq).map(x=>x.reference),['first','second-'+id]);
      batches.push(row.message_id);
    }
    assert.notEqual(...batches);
  }finally{store.close();}
  function schema(){
    const db=new DatabaseSync(file,{readOnly:true});
    try{
      const indexes=db.prepare('PRAGMA index_list(scheduled)').all().map(row=>row.name);
      assert(indexes.includes('scheduled_open_window') && !indexes.includes('scheduled_key'));
      return db.prepare('PRAGMA schema_version').get().schema_version;
    }finally{db.close();}
  }
  const before=schema();openStore(file).close();
  assert.equal(schema(),before,'reopening a migrated DB should not recreate indexes');
});
