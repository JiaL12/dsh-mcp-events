import {createHash} from 'node:crypto';
import {eventsClient,protocolClient,eventEndpoint,McpError,resolveCredential} from './mcp.js';
import {createStdioTransport,validateStdioLaunch,validateEnvName} from './stdio.js';

const reference=/^[A-Z][A-Z0-9_]{0,95}$/;
export function connectionSpec(source) {
  if (source.stdio === undefined) {
    if (source.bearerRef!==undefined && (typeof source.bearerRef!=='string'||!reference.test(source.bearerRef))) throw Error('Invalid bearer reference');
    return {id:source.id,endpoint:eventEndpoint(source.endpoint),bearerRef:source.bearerRef};
  }
  const launch=source.stdio;
  if (!launch || launch.authorized!==true || source.endpoint!==undefined || source.bearerRef!==undefined ||
      !Array.isArray(launch.args) || !launch.credentialEnv || typeof launch.credentialEnv!=='object' || Array.isArray(launch.credentialEnv) ||
      Object.keys(launch).some(k=>!['authorized','command','args','cwd','credentialEnv'].includes(k))) {
    throw Error('Authorize the exact stdio command, arguments, directory and credential scope');
  }
  const {command,args,cwd}=validateStdioLaunch({command:launch.command,args:launch.args,cwd:launch.cwd});
  const entries=Object.entries(launch.credentialEnv).sort(([a],[b])=>a<b?-1:a>b?1:0);
  if(entries.length>16) throw Error('Too many stdio credential bindings');
  for(const [name,ref] of entries){
    validateEnvName(name);
    if(typeof ref!=='string'||!reference.test(ref)) throw Error('Invalid stdio credential reference');
  }
  const stdio={command,args,cwd,credentialEnv:Object.fromEntries(entries)};
  // Bind durable cursors to the exact authorization without copying argv into SQLite.
  const fingerprint=createHash('sha256').update(JSON.stringify(stdio)).digest('hex');
  return {id:source.id,endpoint:'stdio:'+fingerprint,stdio};
}

export function connectionPool(resolveHostCredential,options){
  const entries=new Map();
  let disposed=false;
  function stop(entry){
    entry.closing??=entry.transport.close().then(()=>{
      if(entries.get(entry.key)===entry)entries.delete(entry.key);
    });
    return entry.closing;
  }
  async function lease(source){
    if(disposed)throw Error('Plugin stopped');
    const settings={...options,maxAgeMs:source.maxAgeMs};
    if(!source.stdio)return {client:eventsClient(source.endpoint,{...settings,
      token:source.bearerRef?async()=>await resolveHostCredential(source.bearerRef)??process.env[source.bearerRef]:undefined}),release:()=>{}};
    const key=source.endpoint;
    let entry=entries.get(key);
    if(entry?.closing){await entry.closing;return lease(source);}
    if(!entry){
      const {credentialEnv,...launch}=source.stdio;
      const resolveEnv=async signal=>{
        const env=Object.create(null);
        for(const [name,ref] of Object.entries(credentialEnv)){
          const value=await resolveCredential(()=>resolveHostCredential(ref),signal);
          if(typeof value!=='string'||!value.length)throw new McpError('MISSING_STDIO_CREDENTIAL');
          env[name]=value;
        }
        return env;
      };
      entry={key,transport:createStdioTransport(launch,{resolveEnv}),users:0};
      entries.set(key,entry);
    }
    entry.users++;
    const client=protocolClient((method,params,signal,_headers,frame)=>entry.transport.exchange(method,params,signal,frame),{...settings,deliveryModes:['poll','push']});
    let released=false;
    return {client,release(){
      if(released)return;
      released=true;
      if(--entry.users===0)return stop(entry);
    }};
  }
  return {lease,async close(){disposed=true;await Promise.all([...entries.values()].map(stop));}};
}
