import {spawn} from 'node:child_process';
import {realpathSync,statSync} from 'node:fs';
import {isAbsolute,join,normalize} from 'node:path';

const windows=process.platform==='win32';
const limit=512*1024;
const allowedMethods=new Set(['server/discover','events/list','events/poll','events/stream','subscriptions/listen']);
const failure=code=>Object.assign(new Error(code),{code});
const record=value=>value!==null && typeof value==='object' && !Array.isArray(value);
const portablePath=value=>typeof value==='string' && value.length<=4096 && isAbsolute(value) &&
  !/[\x00-\x1f\x7f]/.test(value) && !/^[\\/]{2}/.test(value) &&
  (!windows || /^[A-Za-z]:[\\/]/.test(value) && !value.slice(2).includes(':'));

export function validateStdioLaunch({command,args=[],cwd}={}) {
  if (!portablePath(command) || !portablePath(cwd) || windows && !/\.exe$/i.test(command))
    throw failure('STDIO_INVALID_PATH');
  if (!Array.isArray(args) || args.length>64 || args.some(v=>typeof v!=='string'||v.includes('\0')||Buffer.byteLength(v)>4096) ||
      args.reduce((sum,v)=>sum+Buffer.byteLength(v),0)>16384) throw failure('STDIO_INVALID_ARGS');
  return {command:normalize(command),args:[...args],cwd:normalize(cwd)};
}

export function validateEnvName(name) {
  if (typeof name!=='string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(name) ||
      /^(?:PATH|PATHEXT|COMSPEC|SYSTEMROOT|WINDIR|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TMP|TEMP|TMPDIR|ENV|BASH_ENV|PSMODULEPATH|JAVA_TOOL_OPTIONS|JDK_JAVA_OPTIONS)$/.test(name) ||
      /^(?:NODE_|ELECTRON_|DSH_|LD_|DYLD_|PYTHON|RUBY|PERL|BASH_|ZDOTDIR|DOTNET_|COMPLUS_|GIT_|NPM_|OPENSSL_|SSL_CERT_|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY)/.test(name))
    throw failure('STDIO_INVALID_ENV_NAME');
  return name;
}

function environment(values) {
  if (!record(values) || Object.keys(values).length>16) throw failure('STDIO_INVALID_ENV');
  const env=Object.create(null);
  if (windows && process.env.SystemRoot) env.SystemRoot=process.env.SystemRoot;
  for (const [name,value] of Object.entries(values)) {
    validateEnvName(name);
    if (typeof value!=='string'||value.includes('\0')||Buffer.byteLength(value)>8192) throw failure('STDIO_INVALID_ENV');
    env[name]=value;
  }
  return env;
}

function abortable(promise,signal) {
  signal.throwIfAborted();
  let cancel;
  const aborted=new Promise((_,reject)=>{cancel=()=>reject(signal.reason);signal.addEventListener('abort',cancel,{once:true});});
  return Promise.race([promise,aborted]).finally(()=>signal.removeEventListener('abort',cancel));
}

