import {createInterface} from 'node:readline';
import {appendFileSync,existsSync,writeFileSync} from 'node:fs';
import {spawn} from 'node:child_process';

// A deliberately short-lived descendant keeps the original pipe handle open
// after the direct MCP process exits. The test controls when it can finish.
if (process.argv[2]==='--pipe-holder') {
  const id=Number(process.argv[3]);
  const parent=Number(process.argv[4]);
  process.stdout.on('error',()=>{});
  writeFileSync('holder.ready',String(process.pid));
  await new Promise(resolve=>{
    const deadline=Date.now()+5000;
    let sent=false;
    const timer=setInterval(()=>{
      if (!sent) {
        try {process.kill(parent,0);} catch {
          sent=true;
          process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/events/event',params:{name:'after-exit',_meta:{'io.modelcontextprotocol/subscriptionId':id}}})+'\n');
        }
      }
      if (!existsSync('release-holder') && Date.now()<deadline) return;
      clearInterval(timer);
      writeFileSync('holder.done','finished');
      resolve();
    },50);
  });
  process.exit(0);
}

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
    if (params.operation==='exit-with-holder') {
      const holder=spawn(process.execPath,[process.argv[1],'--pipe-holder',String(id),String(process.pid)],{stdio:['ignore',1,'ignore'],windowsHide:true});
      const timer=setInterval(()=>{
        if (!existsSync('holder.ready')) return;
        clearInterval(timer);log('holder',{holder:holder.pid});notify(id,'ready');
        process.stdout.write('',()=>process.exit(19));
      },10);
      return;
    }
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
