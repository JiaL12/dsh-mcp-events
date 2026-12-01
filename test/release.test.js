import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,existsSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openStore} from '../src/state.js';
import {eventsClient,eventEndpoint} from '../src/mcp.js';
import {start} from '../src/index.js';

test('state inside the Agent workspace is refused before any file creation', t=>{
 const dir=mkdtempSync(join(tmpdir(),'events-auth-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const workspace=join(dir,'repo');mkdirSync(workspace);
 const db=join(workspace,'new','events.sqlite');
 assert.throws(()=>openStore(db,[workspace]),/outside/);
 assert.equal(existsSync(join(workspace,'new')),false);
});

test('secret-in-path Bridge URLs fail before any storage or request',()=>{
 assert.throws(()=>eventEndpoint('https://bridge.example/mcp/credential'));
 assert.throws(()=>eventEndpoint('https://bridge.example/mcp%2fcredential'));
});

test('unloading during credential resolution does not wait for a stuck provider',async()=>{
 const abort=new AbortController();
 const client=eventsClient('https://example.invalid/mcp',{token:()=>new Promise(()=>{}),fetch:()=>assert.fail('unexpected request')});
 const pending=client.discover(abort.signal);
 abort.abort();await assert.rejects(pending,{name:'AbortError'});
});

test('a bounded 6 KiB real-world-size opaque poll cursor round-trips unchanged',async()=>{
 const cursor='a'.repeat(6144);
 let serial=0;
 const c=eventsClient('https://example.invalid/mcp',{fetch:async(_u,init)=>{
   const q=JSON.parse(init.body);
   assert.equal(q.params.cursor,serial++?cursor:null);
   return Response.json({jsonrpc:'2.0',id:q.id,result:{resultType:'complete',hasMore:false,truncated:false,cursor,events:[],nextPollMs:2000}});
 }});
 const descriptor={name:'github.issues',routing:new Map()};
 const page=await c.poll(descriptor,{},null);await c.poll(descriptor,{},page.cursor);
});

test('a GitHub wake requires an explicit Issue policy',()=>{
 assert.throws(()=>start({}, {subscriptions:[{id:'rule',sessionId:'s',event:'github.issues',wake:true,instruction:'do task',sandboxMode:'read-only'}]}),/repository policy/);
});

