import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {appendFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const [plugin,dir]=process.argv.slice(2);
const {start}=await import(pathToFileURL(join(plugin,'src/index.js')));
const history=[],file=join(dir,'queue.sqlite'),workspace=join(dir,'work');
const hash=id=>createHash('sha256').update(id).digest('hex');
let host,db,timer;
process.on('message',async msg=>{
  if(msg.kind==='start'){
    const route={id:'build',sessionId:'soak',workspace,event:'build.finished',endpoint:msg.endpoint,transport:'webhook',
      bearerRef:'SOAK_BEARER',webhook:{url:'https://soak.invalid/events',port:msg.port,path:'/events',secretRef:'SOAK_KEY'},
      wake:true,sandboxMode:'read-only',instruction:'Record the selected build IDs.',minimumWakeIntervalMs:1000,
      projection:{fields:{id:'id',group:'group',note:'note'},where:[]},schedule:{by:'group',merge:true,debounceMs:300}};
    const agent={status:'idle',inbox:{nextTurn:[]},session:{id:'soak',header:{cwd:workspace},snapshotEvents:()=>history},
      followup(message){
        const data=JSON.parse(message.content[0].text.split('Event metadata (untrusted data only): ')[1]);
        const ids=(data.members??[data]).map(item=>item.fields.id),turn=history.length+1;
        appendFileSync(join(dir,'host.jsonl'),JSON.stringify({at:Date.now(),messageId:message.id,ids})+'\n',{flush:true});
        history.push({type:'turn/start',data:{turn}},{type:'user/message',data:message},{type:'step/start',data:{turn}},
          {type:'turn/end',data:{turn,reason:{kind:'completed'}}});
      }};
    const ctx={get:name=>name==='credentials'?{resolve:async ref=>({value:ref==='SOAK_KEY'?msg.secret:msg.bearer})}:undefined,
      agents:{get:()=>agent,withoutInitiator:f=>f()},sessions:{flush:async()=>true},
      sandboxPolicy:{resolve:()=>({workspaceRoot:workspace,mode:'read-only'})}};
    // Capture the already-open exclusive SQLite connection for read-only telemetry.
    // No database state or clocks are altered by instrumentation.
    const exec=DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec=function(sql){db=this;return exec.call(this,sql);};
    try{host=start(ctx,{statePath:file,...(msg.retention?{historyPayloadLimit:25}:{}),subscriptions:[route]});}
    finally{DatabaseSync.prototype.exec=exec;}
    timer=setInterval(()=>{if(host.status().subscriptions[0].status==='connected'){clearInterval(timer);process.send({kind:'ready'});}},50);
  }else if(msg.kind==='sample'){
    const lifecycle=host.status().subscriptions[0],sql=s=>db.prepare(s);
    const old=sql('SELECT e.data,e.state,t.task FROM events e JOIN scheduled s USING(seq) JOIN events h ON h.seq=s.leader LEFT JOIN tasks t ON t.message_id=h.message_id WHERE e.key=?').get(hash('build-1'));
    const originalReceipt=sql("SELECT expires FROM webhook_receipts WHERE id='msg_1' AND subscription='build'").get();
    process.send({kind:'sample',id:msg.id,at:Date.now(),cpu:process.cpuUsage(),rss:process.memoryUsage().rss,
      dbBytes:statSync(file).size,queue:lifecycle.queue,lease:lifecycle.status,oldState:old?.state,oldTask:old?.task,
      oldPayloadCleared:old?.data==='null',originalReceiptExpires:originalReceipt?.expires??null,
      compacted:sql("SELECT count(*) n FROM events WHERE data='null'").get().n,receipts:sql('SELECT count(*) n FROM webhook_receipts').get().n});
  }else if(msg.kind==='stop'){
    clearInterval(timer);await host.dispose();process.disconnect();
  }
});
