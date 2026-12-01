// Reconcile a finished run without loading any plugin modules.
import {readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const args=process.argv.slice(2);
if(!args.length)throw Error('Usage: node bench/system-load-audit.mjs <run> [paired-run]');
function audit(dir){
  const path=resolve(dir),read=f=>readFileSync(join(path,f),'utf8'),json=f=>JSON.parse(read(f));
  const lines=f=>read(f).trim().split('\n').map(l=>JSON.parse(l));
  const source=lines('upstream.ndjson'),db=json('queue.json'),effects=lines('host.ndjson'),wire=json('wire.json'),setup=json('setup.json'),round=json('summary.json');
  const digest=body=>createHash('sha256').update(body).digest('hex');
  assert.equal(digest(read('upstream.ndjson')),setup.sourceSha256);
  assert.equal(digest(JSON.stringify(wire)),setup.wireSha256);
  const expected=new Map(),index=new Map(db.map(r=>[r.key,r])),groups=new Map(),seen=new Set();
  for(const {event,route,n} of source){
    assert.equal(event.name,route);assert(!expected.has(event.eventId));
    assert.equal(event.eventId,event.data.id);assert.equal(event.data.group,'run-'+Math.floor(n/16));
    expected.set(event.eventId,{route,n,event});
  }
  const polled=new Map(),offers=new Map();
  for(const p of lines('rpc.ndjson')){
    if(!polled.has(p.route))polled.set(p.route,[]);
    const reconstructed=polled.get(p.route);
    assert(p.offset<=reconstructed.length);
    assert.equal(p.next,p.offset+p.ids.length);
    for(const [i,id] of p.ids.entries()){
      const offset=p.offset+i;
      if(offset===reconstructed.length)reconstructed.push(id);else assert.equal(reconstructed[offset],id);
      offers.set(id,(offers.get(id)??0)+1);
    }
  }
  for(const [route,ids] of polled)assert.deepEqual(ids,wire.filter(p=>p[0]===route).map(p=>p[1]));
  const receipts=new Set();
  for(const wake of effects){
    assert(!receipts.has(wake.receipt));receipts.add(wake.receipt);
    const ids=wake.members.map(m=>m.id),first=expected.get(ids[0]),group=first.route+'/'+first.event.data.group;
    assert.equal(wake.route,first.route);assert.equal(wake.session,'session-'+first.route);
    assert(ids.length<=16);
    for(const id of ids){
      const item=expected.get(id),row=index.get(digest(id));
      assert(item.event.data.accept);assert.equal(item.route+'/'+item.event.data.group,group);
      assert.equal(row.receipt,wake.receipt);assert.equal(row.task,'completed');
      assert(!seen.has(id));seen.add(id);
    }
    if(!groups.has(group))groups.set(group,[]);
    groups.get(group).push(ids);
  }
  const splitIntervals=[];
  for(const parts of groups.values()){
    // Timing may split one business key into multiple groups. Require the original
    // input order and verify that each observed new window is valid for this fixture.
    const members=parts.flat().map(id=>expected.get(id).n);
    assert.deepEqual(members,[...members].sort((a,b)=>a-b));
    for(let i=1;i<parts.length;i++){
      const left=parts[i-1].at(-1),right=parts[i][0];
      const delayMs=Date.parse(index.get(digest(right)).received_at)-Date.parse(index.get(digest(left)).received_at);
      assert(delayMs>=setup.debounceMs);
      splitIntervals.push({left,right,delayMs,offeredMoreThanOnce:offers.get(right)>1});
    }
  }
  for(const [id,item] of expected){
    const row=index.get(digest(id));assert.equal(row.subscription,item.route);
    if(item.event.data.accept)assert(seen.has(id));
    else {assert.equal(row.reason,'filtered');assert(!seen.has(id));}
  }
  assert.equal(expected.size,db.length);assert.equal(round.missing,0);assert.equal(round.wakes,receipts.size);
  const output={unique:expected.size,acceptedMembers:seen.size,distinctWakes:receipts.size,oracleGroupCount:groups.size,
    terminalRows:db.length,allOfferedOffsetsAndContentsMatch:true,allMemberIdsAndOrderMatch:true,
    validatedWindowSplits:splitIntervals.length,splitIntervals,
    sourceSha256:setup.sourceSha256,wireSha256:setup.wireSha256};
  writeFileSync(join(path,'audit.json'),JSON.stringify(output,null,2));return output;
}
const audits=args.map(audit);
for(const a of audits)assert.equal(a.sourceSha256,audits[0].sourceSha256);
for(const a of audits)assert.equal(a.wireSha256,audits[0].wireSha256);
console.log(JSON.stringify(audits.map(({splitIntervals,...brief})=>brief)));
