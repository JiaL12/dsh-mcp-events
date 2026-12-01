import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtempSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

test('four backlogged Sessions each get a first turn before a busy pair can reclaim both slots',async()=>{
  const dir=join(mkdtempSync(join(tmpdir(),'dsh-first-rotation-')),'run');
  const root=fileURLToPath(new URL('..',import.meta.url));
  // Two real-time turns per host exceed the cooldown and expose slot reclamation.
  await promisify(execFile)(process.execPath,[join(root,'bench','concurrency.mjs'),root,dir,'forward','2'],
    {timeout:20000,windowsHide:true});
  const starts=readFileSync(join(dir,'host.ndjson'),'utf8').trim().split('\n')
    .map(line=>JSON.parse(line)).filter(event=>event.phase==='start');
  assert.deepEqual(new Set(starts.slice(0,4).map(turn=>turn.session)),new Set(['s1','s2','s3','s4']));
  assert.equal(Math.max(...starts.map(event=>event.active.length)),2);
});


test('idle subscribers share one pool scan per observation tick at the 24-route limit',async()=>{
  const dir=join(mkdtempSync(join(tmpdir(),'dsh-idle-pool-')),'run');
  const root=fileURLToPath(new URL('..',import.meta.url));
  await promisify(execFile)(process.execPath,[join(root,'bench','concurrency-idle.mjs'),root,dir,'24'],
    {timeout:20000,windowsHide:true});
  const {nextCalls,allCalls}=JSON.parse(readFileSync(join(dir,'summary.json'),'utf8'));
  // The fixture has no claims. Each route does one held() read per observation
  // tick; allow one extra startup sweep and generous phase skew.
  assert(nextCalls>0 && allCalls>0);
  assert(nextCalls<=2*allCalls+24,`queue selections ${nextCalls}, observations ${allCalls}`);
});
