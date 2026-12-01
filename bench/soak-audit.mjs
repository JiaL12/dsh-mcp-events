// Independently replay the JSON ledgers from a completed soak. This verifier
// does not import the plugin or use any generated scheduler/library IDs as its oracle.
import {readFileSync,writeFileSync,readdirSync,statSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';

const [resultDir,implementation]=process.argv.slice(2);
if(!resultDir || !implementation)throw Error('Usage: node bench/soak-audit.mjs <output-dir> <tested-repo>');
const dir=resolve(resultDir),src=join(resolve(implementation),'src');
const from=file=>readFileSync(join(dir,file),'utf8');
const lines=file=>from(file).trim().split('\n').filter(Boolean).map(text=>JSON.parse(text));
const digest=b=>createHash('sha256').update(b).digest('hex');
const wire=lines('upstream.ndjson'),polls=lines('poll.ndjson'),wakes=lines('host.ndjson');
const expectedGroups=new Map(),seenIds=new Set(),wireByRoute=new Map();
for(const {event:e} of wire){
  if(!wireByRoute.has(e.name))wireByRoute.set(e.name,[]);
  wireByRoute.get(e.name).push(e.eventId);
  if(seenIds.has(e.eventId))continue;
  seenIds.add(e.eventId);
  if(!e.data.accept)continue;
  if(!expectedGroups.has(e.data.group))expectedGroups.set(e.data.group,[]);
  expectedGroups.get(e.data.group).push(e.eventId);
}
for(const [name,ids] of wireByRoute)assert.deepEqual(polls.filter(p=>p.route===name).flatMap(p=>p.ids),ids);
const seenGroups=new Set(),seenReceipts=new Set();
for(const wake of wakes){
  const key=wake.members[0].group;
  assert(!seenGroups.has(key) && !seenReceipts.has(wake.receipt));
  seenGroups.add(key);seenReceipts.add(wake.receipt);
  assert.deepEqual(wake.members.map(m=>m.id),expectedGroups.get(key));
  assert(wake.members.every(m=>m.reference===digest(m.id)));
}
assert.equal(seenGroups.size,expectedGroups.size);
const db=new DatabaseSync(join(dir,'queue.sqlite'),{readOnly:true});
const pragma=key=>Object.values(db.prepare('PRAGMA '+key).get())[0];
const sqlite={pages:pragma('page_count'),freePages:pragma('freelist_count'),pageBytes:pragma('page_size')};
db.close();
const created=statSync(join(dir,'upstream.ndjson')).birthtime;
const files=Object.fromEntries(readdirSync(src).filter(n=>n.endsWith('.js')).sort().map(n=>{
  const path=join(src,n);
  return [n,{sha256:digest(readFileSync(path)),modified:statSync(path).mtime.toISOString()}];
}));
const newerThanRunStart=Object.keys(files).filter(n=>Date.parse(files[n].modified)>created.getTime());
// Post-run fingerprint: do not silently identify a later checkout as the tested source.
const result={independentGroupCount:expectedGroups.size,distinctReceipts:seenReceipts.size,
  allGroupMembersAndOrderMatched:true,allPollDeliveriesMatched:true,sqlite,
  ledgerCreated:created.toISOString(),fingerprinted:new Date().toISOString(),newerThanRunStart,files};
writeFileSync(join(dir,'audit.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({groups:seenGroups.size,sqlite,newerThanRunStart}));
