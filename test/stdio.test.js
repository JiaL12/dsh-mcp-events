import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStdioTransport,validateEnvName,validateStdioLaunch} from '../src/stdio.js';

const script=fileURLToPath(new URL('./fixtures/stdio-events.mjs',import.meta.url));
function fixture(t,options={},args=[]) {
  const cwd=mkdtempSync(join(tmpdir(),'dsh-stdio-test-'));
  const wire=createStdioTransport({command:process.execPath,args:[script,...args],cwd},options);
  t.after(async()=>{await wire.close();rmSync(cwd,{recursive:true,force:true});});
  return {wire,cwd,log:()=>readFileSync(join(cwd,'child.log'),'utf8').trim().split('\n').map(JSON.parse)};
}
const call=(wire,params={},signal=AbortSignal.timeout(8000))=>wire.exchange('events/poll',params,signal);
test('stdio owns one process, routes interleaved streams by ID and cancels only the matching request',async t=>{
  let resolutions=0;
  const {wire,log}=fixture(t,{resolveEnv:()=>({STDIO_TEST_TOKEN:'v'+(++resolutions)})});
  const old=process.env.STDIO_PARENT_TEST_SENTINEL;
  process.env.STDIO_PARENT_TEST_SENTINEL='local-parent';
  t.after(()=>{if(old===undefined)delete process.env.STDIO_PARENT_TEST_SENTINEL;else process.env.STDIO_PARENT_TEST_SENTINEL=old;});
  const [a,b]=await Promise.all([call(wire),call(wire)]);
  assert.equal(a.result.pid,b.result.pid);assert.equal(a.result.key,'v1');assert.equal(a.result.sentinel,null);
  const ac1=new AbortController(),ac2=new AbortController(),msgs=[[],[]],first=[Promise.withResolvers(),Promise.withResolvers()];
  const stream=(sig,ix,name)=>wire.exchange('events/stream',{name},sig,(method,params)=>{
    assert.equal(method,'notifications/events/event');msgs[ix].push(params.name);first[ix].resolve();
  });
  const streams=[stream(ac1.signal,0,'first'),stream(ac2.signal,1,'second')];
  await Promise.all(first.map(f=>f.promise));
  ac1.abort();await assert.rejects(streams[0],{name:'AbortError'});
  const reply=await call(wire,{operation:'noise'});
  assert.deepEqual(reply.result,{noise:true});
  ac2.abort();await assert.rejects(streams[1],{name:'AbortError'});
  await call(wire);
  assert.deepEqual(msgs,[['first'],['second']]);
  assert.equal(log().filter(x=>x.event==='cancel').length,2);
  assert.equal(log().filter(x=>x.event==='start').length,1);
});

test('child exit rejects all outstanding requests and later discovery starts one fresh generation with rotated credentials',async t=>{
  let revision=0;
  const {wire}=fixture(t,{resolveEnv:()=>({STDIO_TEST_TOKEN:String(++revision)})});
  const {result}=await call(wire);
  const failures=await Promise.allSettled([call(wire,{operation:'hold'}),call(wire,{operation:'crash'})]);
  assert(failures.every(s=>s.status==='rejected'&&s.reason.code==='STDIO_DISCONNECTED'));
  const retry=await call(wire);
  assert.notEqual(retry.result.pid,result.pid);
  assert.equal(retry.result.key,'2');
  await wire.close();
  await assert.rejects(call(wire),{code:'STDIO_CLOSED'});
});
test('malformed or oversized stdout terminates the affected process with bounded diagnostics',async t=>{
  for (const [op,code] of [['giant','STDIO_FRAME_LIMIT'],['bad','STDIO_INVALID_FRAME']]) {
    const {wire}=fixture(t);
    await assert.rejects(call(wire,{operation:op}),{code});
    await wire.close();
  }
});
test('direct server exit revokes inherited stdout and allows a fresh generation while a descendant holds the pipe',async t=>{
  const {wire,log,cwd}=fixture(t);
  const {result:original}=await call(wire);
  const names=[];
  const callDone=wire.exchange('events/stream',{operation:'exit-with-holder'},AbortSignal.timeout(8000),
    (_method,params)=>names.push(params.name));
  try {
    await assert.rejects(callDone,{code:'STDIO_DISCONNECTED'});
    const {result:fresh}=await call(wire);
    assert.notEqual(fresh.pid,original.pid);
    assert.equal(existsSync(join(cwd,'holder.done')),false,'a new generation can start before the orphan closes its pipe');
    assert(!names.includes('after-exit'),'the old request never accepts a frame from the orphan');
    assert(log().some(e=>e.event==='holder'));
  } finally {
    writeFileSync(join(cwd,'release-holder'),'1');
    if (process.platform==='win32') {
      // Once its parent has already exited, taskkill /T cannot identify this
      // descendant. Let the controlled fixture finish before deleting its cwd.
      const holder=log().find(e=>e.event==='holder')?.holder;
      for(let i=0;holder&&i<200&&!existsSync(join(cwd,'holder.done'));i++) {
        try {process.kill(holder,0);}catch{break;}
        await delay(10);
      }
    }
  }
  if (process.platform!=='win32') {
    await delay(100);
    assert.equal(existsSync(join(cwd,'holder.done')),false,'the dedicated process group was terminated');
  }
});
test('service close interrupts an uncooperative credential resolver and terminates a server which ignores EOF',async t=>{
  const entered=Promise.withResolvers();
  const {wire}=fixture(t,{resolveEnv:()=>{entered.resolve();return new Promise(()=>{});}});
  const ready=Promise.allSettled([call(wire)]);
  await entered.promise;await wire.close();
  assert.equal((await ready)[0].status,'rejected');
  const {wire:stuck}=fixture(t,{closeMs:300},['--hold-open']);
  const {result}=await call(stuck);
  await stuck.close();
  assert.throws(()=>process.kill(result.pid,0),{code:'ESRCH'});
});
test('stdio config only admits explicit local launch parameters and scoped credential-environment names',async t=>{
  assert.throws(()=>validateStdioLaunch({command:'node',args:[],cwd:tmpdir()}),{code:'STDIO_INVALID_PATH'});
  assert.throws(()=>validateStdioLaunch({command:process.execPath,args:['bad\0value'],cwd:tmpdir()}),{code:'STDIO_INVALID_ARGS'});
  for (const name of ['PATH','LD_PRELOAD','PYTHONPATH','NODE_OPTIONS','SSL_CERT_FILE','bad-name']) assert.throws(()=>validateEnvName(name));
  const {wire}=fixture(t,{resolveEnv:()=>({LD_PRELOAD:'redacted'})});
  await assert.rejects(call(wire),{code:'STDIO_INVALID_ENV_NAME'});
  await assert.rejects(wire.exchange('tools/call',{},AbortSignal.timeout(500)),{code:'STDIO_UNSUPPORTED_METHOD'});
});
test('abandoning the last startup waiter aborts credential resolution before any child starts',async t=>{
  const entered=Promise.withResolvers(),aborted=Promise.withResolvers();
  let lookups=0;
  const {wire,log}=fixture(t,{resolveEnv:signal=>{
    if (++lookups>1) return {};
    entered.resolve();signal.addEventListener('abort',aborted.resolve,{once:true});
    return new Promise(()=>{});
  }});
  const first=new AbortController();
  const request=call(wire,{},first.signal);
  await entered.promise;first.abort();await assert.rejects(request,{name:'AbortError'});
  await aborted.promise;
  assert.throws(log,{code:'ENOENT'});
  await call(wire);
  assert.equal(log().filter(e=>e.event==='start').length,1);
});
