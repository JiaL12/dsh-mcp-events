// Offline audit. Reads two completed evidence directories and prints a comparison.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

function summarize(dir) {
  const load=name=>JSON.parse(readFileSync(join(dir,name),'utf8'));
  const lines=name=>readFileSync(join(dir,name),'utf8').trim().split('\n').map(l=>JSON.parse(l));
  const run=load('run.json'), result=load('result.json'), proof=load('replay-proof.json');
  const issued=lines('upstream.jsonl'), http=lines('http.jsonl'), host=lines('host.jsonl');
  const lease=lines('leases.jsonl').filter(x=>x.type==='grant');
  const samples=lines('samples.jsonl'),begin=samples[0],end=samples.at(-1);
  const db=new DatabaseSync(join(dir,'queue.sqlite'),{readOnly:true});
  let logical;
  try{
    logical=db.prepare(`SELECT count(*) rows,sum(length(CAST(data AS BLOB))) payloadColumnBytes,
      sum(data='null') clearedPayloads FROM events`).get();
    logical.pageCount=db.prepare('PRAGMA page_count').get().page_count;
    logical.freePages=db.prepare('PRAGMA freelist_count').get().freelist_count;
    logical.pageSize=db.prepare('PRAGMA page_size').get().page_size;
  }finally{db.close();}
  assert(lease.slice(1).every(l=>l.remainingPreviousMs>0),'expired lease');
  const mode=run.mode??'candidate';
  assert.equal(proof.before.originalReceiptExpires,null);
  assert(proof.before.at>proof.originalExpiry);
  assert.equal(proof.before.oldPayloadCleared,mode==='candidate');
  assert.equal(proof.before.oldTask,'completed');
  assert.equal(http.filter(x=>x.reason==='old-signature'&&x.status===401).length,1);
  assert.equal(http.filter(x=>x.reason==='fresh-signature-expired-receipt'&&x.status===200).length,1);
  assert.equal(http.filter(x=>x.reason==='new-delivery-same-event'&&x.status===200).length,1);
  assert.equal(http.filter(x=>x.reason==='initial'&&x.status===200).length,issued.length);
  const origin=new Map(issued.map(e=>[e.id,e]));
  assert.equal(origin.size,issued.length);
  const actual=host.flatMap(h=>h.ids);assert.deepEqual(actual.toSorted(),Array.from(origin.keys()).toSorted());
  assert.equal(new Set(host.map(h=>h.messageId)).size,host.length);
  assert.equal(issued.length,logical.rows);
  const latency=host.flatMap(h=>h.ids.map(id=>h.at-origin.get(id).at)).sort((a,b)=>a-b);
  const sizes={};for(const wake of host)sizes[wake.ids.length]=(sizes[wake.ids.length]??0)+1;
  const cpuSeconds=(end.cpu.user+end.cpu.system-begin.cpu.user-begin.cpu.system)/1e6;
  const cpuCorePercent=cpuSeconds*100000/(end.at-begin.at);
  return {mode,wallMs:result.wallMs,generated:origin.size,logical,dbBytes:end.dbBytes,
    rps:origin.size*1000/result.wallMs,wakes:host.length,duplicateWakes:0,missing:0,
    batchSizeHistogram:sizes,mergeReduction:1-host.length/origin.size,renewals:lease.length-1,
    minGrantMarginMs:Math.min(...lease.slice(1).map(l=>l.remainingPreviousMs)),
    peakSampledBacklog:Math.max(...samples.map(s=>s.queue.pending+s.queue.dispatching)),
    productionWindowRemainingMsAtFirstRead:result.productionReceiptTtlMs,
    duplicateAfterOriginalExpiryMs:proof.before.at-proof.originalExpiry,
    cpuSeconds,cpuCorePercent,rssStartBytes:begin.rss,rssPeakSampledBytes:Math.max(...samples.map(s=>s.rss)),
    rssEndBytes:end.rss,sourceToHostMs:Object.fromEntries([50,95,99].map(p=>['p'+p,latency[Math.ceil(latency.length*p/100)-1]]))};
}
const [baseline,candidate]=process.argv.slice(2);
if(!baseline||!candidate)throw Error('Usage: node bench/webhook-soak-compare.mjs <baseline evidence> <candidate evidence>');
const a=summarize(baseline),b=summarize(candidate);
assert.equal(a.mode,'baseline');assert.equal(b.mode,'candidate');assert.equal(a.generated,b.generated);
console.log(JSON.stringify({baseline:a,candidate:b},null,2));