// Only JSON-RPC line frames are read. Discard stderr at the OS boundary; upstream
// logs and message text can contain credentials or arbitrary workspace details.
function connect(spec,env,closeMs) {
  let exe,dir;
  try {
    exe=realpathSync.native(spec.command);dir=realpathSync.native(spec.cwd);
    if (!portablePath(exe)||!portablePath(dir)||!statSync(exe).isFile()||!statSync(dir).isDirectory()) throw Error();
  } catch {throw failure('STDIO_INVALID_PATH');}
  const child=spawn(exe,spec.args,{cwd:dir,env,shell:false,windowsHide:true,detached:!windows,stdio:['pipe','pipe','ignore']});
  const pending=new Map(),closed=Promise.withResolvers();
  let number=0,stopping,exited=false,fault;
  function invalidate(reason) {
    fault??=reason;
    for (const item of pending.values()) item.reject(fault);
  }
  function killGroup() {
    // detached:true makes this child the leader of a new POSIX process group.
    // Act at exit while the generation is current, never on a saved PID later.
    try {process.kill(-child.pid,'SIGKILL');}catch{}
  }
  function shutdown(reason=failure('STDIO_CLOSED')) {
    invalidate(reason);
    if (stopping) return stopping;
    stopping=(async()=>{
      child.stdin.end();
      if (await waitForClose(closeMs)) return;
      // Graceful EOF first. Group termination covers ordinary child processes
      // still belonging to the server; separately detached descendants are not
      // an OS isolation boundary.
      if (child.pid && child.exitCode===null && !child.signalCode) {
        if (windows) {
          const utility=join(process.env.SystemRoot,'System32','taskkill.exe');
          const kill=spawn(utility,['/pid',String(child.pid),'/t','/f'],{env:environment({}),shell:false,windowsHide:true,stdio:'ignore'});
          const deadline=setTimeout(()=>kill.kill(),Math.max(closeMs,1000));
          kill.once('close',()=>clearTimeout(deadline));
          kill.on('error',()=>{});
        } else {
          killGroup();
        }
      }
      if (await waitForClose(closeMs)) return;
      if (child.exitCode===null && !child.signalCode) child.kill('SIGKILL');
      // Do not leave inherited pipes open after the direct child has exited.
      child.stdin.destroy();child.stdout.destroy();
      if (!await waitForClose(closeMs)) throw failure('STDIO_CLOSE_UNCONFIRMED');
    })();
    stopping.catch(()=>{});
    return stopping;
  }
  function waitForClose(ms) {
    if (exited) return Promise.resolve(true);
    let timer;
    return Promise.race([closed.promise.then(()=>true),new Promise(ok=>{timer=setTimeout(ok,ms,false);})])
      .finally(()=>clearTimeout(timer));
  }
  child.once('exit',()=>{
    // close is delayed if a descendant inherited stdout. No traffic belongs to
    // this generation after its direct server exits, even with a valid ID.
    invalidate(failure('STDIO_DISCONNECTED'));
    child.stdin.destroy();child.stdout.destroy();
    if (!windows) killGroup();
    // On Windows an exited parent no longer identifies a tree for taskkill /T.
  });
  child.once('close',()=>{exited=true;invalidate(failure('STDIO_DISCONNECTED'));closed.resolve();});
  child.on('error',()=>shutdown(failure('STDIO_START_FAILED')));
  child.stdin.on('error',()=>shutdown(failure('STDIO_DISCONNECTED')));
  child.stdout.on('error',()=>shutdown(failure('STDIO_DISCONNECTED')));
  child.stdout.on('end',()=>shutdown(failure('STDIO_DISCONNECTED')));
  function send(message) {
    const frame=JSON.stringify(message)+'\n';
    if (Buffer.byteLength(frame)>limit) throw failure('STDIO_FRAME_LIMIT');
    if (child.stdin.writableLength>limit || child.stdin.destroyed || child.stdin.writableEnded) throw failure('STDIO_WRITE_BLOCKED');
    child.stdin.write(frame);
  }
  function cancel(id,meta) {
    if (fault) return;
    try {send({jsonrpc:'2.0',method:'notifications/cancelled',params:{requestId:id,_meta:meta}});}
    catch {shutdown(failure('STDIO_WRITE_BLOCKED'));}
  }
  function receive(bytes) {
    const msg=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes));
    if (!record(msg)||msg.jsonrpc!=='2.0') throw failure('STDIO_INVALID_FRAME');
    if (Object.hasOwn(msg,'id')) {
      if (typeof msg.id!=='string' && !Number.isSafeInteger(msg.id)) throw failure('STDIO_INVALID_FRAME');
      if ('method' in msg) {
        // This plugin offers no host tools, sampling or roots to the server.
        send({jsonrpc:'2.0',id:msg.id,error:{code:-32601,message:'Method not supported'}});
        return;
      }
      if (Object.hasOwn(msg,'result')===Object.hasOwn(msg,'error')) throw failure('STDIO_INVALID_FRAME');
      pending.get(msg.id)?.resolve(msg);
      return;
    }
    if (typeof msg.method!=='string') throw failure('STDIO_INVALID_FRAME');
    const id=msg.params?._meta?.['io.modelcontextprotocol/subscriptionId'];
    const item=pending.get(id);
    if (!item?.onFrame) return; // Unrelated, late or uncorrelated notifications.
    try {item.onFrame(msg.method,msg.params);}
    catch (e) {item.reject(e);cancel(id,item.meta);}
  }
  let parts=[],size=0,windowStart=performance.now(),byteRate=0,frameRate=0;
  child.stdout.on('data',chunk=>{
    if (fault) return;
    try {
      const now=performance.now();
      if (now-windowStart>=1000) {windowStart=now;byteRate=0;frameRate=0;}
      byteRate+=chunk.length;
      if (byteRate>8*1024*1024) throw failure('STDIO_RATE_LIMIT');
      let offset=0;
      while (offset<chunk.length) {
        const end=chunk.indexOf(10,offset);
        const part=chunk.subarray(offset,end<0?chunk.length:end);
        size+=part.length;
        if (size>limit) throw failure('STDIO_FRAME_LIMIT');
        if (part.length) parts.push(part);
        if (end<0) break;
        if (++frameRate>2048) throw failure('STDIO_RATE_LIMIT');
        receive(parts.length===1?parts[0]:Buffer.concat(parts,size));
        parts=[];size=0;offset=end+1;
      }
    } catch (e) {shutdown(e.code?.startsWith('STDIO_')?e:failure('STDIO_INVALID_FRAME'));}
  });
  function exchange(method,params,signal,onFrame) {
    signal.throwIfAborted();
    if (fault) throw fault;
    if (pending.size>=64) throw failure('STDIO_REQUEST_LIMIT');
    const id=++number;
    const settled=Promise.withResolvers();
    const finish=(callback,value)=>{
      if (!pending.delete(id)) return;
      signal.removeEventListener('abort',aborted);
      callback(value);
    };
    const item={onFrame,meta:params._meta,resolve:v=>finish(settled.resolve,v),reject:e=>finish(settled.reject,e)};
    const aborted=()=>{item.reject(signal.reason);cancel(id,item.meta);};
    pending.set(id,item);
    signal.addEventListener('abort',aborted,{once:true});
    try {send({jsonrpc:'2.0',id,method,params});}catch(e){item.reject(e);}
    return settled.promise;
  }
  return {exchange,shutdown,get failed(){return Boolean(fault);}};
}

