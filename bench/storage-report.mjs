// Compare storage benchmark outputs in the supplied order; siblings form a pair.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,basename} from 'node:path';

const dirs=process.argv.slice(2);
if(!dirs.length || dirs.length%2)throw Error('Usage: node bench/storage-report.mjs <baseline-dir> <candidate-dir> [...]');
function entry(dir){
  const result=JSON.parse(readFileSync(join(dir,'summary.json'),'utf8'));
  const expectedHash=createHash('sha256').update(readFileSync(join(dir,'expected.ndjson'))).digest('hex');
  return {run:basename(dir),expectedHash,events:result.sourceEvents,
    wakes:result.wakes,missing:result.pluginLost,duplicateWakes:result.duplicateWakes,
    eventsPerSecond:result.eventsPerSecond,receiptToHostMs:result.receiptToHostMs,
    cpuMs:result.cpuMs,rssBytes:result.peakSampledRssBytes,dbBytes:result.databaseBeforePressureBytes,
    compilation:result.statementCompilation,probesMs:result.probesMs};
}
const pairs=[];
for(let i=0;i<dirs.length;i+=2){
  const baseline=entry(dirs[i]),candidate=entry(dirs[i+1]);
  assert.equal(baseline.expectedHash,candidate.expectedHash);
  pairs.push({baseline,candidate,throughputRatio:candidate.eventsPerSecond/baseline.eventsPerSecond});
}
console.log(JSON.stringify(pairs,null,2));
