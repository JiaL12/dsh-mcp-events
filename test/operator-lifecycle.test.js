import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {start} from '../src/index.js';
import {extension,validateOccurrence} from '../src/mcp.js';
import {validOccurrence,selectedData} from '../src/event-data.js';
import {issuePolicy} from '../src/issue.js';

test('inline legacy route discovery uses its authorized source; removal retires a drained route paused',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'mcp-retire-')),workspace=join(dir,'work');mkdirSync(workspace);
  const route={id:'legacy',event:'run',sessionId:'one',workspace,endpoint:'http://127.0.0.1:9954/mcp',bearerRef:'LEGACY_TOKEN',sandboxMode:'read-only',wake:true,instruction:'Test'};
  const cfg={subscriptions:[route],statePath:join(dir,'db')};
  const ctx={get:name=>name==='credentials'?{resolve:()=>({value:'test-fixture'})}:undefined,agents:{get:()=>undefined}};
  const info={name:'run',inputSchema:{type:'object'},payloadSchema:{type:'object'},delivery:['poll']};
  const event={name:'run',eventId:'one',timestamp:new Date().toISOString(),data:{}};
  const opts={fetch:async(url,init)=>{
    assert.equal(url,route.endpoint);assert.equal(init.headers.authorization,'Bearer test-fixture');
    const {id,method}=JSON.parse(init.body);
    const result=method==='server/discover'?{capabilities:{extensions:{[extension]:{}}}}:method==='events/list'?{events:[info]}:
      {events:[event],cursor:'c',truncated:false,hasMore:false,nextPollMs:60000};
    return Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...result}});
  }};
  let ctl=start(ctx,cfg,opts);t.after(()=>ctl.dispose());
  await assert.rejects(ctl.describeRoute('unconfigured'),/Unknown/);
  assert.deepEqual((await ctl.describeRoute('legacy')).map(x=>x.name),['run']);
  for(let i=0;i<100&&!ctl.status().subscriptions[0].queue.pending;i++)await sleep(10);
  await assert.rejects(ctl.prepareRemoval('legacy'),/pending and held/);
  assert.equal(ctl.status().subscriptions[0].queue.pending,1);
  const preview=ctl.reviewRemoval('legacy');
  assert.equal(preview.events,1);
  assert.equal(preview.blocked,false);
  assert.notEqual(ctl.overview()[0].status,'cancelled');
  await assert.rejects(ctl.confirmRemoval({id:'legacy',token:'stale'}),/removalChanged/);
  assert.equal(ctl.status().subscriptions[0].queue.pending,1);
  assert(await ctl.confirmRemoval({id:'legacy',token:preview.token}));
  assert.equal(ctl.overview()[0].status,'cancelled');
  assert.equal((await ctl.history({id:'legacy'})).rows[0].reason,'operator-discarded');
  await ctl.dispose();
  ctl=start(ctx,cfg,opts);
  assert(await ctl.prepareRemoval('legacy'));assert.equal(ctl.status().subscriptions[0].status,'cancelled');
  await ctl.dispose();ctl=start(ctx,{...cfg,subscriptions:[]},opts);
  assert.throws(()=>ctl.history({id:'legacy'}),/Unknown/);
  await ctl.dispose();ctl=start(ctx,cfg,opts);
  assert.equal(ctl.overview()[0].status,'cancelled');assert.equal((await ctl.history({id:'legacy'})).rows.length,1);
});

test('sample envelope validity and Issue projection use the same acceptance contract as delivery',()=>{
  const args={repository:'DEMO/R',actions:['opened']};
  const route={issue:issuePolicy({repository:'DEMO/R',labels:['bug']},args)};
  const raw={name:'github.issues',eventId:'issue-2',timestamp:'2026-12-01T11:00:00Z',data:{event:'issues',action:'opened',number:2,repository:'demo/r',labels:['bug'],body:'private'}};
  for (const bad of [{...raw,name:'other'},{...raw,eventId:''},{...raw,data:[]},{...raw,timestamp:'bad'}]) {
    assert.equal(validOccurrence(bad,'github.issues'),false);
    assert.throws(()=>validateOccurrence(bad,'github.issues'),/INVALID_EVENT_OCCURRENCE/);
  }
  assert(validOccurrence(raw,'github.issues'));validateOccurrence(raw,'github.issues');
  assert.deepEqual(selectedData(route,{},raw.data),{data:{repository:'demo/r',number:2,action:'opened',labels:['bug']}});
  assert.deepEqual(selectedData(route,{},{...raw.data,repository:'different/repository'}),{rejection:'issue-policy'});
});
