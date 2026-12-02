import {createServer} from 'node:http';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {McpError,resolveCredential,termination} from './mcp.js';

export function webhookConfig(value) {
  const url=new URL(value.url);
  if(url.protocol!=='https:' || url.username || url.password || url.search || url.hash ||
    !Number.isInteger(value.port)||value.port<1024||value.port>65535 ||
    !/^[A-Z][A-Z0-9_]{0,95}$/.test(value.secretRef)) throw Error('Invalid HTTPS callback, loopback port or signing credential reference');
  const path=value.path || url.pathname;
  if(typeof path!=='string'||path.length>512||!/^\/[A-Za-z0-9_./-]*$/.test(path)||path.split('/').some(p=>p==='..'||p==='.'))throw Error('Invalid loopback callback path');
  return {url:url.href,port:value.port,secretRef:value.secretRef,path};
}
function authenticate(headers,body,key) {
  const id=headers['webhook-id'],ts=headers['webhook-timestamp'],sub=headers['x-mcp-subscription-id'];
  if(!/^[A-Za-z0-9_-]{1,256}$/.test(id??'')||!/^\d{1,12}$/.test(ts??'')||Math.abs(Date.now()/1000-Number(ts))>300 ||
    typeof sub!=='string'||!sub.length||sub.length>512)return false;
  const mac=createHmac('sha256',key).update(id+'.'+ts+'.').update(body).digest();
  return (headers['webhook-signature']??'').split(' ').some(s=>{
    if(!/^v1,[A-Za-z0-9+/]{43}=$/.test(s))return false;
    return timingSafeEqual(mac,Buffer.from(s.slice(3),'base64'));
  });
}
export async function webhook({route,descriptor,client,signal,secret,commit,cursor,notice,ready}) {
  const {url,port,secretRef}=route.webhook;
  if(!route.bearerRef)throw new McpError('WEBHOOK_AUTH_REQUIRED');
  async function credential(active) {
    const token=await resolveCredential(()=>secret(secretRef),AbortSignal.any([active,AbortSignal.timeout(10000)]));
    if(typeof token!=='string'||token.length>94||!/^whsec_[A-Za-z0-9+/]+={0,2}$/.test(token))throw new McpError('INVALID_SIGNING_SECRET');
    const key=Buffer.from(token.slice(6),'base64');
    if(key.length<24||key.length>64||key.toString('base64')!==token.slice(6)){
      key.fill(0);throw new McpError('INVALID_SIGNING_SECRET');
    }
    return {token,key};
  }
  let {token,key}=await credential(signal);
  const controller=new AbortController();
  const active=AbortSignal.any([controller.signal,signal]);
  let subscription,refreshing=false,revision=0,credentialLost=false;
  const server=createServer({requestTimeout:10000,headersTimeout:10000},async(req,res)=>{
    const reply=(status,value)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value??{}));};
    try {
      if(active.aborted || req.method!=='POST'||req.url!==route.webhook.path)return reply(404);
      if(req.headers['content-type']?.split(';')[0]!=='application/json')return reply(415);
      let length=0;const parts=[];
      for await(const chunk of req){length+=chunk.length;if(length>524288)return reply(413);parts.push(chunk);}
      const body=Buffer.concat(parts);
      if(!authenticate(req.headers,body,key))return reply(401);
      const p=JSON.parse(body);
      const id=req.headers['webhook-id'];
      active.throwIfAborted();
      if(p.type==='verification'){
        if(!refreshing||typeof p.challenge!=='string'||!p.challenge.length||p.challenge.length>2048)return reply(403);
        const saved=commit({events:[],cursor:cursor(),controlOnly:true},[id,'challenge:'+createHash('sha256').update(p.challenge).digest('hex')]);
        return saved.replayed?reply(409):reply(200,{challenge:p.challenge});
      }
      if(!subscription)return reply(503);
      if(req.headers['x-mcp-subscription-id']!==subscription)return reply(403);
      if(p.type==='terminated'){
        let end;
        try { end=termination(p.error); } catch { return reply(400); }
        const saved=commit({events:[],cursor:cursor(),controlOnly:true,terminate:end.code==='EVENT_TERMINATED'},[id]);
        reply(200);if(!saved.replayed)controller.abort(end);return;
      }
      if(p.type!==undefined && p.type!=='gap')return reply(400);
      const saved=commit({events:p.type==='gap'?[]:[p],cursor:p.cursor,truncated:p.type==='gap'},[id]);
      if(!saved.replayed)revision++;
      reply(200);
    }catch{reply(503);}
  });
  server.maxConnections=16;
  server.setTimeout(10000,socket=>socket.destroy());
  try {
    active.throwIfAborted();
    await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',ok);});
    while(true){
      active.throwIfAborted();
      if(subscription){
        // Renew against the current host credential. The upstream knows the
        // callback key only from this registration and cannot detect rotation.
        const next=await credential(active);
        key.fill(0);key=next.key;token=next.token;
      }
      const before=revision;
      refreshing=true;
      let result;
      try {result=await client.subscribe(descriptor,route.args,{mode:'webhook',url,secret:token},cursor(),active);}
      finally {refreshing=false;}
      if(result.resultType!=='complete'||typeof result.id!=='string'||!result.id.length||result.id.length>512||typeof result.truncated!=='boolean')throw new McpError('INVALID_SUBSCRIPTION');
      const delay=typeof result.refreshBefore==='string'?Date.parse(result.refreshBefore)-Date.now():NaN;
      if(!Number.isFinite(delay)||delay<=0){
        await client.unsubscribe(descriptor,route.args,url,active);
        throw new McpError('INVALID_EXPIRATION');
      }
      active.throwIfAborted();
      commit({events:[],cursor:revision===before?result.cursor:cursor(),truncated:result.truncated});
      subscription=result.id;ready();
      if(result.deliveryStatus?.lastError)notice('CALLBACK_DELIVERY_ERROR');
      await sleep(Math.min(3600000,Math.max(1,Math.floor(delay*0.75))),undefined,{signal:active});
    }
  }catch(e){
    if(controller.signal.aborted)throw controller.signal.reason;
    if(subscription && !signal.aborted && e.code==='INVALID_SIGNING_SECRET'){
      credentialLost=true;
      // Close durable admission before waiting for upstream cleanup.
      commit({events:[],cursor:cursor(),controlOnly:true,terminate:true});
    }
    throw e;
  }
  finally {
    controller.abort();server.closeAllConnections();
    if(server.listening)await new Promise(ok=>server.close(ok));
    if(subscription && (signal.aborted||credentialLost))try{await client.unsubscribe(descriptor,route.args,url,AbortSignal.timeout(3000));}catch{notice('UNSUBSCRIBE_UNCONFIRMED');}
    key.fill(0);
  }
}
