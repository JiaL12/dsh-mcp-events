import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {createServer} from 'node:http';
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
  db.accept('a','d','e',Array.from({length:1024},(_,i)=>({key:'sparse'+i,rejection:'filtered'})));
  const sparse=await db.historyPage({id:'a',search:'"Match"'});
  assert.deepEqual(sparse.rows,[]);assert(sparse.partial);
  assert.equal((await db.historyPage({id:'a',before:sparse.nextBefore,search:'"Match"'})).rows[0].key,'new');
});

test('target picker reads visible native headers and workspace registry without activating Sessions',async ()=>{
  const records=[{id:'ok',cwd:'/one'},{id:'sub',cwd:'/private',origin:'subagent'},{id:'child',cwd:'/private',delegationDepth:1},{id:'archived',cwd:'/private'},{id:'unset'}].map(header=>({header}));
  const registry={archivedSessionIds:['archived'],list:()=>[{path:'/workspace'}]};
  const query={listSessions:async ()=>records}, signal=new AbortController().signal;
  const cold={get:key=>key==='workspaceRegistry'?registry:query};
  const loaded={get:key=>key==='workspaceRegistry'?registry:undefined,sessions:{list:()=>records}};
  for (const ctx of [cold,loaded]) assert.deepEqual(await nativeTargets(ctx,signal),{sessions:[{id:'ok',workspace:'/one'}],workspaces:['/workspace','/one']});
});

test('target choices distinguish loaded host permissions from an unknown cold Session policy',async ()=>{
  const records=['ready','cold'].map(id=>({header:{id,cwd:'/work',title:id+' title'}}));
  const ctx={get:()=>undefined,sessions:{list:()=>records},agents:{get:id=>id==='ready'?{session:records[0]}:undefined},
    sandboxPolicy:{resolve:({session})=>{assert.equal(session,records[0]);return {mode:'workspace-write'};}}};
  const {sessions}=await nativeTargets(ctx,new AbortController().signal);
  assert.deepEqual(sessions,[{id:'ready',title:'ready title',workspace:'/work',hostMode:'workspace-write'},{id:'cold',title:'cold title',workspace:'/work'}]);
});

test('connection test performs real authenticated MCP discovery only on a configured endpoint',async t=>{
  const calls=[];
  let allow=true;
  const server=createServer(async(req,res)=>{
    if (!allow || req.headers.authorization!=='Bearer fixture-token') {res.writeHead(401);res.end();return;}
    let body='';for await (const chunk of req) body+=chunk;
    const {method,id}=JSON.parse(body);calls.push(method);
    const schema={type:'object'};
    const result=method==='server/discover'?{capabilities:{extensions:{[extension]:{}}}}:
      {resultType:'complete',events:[{name:'example',delivery:['push','poll'],inputSchema:schema,payloadSchema:schema}]};
    res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id,jsonrpc:'2.0',result}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const endpoint='http://127.0.0.1:'+server.address().port+'/mcp';
  const cfg={statePath:join(fresh(),'db'),subscriptions:[],connections:[{id:'test',endpoint,bearerRef:'TEST_TOKEN'}]};
  const controller=start({get:()=>({resolve:()=>({value:'fixture-token'})})},cfg);
  t.after(()=>controller.dispose());
  await assert.rejects(controller.testConnection('unconfigured'),/Unknown/);
  const checked=await controller.testConnection('test');
  assert.equal(checked.events,1);assert.deepEqual(checked.modes,['push','poll']);assert(checked.elapsedMs>=0);
  assert.deepEqual(calls,['server/discover','events/list']);assert.deepEqual(controller.overview(),[]);
  allow=false;
  await assert.rejects(controller.testConnection('test'),/HTTP_401/);
  assert.throws(()=>controller.history({id:'missing'}),/Unknown/);
});
