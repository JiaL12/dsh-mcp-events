import {appendFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const [checkout,dir]=process.argv.slice(2);
const {start}=await import(pathToFileURL(join(checkout,'src/index.js')));
const workspace=join(dir,'workspace'), statePath=join(dir,'queue.sqlite');
const agents=new Map(), marker='Event metadata (untrusted data only): ';
let host,turns=0;
const serviceMs=30;
function makeAgent(id){
  const history=[];
  return {status:'running',inbox:{nextTurn:[]},session:{id,header:{cwd:workspace},snapshotEvents:()=>history},
    followup(message){
      if(this.status!=='idle')throw Error('overlapping host task in '+id);
      const text=message.content[0].text;
      const pos=text.indexOf(marker);if(pos<0)throw Error('missing host envelope');
      const data=JSON.parse(text.slice(pos+marker.length));
      const members=(data.members??[data]).map(m=>({id:m.fields.id,key:m.reference,group:m.fields.group}));
      const turn=++turns, at=Date.now();
      appendFileSync(join(dir,'host.ndjson'),JSON.stringify({at,route:data.type,session:id,receipt:message.id,members})+'\n');
      this.status='running';
      history.push({type:'turn/start',data:{turn}},{type:'user/message',data:message},{type:'step/start',data:{turn}});
      setTimeout(()=>{history.push({type:'turn/end',data:{turn,reason:{kind:'completed'}}});this.status='idle';},serviceMs);
    }};
}
process.on('message',async m=>{
  if(m.op==='start'){
    const subscriptions=m.names.map(id=>{
      const sessionId='session-'+id;agents.set(sessionId,makeAgent(sessionId));
      return {id,event:id,endpoint:m.endpoint,sessionId,workspace,sandboxMode:'read-only',wake:true,
        instruction:'Record the accepted sample IDs.',pollFloorMs:1000,minimumWakeIntervalMs:1000,
        projection:{fields:{id:'id',group:'group'},where:[{path:'accept',op:'eq',value:true}]},
        schedule:{by:'group',merge:true,debounceMs:300,priority:0}};
    });
    const ctx={get:()=>undefined,agents:{get:id=>agents.get(id),withoutInitiator:fn=>fn()},
      sessions:{flush:async()=>true},sandboxPolicy:{resolve:()=>({workspaceRoot:workspace,mode:'read-only'})}};
    host=start(ctx,{subscriptions,maxConcurrent:4,statePath});
  }else if(m.op==='release'){
    for(const agent of agents.values())agent.status='idle';
  }else if(m.op==='stop'){
    await host.dispose();process.send({id:m.id});process.disconnect();return;
  }
  const rows=host.status().subscriptions.map(s=>({id:s.id,queue:s.queue,cursor:s.cursor,error:s.lastError,transport:s.status}));
  process.send({id:m.id,at:Date.now(),cpu:process.cpuUsage(),rss:process.memoryUsage().rss,
    dbBytes:statSync(statePath).size,turns,active:[...agents.values()].filter(a=>a.status!=='idle').length,rows});
});