// The owner shares this instance by saved connection and explicitly closes it
// after the last consumer releases its lease. Starting a generation is lazy.
export function createStdioTransport(launch,{resolveEnv=()=>({}),closeMs=800}={}) {
  const spec=validateStdioLaunch(launch);
  const lifetime=new AbortController();
  let current,opening,closing,startupOwner,waiters=0;
  async function start(signal) {
    // A cancelled one-shot probe must not start a program later when its
    // credential provider finally returns. A second caller can share the
    // attempt, or start a fresh one after an abandoned attempt drains.
    if (startupOwner?.signal.aborted && opening) await abortable(opening.catch(()=>{}),signal);
    waiters++;
    try {
      if (!opening) {
        startupOwner=new AbortController();
        const startup=AbortSignal.any([lifetime.signal,startupOwner.signal,AbortSignal.timeout(10000)]);
        opening=(async()=>{
          if (current?.failed) {await current.shutdown();current=undefined;}
          startup.throwIfAborted();
          if (current) return current;
          let values;
          try {values=await abortable(Promise.resolve().then(()=>resolveEnv(startup)),startup);}
          catch {startup.throwIfAborted();throw failure('STDIO_CREDENTIAL_UNAVAILABLE');}
          startup.throwIfAborted();
          return current=connect(spec,environment(values),closeMs);
        })().finally(()=>{opening=undefined;startupOwner=undefined;});
      }
      return await abortable(opening,signal);
    } finally {
      if (--waiters===0) startupOwner?.abort();
    }
  }
  return {
    async exchange(method,params,signal,onFrame) {
      lifetime.signal.throwIfAborted();
      if (!allowedMethods.has(method)) throw failure('STDIO_UNSUPPORTED_METHOD');
      const active=signal??AbortSignal.timeout(10000);
      active.throwIfAborted();
      const process=await start(active);
      return process.exchange(method,params,active,onFrame);
    },
    close() {
      if (!closing) {
        lifetime.abort(failure('STDIO_CLOSED'));
        closing=(async()=>{
          if(opening)try{await opening;}catch{}
          if(current)await current.shutdown();
        })();
      }
      return closing;
    },
  };
}
