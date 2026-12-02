import {createInterface} from 'node:readline';
import {appendFileSync} from 'node:fs';

const log=(event,info={})=>appendFileSync('child.log',JSON.stringify({event,pid:process.pid,...info})+'\n');
log('start');
if (process.argv.includes('--hold-open')) setInterval(()=>{},60000);
const input=createInterface({input:process.stdin});
const send=o=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...o})+'\n');
input.on('line',line=>{
  const {id,method,params={}}=JSON.parse(line);
  const notify=(id,name)=>send({method:'notifications/events/event',params:{name,_meta:{'io.modelcontextprotocol/subscriptionId':id}}});
  log('request',{method});
  if (method==='notifications/cancelled') {
    log('cancel',{id:params.requestId});
    notify(params.requestId,'late');
    return;
  }
  if (method==='events/stream') {
    notify(id+1000,'unrelated');
    notify(id,params.name);
    return;
  }
  if (params.operation==='crash') process.exit(19);
  if (params.operation==='giant'){process.stdout.write('a'.repeat(512*1024+1));return;}
  if (params.operation==='bad'){process.stdout.write('not-json\n');return;}
  if (params.operation==='hold') return;
  let value={pid:process.pid,key:process.env.STDIO_TEST_TOKEN,sentinel:process.env.STDIO_PARENT_TEST_SENTINEL??null};
  if (params.operation==='noise') {
    send({id:'remote-1',method:'roots/list',params:{}});
    value={noise:true};
  }
  if(method)send({id,result:value});
});
