// Sample the host CPU counters twice and write a result for the Poll adapter.
import {cpus,hostname} from 'node:os';
import {writeFileSync,renameSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
function counters(){
  let idle=0,total=0;
  for(const cpu of cpus()){idle+=cpu.times.idle;total+=Object.values(cpu.times).reduce((a,b)=>a+b,0);}
  return {idle,total};
}
const first=counters();await sleep(1000);const next=counters();
if(next.total<=first.total)throw Error('No CPU interval available');
const percent=Math.max(0,Math.min(100,100*(1-(next.idle-first.idle)/(next.total-first.total))));
const data={environment:process.argv[3]??'staging',host:hostname(),cpu:{percent}};
const file=process.argv[2];writeFileSync(file+'.tmp',JSON.stringify({timestamp:new Date().toISOString(),data}));renameSync(file+'.tmp',file);

