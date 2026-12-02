import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openStore} from '../src/state.js';

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'mcp-disposition-'));
  const file=join(dir,'queue.sqlite');
  let store=openStore(file);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  return {
    get db() {return store;},
    reopen(edit) {
      store.close();
      if (edit) {
        const db=new DatabaseSync(file);
        try {edit(db);} finally {db.close();}
      }
      store=openStore(file);
    },
  };
}

test('disposing a paused backlog preserves attempts, held unknowns, membership, cursor and replay protection on restart',t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const f=fixture(t),route={id:'build',sessionId:'native-session',schedule:{merge:true,by:'run',debounceMs:1,priority:0,expiresMs:0}};
  f.db.register(route);f.db.register({id:'other',sessionId:'other-session'});
  const batch=['done-1','done-2','pending-1','pending-2','pending-3'].map((key,i)=>({key,data:{run:Math.floor(i/2)}}));
  f.db.accept('build',null,'checkpoint',batch);
  f.db.accept('other',null,'other-checkpoint',[{key:'pending-1'}]);
  now+=2;
  assert(f.db.begin('build','done-1',null,1));
  f.db.settle('build',f.db.held('build')[0],'rejected','unknown',{verification:'not-run',reason:'observation-timeout'},false);
  assert.throws(()=>f.db.pendingDisposition('build'),/Pause/);
  f.db.setEnabled('build',false);f.db.setEnabled('other',false);
  const before=f.db.history('build');
  const removal=f.db.reviewRemoval('build');
  assert.equal(removal.events,3);
  assert.equal(removal.blocked,true);
  assert.throws(()=>f.db.settleRemoval('build',removal.token),/removalHeld/);
  assert.equal(f.db.summary('build').pending,3);
  const unknown=before.filter(row=>row.task==='unknown');
  assert.equal(unknown.length,2);
  for (const row of unknown) {
    assert.deepEqual({...f.db.receiptTarget('build',row.seq)},{sessionId:'native-session',workspace:null,messageId:unknown[0].message_id});
    assert.equal(f.db.receiptTarget('other',row.seq),undefined);
  }
  for (const row of before.filter(row=>!row.task)) assert.equal(f.db.receiptTarget('build',row.seq),undefined);
  const preview=f.db.pendingDisposition('build');
  assert.deepEqual([preview.events,preview.batches],[3,2]);
  assert.throws(()=>f.db.discardPending({id:'other',token:preview.token}),/preview/);
  assert.deepEqual(f.db.discardPending({id:'build',token:preview.token}),{events:3,batches:2});
  assert.throws(()=>f.db.discardPending({id:'build',token:preview.token}),/preview/);
  const rows=f.db.history('build');
  assert.deepEqual(rows.filter(row=>row.task==='unknown'),unknown);
  assert.equal(f.db.held('build').length,1);
  assert.equal(f.db.hasWork('build'),true);
  assert.equal(f.db.summary('other').pending,1);
  assert.equal(rows.filter(row=>row.reason==='operator-discarded' && row.attempts===0 && !row.task).length,3);
  assert.deepEqual(rows.map(row=>row.batch_id),before.map(row=>row.batch_id));
  f.reopen();f.db.register(route);
  assert.equal(f.db.subscription('build').cursor,'checkpoint');
  assert.equal(f.db.subscription('build').enabled,0);
  f.db.setEnabled('build',true);
  assert.deepEqual(f.db.accept('build','checkpoint','replay',batch),{added:0,duplicates:5});
  assert.equal(f.db.next('build'),undefined);
  f.db.accept('build','replay','fresh',[{key:'new',data:{}}]);
  assert.equal(f.db.begin('build','new',null,1),false);
});

test('stale previews and interrupted writes cannot dispose a replacement event set or partial group',t=>{
  const f=fixture(t),id='auth';f.db.register({id});
  f.db.accept(id,null,'one',[{key:'A'},{key:'B'}]);f.db.setEnabled(id,false);
  const original=f.db.pendingDisposition(id);
  f.db.setEnabled(id,true);
  assert.throws(()=>f.db.discardPending({id,token:original.token}),/Pause/);
  f.db.finish(id,'A','rejected','other');
  f.db.accept(id,'one','two',[{key:'C'}]);f.db.setEnabled(id,false);
  const replacement=f.db.pendingDisposition(id);
  assert.equal(original.events,replacement.events);
  assert.notEqual(original.token,replacement.token);
  assert.throws(()=>f.db.discardPending({id,token:original.token}),/preview/);
  f.reopen(db=>db.exec(`CREATE TRIGGER injected BEFORE UPDATE ON events
    WHEN new.reason='operator-discarded' AND new.key='C' BEGIN SELECT raise(ABORT,'test-interruption'); END`));
  assert.throws(()=>f.db.discardPending({id,token:replacement.token}),/test-interruption/);
  assert.equal(f.db.summary(id).pending,2);
  f.reopen(db=>db.exec('DROP TRIGGER injected'));
  assert.deepEqual(f.db.discardPending({id,token:replacement.token}),{events:2,batches:2});
});

test('a full queue can safely accept upstream replay after the operator dismisses its known backlog',t=>{
  const f=fixture(t), id='disk-queue';f.db.register({id});
  const full=Array.from({length:1000},(_,i)=>({key:'event-'+i}));
  f.db.accept(id,null,'full',full);
  assert.throws(()=>f.db.accept(id,'full','next',[{key:'refused'}]),/QUEUE_CAPACITY/);
  assert.equal(f.db.subscription(id).cursor,'full');
  f.db.setEnabled(id,false);
  const {token,events}=f.db.pendingDisposition(id);
  assert.equal(events,1000);
  assert.deepEqual(f.db.discardPending({id,token}),{events:1000,batches:1000});
  assert.equal(f.db.hasWork(id),false);
  f.db.setEnabled(id,true);
  assert.deepEqual(f.db.accept(id,'full','next',[{key:'event-1'},{key:'refused'}]),{added:1,duplicates:1});
  assert.equal(f.db.next(id).key,'refused');
});

test('SQLite full keeps its storage error and the previous durable cursor; the same page can recover',t=>{
  // Capture the real store connection to bound only its private database file.
  let conn;
  const exec=DatabaseSync.prototype.exec;
  const tap=t.mock.method(DatabaseSync.prototype,'exec',function(sql){conn=this;return exec.call(this,sql);});
  const f=fixture(t);
  tap.mock.restore();
  const id='limited';f.db.register({id});
  f.db.accept(id,null,'previous',[{key:'old'}]);
  const pages=conn.prepare('PRAGMA page_count').get().page_count;
  conn.exec('PRAGMA max_page_count='+pages);
  const page=Array.from({length:16},(_,i)=>({key:'new-'+i,data:{label:'x'.repeat(8000)}}));
  assert.throws(()=>f.db.accept(id,'previous','next',page),err=>err.code==='ERR_SQLITE_ERROR' && err.errcode===13);
  assert.equal(f.db.subscription(id).cursor,'previous');
  assert.equal(f.db.summary(id).pending,1);
  conn.exec('PRAGMA max_page_count='+(pages+128));
  assert.deepEqual(f.db.accept(id,'previous','next',page),{added:page.length,duplicates:0});
  f.reopen();assert.equal(f.db.subscription(id).cursor,'next');
  assert.equal(f.db.summary(id).pending,1+page.length);
});
