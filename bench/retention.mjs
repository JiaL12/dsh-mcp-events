// node bench/retention.mjs <checkout> <new output directory> [rows per wave]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {repack} from '../scripts/repack-state.mjs';
const [checkout,output,count='10000']=process.argv.slice(2);
const rows=Number(count), keep=64;
assert.ok(Number.isInteger(rows) && rows >= 100);
const dir=path.resolve(output);
let file=path.join(dir,'events.sqlite');
fs.mkdirSync(dir,{recursive:true});
assert.ok(!fs.existsSync(file),'use a new output directory');
const {openStore}=await import(pathToFileURL(path.resolve(checkout,'src/state.js')));
const route={id:'retention-bench'},snapshots=[];
let store;
function start(){store=openStore(file);store.register(route);}
function snapshot(label){
  store.close();
  const db=new DatabaseSync(file,{readOnly:true});
  const summary=db.prepare("SELECT count(*) AS events,count(DISTINCT key) AS uniqueKeys,sum(data='null') AS compacted,sum(length(data)) AS logicalPayloadBytes FROM events").get();
  const free=db.prepare('PRAGMA freelist_count').get().freelist_count;
  snapshots.push({label,...summary,fileBytes:fs.statSync(file).size,reusableBytes:free*db.prepare('PRAGMA page_size').get().page_size});
  db.close();
}
function wave(first){
  for(let i=first;i<first+rows;i+=16){
    const items=Array.from({length:Math.min(16,first+rows-i)},(_,j)=>({key:'event-'+(i+j),data:{sensor:'sample-'+(i+j),reading:'x'.repeat(500),description:'y'.repeat(500)},rejection:'observe-only'}));
    assert.equal(store.accept(route.id,null,null,items).added,items.length);
  }
}
start();wave(0);snapshot('first wave');
start();
let maintenanceMs=0,slices=0;
if(store.retention){
  const prune=store.retention(keep);
  let result;
  do { const begin=performance.now();result=prune(route.id);maintenanceMs+=performance.now()-begin;slices++; } while(result.examined>0);
}
snapshot('after retention');
let repackResult;
if(process.argv.includes('--offline-copy')){
  const copy=path.join(dir,'packed');
  const begin=performance.now();
  repackResult={...repack(file,copy),elapsedMs:performance.now()-begin};
  file=path.join(copy,'state.sqlite');
}
start();assert.equal(store.accept(route.id,null,null,[{key:'event-0',data:{}}]).duplicates,1);
wave(rows);snapshot('second wave before maintenance');
assert.equal(snapshots[2].uniqueKeys,2*rows);
assert.equal(snapshots[1].events,rows);
assert.equal(snapshots[1].compacted,slices?rows-keep:0);
const report={rowsPerWave:rows,keep,slices,maintenanceMs,repackResult,snapshots,oldReplaySuppressed:true};
fs.writeFileSync(path.join(dir,'metrics.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
