import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {start} from '../src/index.js';
import {extension} from '../src/mcp.js';
import {openStore} from '../src/state.js';
import {nativeTargets} from '../src/targets.js';

const fresh=()=>mkdtempSync(join(tmpdir(),'mcp-operator-'));

test('history pages use stable sequence cursors and search only the selected route',async t=>{
  const db=openStore(join(fresh(),'db'));
  t.after(()=>db.close());
  for (const id of ['a','b']) {
    db.register({id});
    db.accept(id,null,'c',Array.from({length:140},(_,i)=>({key:String(i),data:{label:i%5===0?'Match':'other'},rejection:'observe-only'})));
  }
  const first=await db.historyPage({id:'a',search:'mAtCH',status:'rejected',limit:3});
  assert.deepEqual(first.rows.map(r=>r.key),['135','130','125']);
  db.accept('a','c','d',[{key:'new',data:{label:'Match'},rejection:'observe-only'}]);
  const next=await db.historyPage({id:'a',before:first.nextBefore,search:'Match',limit:100});
  assert.equal(next.rows[0].key,'120');assert.equal(next.rows.at(-1).key,'0');assert.equal(next.nextBefore,null);
  assert.equal(next.rows.length,25);
  assert.equal((await db.historyPage({id:'a',search:'%_'})).rows.length,0);
  await assert.rejects(db.historyPage({id:'a',limit:101}),/invalid-history-query/);
  await assert.rejects(db.historyPage({id:'a',status:'unrecognized'}),/invalid-history-query/);
});

test('target picker reads visible native headers and workspace registry without activating Sessions',async ()=>{
  const records=[{id:'ok',cwd:'/one'},{id:'sub',cwd:'/private',origin:'subagent'},{id:'archived',cwd:'/private'},{id:'unset'}].map(header=>({header}));
  const registry={archivedSessionIds:['archived'],list:()=>[{path:'/workspace'}]};
  const query={listSessions:async ()=>records}, signal=new AbortController().signal;
  const cold={get:key=>key==='workspaceRegistry'?registry:query};
  const loaded={get:key=>key==='workspaceRegistry'?registry:undefined,sessions:{list:()=>records}};
  for (const ctx of [cold,loaded]) assert.deepEqual(await nativeTargets(ctx,signal),{sessions:[{id:'ok',workspace:'/one'}],workspaces:['/workspace','/one']});
});

test('connection test performs authenticated MCP discovery only on a configured endpoint',async t=>{
  const folder=fresh(), workspace=join(folder,'work');mkdirSync(workspace);
  const cfg={statePath:join(folder,'db'),subscriptions:[],connections:[{id:'test',endpoint:'http://127.0.0.1:9000/mcp',bearerRef:'TEST_TOKEN'}]};
  const calls=[];
  const controller=start({get:()=>({resolve:()=>({value:'fixture-token'})})},cfg,{fetch:async(url,init)=>{
    assert.equal(url,cfg.connections[0].endpoint);assert.equal(init.headers.authorization,'Bearer fixture-token');
    const {method,id}=JSON.parse(init.body);calls.push(method);
    const schema={type:'object'};
    const result=method==='server/discover'?{capabilities:{extensions:{[extension]:{}}}}:
      {resultType:'complete',events:[{name:'example',delivery:['push','poll'],inputSchema:schema,payloadSchema:schema}]};
    return Response.json({id,jsonrpc:'2.0',result});
  }});
  t.after(()=>controller.dispose());
  await assert.rejects(controller.testConnection('unconfigured'),/Unknown/);
  const checked=await controller.testConnection('test');
  assert.equal(checked.events,1);assert.deepEqual(checked.modes,['push','poll']);assert(checked.elapsedMs>=0);
  assert.deepEqual(calls,['server/discover','events/list']);assert.deepEqual(controller.overview(),[]);
  assert.throws(()=>controller.history({id:'missing'}),/Unknown/);
});
