import {createServer} from 'node:http';
import {once} from 'node:events';
import {appendFileSync,existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';

export function append(dir,file,row) {
  appendFileSync(join(dir,file),JSON.stringify(row)+'\n',{flush:true});
}
export function records(dir,file) {
  const path=join(dir,file);
  return existsSync(path)?readFileSync(path,'utf8').trim().split('\n').filter(Boolean).map(s=>JSON.parse(s)):[];
}

const name='build.finished';
const descriptor={name,delivery:['poll','push'],inputSchema:{type:'object'},payloadSchema:{type:'object',
  properties:{id:{type:'string'},team:{type:'string'},eligible:{type:'boolean'}}}};

// This process owns upstream truth and stays alive across every plugin crash.
// No data or checkpoint is derived from the plugin database.
export async function source(dir,scenario) {
  const log=[],requests=[],gaps=[];
  const network=scenario.startsWith('network-'),emitOnly=scenario==='network-emit-only';
  let disconnected=false,latestEphemeral=0,initialised=false,deliveredInitial=false;
  function publish(n,available=true){
    const eventId='build-'+n, ordinal=log.length+1;
    const event={eventId,name,timestamp:new Date(1700000000000-n*1500).toISOString(),
      data:{id:eventId,team:n%2?'red':'blue',eligible:n!==3}};
    log.push(event);
    append(dir,'upstream.jsonl',{ordinal,at:Date.now(),available,event});
    if(!available)gaps.push(eventId);
  }
  // The occurrence order differs from source timestamps; event ID 2 repeats.
  const streamSwitch=scenario==='pause-switch';
  // A null initial cursor starts from now. Establish a watermark on a quiet
  // source, then generate the workload; restart before COMMIT uses cursor "0".
  function publishInitial(){
    initialised=true;
    for(const n of (network||streamSwitch?[2,1]:[2,1,4,3,6,5,8,7,2]))publish(n);
  }
  const server=createServer(async(req,res)=>{
    try{
      let body='';for await(const b of req)body+=b;
      const {method,params,id}=JSON.parse(body);
      requests.push({method,cursor:params.cursor??null,at:Date.now()});
      const json=result=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({jsonrpc:'2.0',id,result:{resultType:'complete',...result}}));};
      if(method==='server/discover')return json({capabilities:{extensions:{'io.modelcontextprotocol/events':{}}}});
      if(method==='events/list')return json({events:[descriptor]});
      if(method==='events/stream'){
        res.writeHead(200,{'content-type':'text/event-stream'});
        const frame=(type,data)=>res.write('data: '+JSON.stringify({jsonrpc:'2.0',method:'notifications/events/'+type,
          params:{...data,_meta:{'io.modelcontextprotocol/subscriptionId':id}}})+'\n\n');
        frame('active',{heartbeatMs:30000,truncated:false,cursor:params.cursor??String(log.length)});
        if(!initialised)publishInitial();
        for(let i=Number(params.cursor??0);i<log.length;i++)frame('event',{...log[i],cursor:String(i+1)});
        return;
      }
      if(method!=='events/poll')throw Error('Unexpected method '+method);
      if(!initialised){
        json({events:[],cursor:emitOnly?null:'0',truncated:false,hasMore:false,nextPollMs:1000});
        publishInitial();
        return;
      }
      if(network&&!disconnected && deliveredInitial){
        disconnected=true;
        append(dir,'transport.jsonl',{at:Date.now(),action:'socket-destroy'});
        req.socket.destroy();
        for(const n of [3,4,5])publish(n,!emitOnly);
        if(emitOnly)latestEphemeral=log.length;
        return;
      }
      if(network && disconnected && log.length===5)publish(6);
      const offset=emitOnly?latestEphemeral:Number(params.cursor??0);
      const batch=log.slice(offset,offset+params.maxEvents);
      const end=offset+batch.length;
      if(batch.length)deliveredInitial=true;
      if(emitOnly)latestEphemeral=end;
      append(dir,'transport.jsonl',{at:Date.now(),action:'poll-response',cursor:params.cursor??null,ids:batch.map(e=>e.eventId)});
      return json({events:batch,cursor:emitOnly?null:String(end),truncated:false,hasMore:end<log.length,nextPollMs:1000});
    }catch(error){res.destroy(error);}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  return {endpoint:'http://127.0.0.1:'+server.address().port+'/mcp',requests,gaps,
    publishWhilePaused(){for(const n of [4,3,6,5,8,7,2])publish(n);},
    async close(){server.closeAllConnections();await new Promise(ok=>server.close(ok));}};
}
