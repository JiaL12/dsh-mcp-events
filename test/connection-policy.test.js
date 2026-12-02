import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,existsSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {start} from '../src/index.js';
import {connectionSpec} from '../src/connections.js';
import {openStore} from '../src/state.js';

const launch={authorized:true,command:process.execPath,cwd:tmpdir(),args:['server.mjs'],credentialEnv:{}};
const source=stdio=>({id:'local',stdio});
test('stdio requires a complete separate authorization and scopes the durable cursor to its launch',t=>{
  for(const change of [{authorized:false},{credentialEnv:null},{args:undefined},{env:{TOKEN:'literal'}},
    {credentialEnv:{PATH:'REF'}},{credentialEnv:{TOKEN:'literal/value'}}]){
    assert.throws(()=>connectionSpec(source({...launch,...change})));
  }
  assert.throws(()=>connectionSpec({...source(launch),endpoint:'https://example.invalid/mcp'}));
  const root=mkdtempSync(join(tmpdir(),'stdio-policy-'));
  const store=openStore(join(root,'private','events.sqlite'),[]);
  t.after(()=>{store.close();rmSync(root,{recursive:true,force:true});});
  const workspace=join(root,'work');mkdirSync(workspace);
  const route={workspace,id:'route',endpoint:connectionSpec(source(launch)).endpoint};
  store.register(route);
  for(const change of [{args:['other.mjs']},{credentialEnv:{TOKEN:'OTHER'}}]){
    assert.throws(()=>store.check({...route,endpoint:connectionSpec(source({...launch,...change})).endpoint}),/identity/);
  }
  assert.doesNotMatch(store.subscription('route').config,/server\.mjs/);
});

test('stdio dry run never resolves credentials, launches a command or writes a queue',async t=>{
  const root=mkdtempSync(join(tmpdir(),'stdio-offline-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const workspace=join(root,'work');mkdirSync(workspace);
  const missing=join(root,process.platform==='win32'?'missing.exe':'missing');
  const statePath=join(root,'private','events.sqlite');
  const ctx=new Proxy({},{get(){assert.fail('unexpected host access');}});
  const runner=start(ctx,{connections:[source({...launch,command:missing,credentialEnv:{TOKEN:'TEST_TOKEN'}})],subscriptions:[],statePath});
  t.after(()=>runner.dispose());
  const route={id:'test',connection:'local',sessionId:'one',workspace,event:'test',sandboxMode:'read-only',wake:false};
  const descriptor={name:'test',delivery:['poll'],inputSchema:{type:'object'}};
  assert.equal(runner.dryRun({route,descriptor}).decision,'checked');
  assert.throws(()=>runner.validateRoute({...route,stdio:launch}),/explicitly authorized/);
  assert.throws(()=>runner.validateRoute({...route,transport:'webhook'}),/Poll and Push/);
  assert.equal(existsSync(statePath),false);
  assert.deepEqual(runner.diagnostics().connections,[{state:'untested'}]);
});

test('stdio credential resolution fails closed even when an ambient variable has the same name',async t=>{
  const ref='STDIO_TEST_UNUSED_REFERENCE';
  const original=process.env[ref];process.env[ref]='ambient-test-value';
  t.after(()=>{if(original===undefined)delete process.env[ref];else process.env[ref]=original;});
  const refs=[];
  const runner=start({get:()=>({resolve:async name=>{refs.push(name);}})},{
    connections:[source({...launch,credentialEnv:{TOKEN:ref}})],subscriptions:[]});
  t.after(()=>runner.dispose());
  await assert.rejects(runner.testConnection('local'),{code:'STDIO_CREDENTIAL_UNAVAILABLE'});
  assert.deepEqual(refs,[ref]);
  assert.equal(runner.diagnostics().connections[0].error,'authorization');
});
