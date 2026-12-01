import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {openStore} from '../src/state.js';

test('cursor, work, and deduplication survive a restart', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'mcp-events-')), 'data.sqlite');
  let state = openStore(file);
  state.register({id:'issues', event:'github.issues'});
  state.accept('issues', null, 'c1', [{key:'a', data:{number:7}}]);
  state.close();
  state = openStore(file);
  try {
    assert.equal(state.subscription('issues').cursor, 'c1');
    assert.equal(state.next('issues').state, 'pending');
    assert.deepEqual(JSON.parse(state.next('issues').data), {number:7});
    state.accept('issues', 'c1', 'c2', [{key:'a', data:{number:7}}]);
    assert.deepEqual(state.summary('issues'), {pending:1, dispatching:0, delivered:0, rejected:0});
  } finally {state.close();}
});

test('one writer and atomic rollback preserve the preceding cursor', () => {
  const file=join(mkdtempSync(join(tmpdir(),'mcp-events-')),'data.sqlite');
  const state=openStore(file);
  try {
    state.register({id:'rule'});
    assert.throws(()=>openStore(file),/locked|busy/i);
    assert.throws(()=>state.accept('rule',null,'uncommitted',Array.from({length:1001},(_,i)=>({key:String(i)}))),/QUEUE_CAPACITY/);
    assert.equal(state.subscription('rule').cursor,null);
    assert.equal(state.next('rule'),undefined);
  } finally {state.close();}
});

test('abrupt subprocess exit retains dispatching state and stable identity', () => {
  const file=join(mkdtempSync(join(tmpdir(),'mcp-events-')),'data.sqlite');
  const module=new URL('../src/state.js',import.meta.url).href;
  const script=`import {openStore} from ${JSON.stringify(module)};
    const state=openStore(process.argv[1]);
    state.register({id:'rule'});
    state.accept('rule',null,'checkpoint',[{key:'a',data:{number:21}}]);
    state.begin('rule','a');
    console.log(state.next('rule').message_id);
    process.exit(73);`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',script,file],{encoding:'utf8'});
  assert.equal(child.status,73,child.stderr);
  const state=openStore(file);
  try {
    assert.equal(state.subscription('rule').cursor,'checkpoint');
    assert.equal(state.next('rule').state,'dispatching');
    assert.equal(state.next('rule').message_id,child.stdout.trim());
    assert.equal(state.next('rule').attempts,1);
  } finally {state.close();}
});

test('a cursor gap remains visible after restart and a changed target requires new authorization', () => {
  const file=join(mkdtempSync(join(tmpdir(),'mcp-events-')),'data.sqlite');
  let state=openStore(file);
  state.register({id:'rule',sessionId:'approved'});
  state.accept('rule',null,'fresh',[],true);
  state.close();
  state=openStore(file);
  try {
    assert.equal(state.subscription('rule').cursor_gaps,1);
    assert.equal(state.subscription('rule').cursor,'fresh');
    assert.throws(()=>state.register({id:'rule',sessionId:'different'}),/new id/);
    assert.equal(JSON.parse(state.subscription('rule').config).sessionId,'approved');
  } finally {state.close();}
});
