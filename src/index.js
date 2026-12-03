import {connectionPool,connectionSpec} from './connections.js';
import {maintainHistory} from './retention.js';
import {schedulePolicy} from './schedule.js';
import {acquire} from './transport.js';
import {webhookConfig} from './webhook.js';
import {wakeMessage,nativeReceipt,originalContract,receiptContract,observe,admissionBlocker} from './lifecycle.js';
import {existsSync, realpathSync, statSync} from 'node:fs';
import {homedir} from 'node:os';
import {verificationRule,artifact} from './tasks.js';
import {mountControls} from './controls.js';
import {chatService,mountChatTools} from './chat.js';
import {nativeTargets} from './targets.js';
import {isAbsolute,join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {eventEndpoint, McpError, validEventName} from './mcp.js';
import {checkStateLocation,openStore} from './state.js';
import {probeError,simulateRoute,supportReport} from './debug.js';
import {nativeConnections} from './native-connections.js';
import {findReceiptTurn} from './receipt-target.js';
import {inspectSchema,projectionPolicy} from './projection.js';
import {issuePolicy} from './issue.js';

export const name = 'dsh-mcp-events';
export const inject = ['agents', 'sessions', 'sandboxPolicy'];
const serviceName = 'dshMcpEvents';
const safeId = /^[a-zA-Z0-9._-]{1,128}$/;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = value => typeof value === 'string' && safeId.test(value);
function errorCode(error) {
  if (/^STDIO_[A-Z_]{1,48}$/.test(error?.code)) return error.code;
  if (error instanceof McpError) return error.code;
  if (error?.code==='ERR_SQLITE_ERROR' && (error.errcode & 255)===13) return 'STORAGE_FULL';
  if (error?.name==='TimeoutError') return 'TIMEOUT';
  return error?.message==='QUEUE_CAPACITY'?'QUEUE_CAPACITY':'LOCAL_OR_TRANSPORT_ERROR';
}

const localDrive=path=>/^[a-z]:[\\/]/i.test(path) && !path.slice(2).includes(':');
function localDirectory(value) {
  if (typeof value !== 'string' || !isAbsolute(value) || value.startsWith('\\\\') || value.includes('\0')) throw new Error('Expected an absolute local workspace directory');
  if(process.platform==='win32' && !localDrive(value))throw Error('Use a local drive path for the workspace');
  const resolved = realpathSync.native(value);
  if(process.platform==='win32' && !localDrive(resolved))throw Error('Workspace must resolve to a local drive');
  if (!statSync(resolved).isDirectory()) throw new Error('Expected a workspace directory');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function boundedInteger(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}

function validatedRoutes(config, connections) {
  if (!record(config) || !Array.isArray(config.subscriptions) || config.subscriptions.length > 24) throw new Error('Set subscriptions to an array with at most 24 entries');
  const hooks=config.subscriptions.filter(r=>r?.webhook).map(r=>webhookConfig(r.webhook));
  for(const field of ['url','port','secretRef']) {
    if(new Set(hooks.map(h=>h[field])).size!==hooks.length)throw Error('Each callback needs a distinct URL, port and signing credential');
  }
  const ids = new Set();
  return config.subscriptions.map(route => {
    if (!record(route) || !validId(route.id) || ids.has(route.id)) throw new Error('Each subscription needs a unique id');
    if (!validEventName(route.event) || typeof route.wake !== 'boolean') throw new Error('Specify the event and wake policy');
    const needsTarget=route.wake || route.sessionId!==undefined || route.workspace!==undefined || route.sandboxMode!==undefined || route.createSession || route.verify;
    if (needsTarget && !validId(route.sessionId)) throw new Error('Specify the exact Session');
    if (needsTarget && !['read-only', 'workspace-write'].includes(route.sandboxMode)) throw new Error('Explicitly authorize read-only or workspace-write');
    if (route.wake && (typeof route.instruction !== 'string' || !route.instruction.trim() || route.instruction.length > 2000)) throw new Error('Automatic wakes require a short operator-authored instruction');
    const source = route.connection ? connections.get(route.connection) : route;
    if (route.stdio!==undefined) throw Error('Select an explicitly authorized stdio connection');
    if (source?.stdio && (route.webhook || route.transport==='webhook')) throw Error('stdio supports Poll and Push');
    if (!source) throw new Error('Unknown connection');
    if (route.createSession !== undefined && typeof route.createSession !== 'boolean') throw new Error('Invalid createSession');
    const verify = verificationRule(route.verify);
    const args = route.arguments ?? {};
    if (!record(args) || Buffer.byteLength(JSON.stringify(args)) > 8192) throw new Error('Expected bounded JSON subscription arguments');
    if (source.bearerRef !== undefined && (typeof source.bearerRef !== 'string' || !/^[A-Z][A-Z0-9_]{0,95}$/.test(source.bearerRef))) throw new Error('Invalid bearer credential reference');
    if (route.event === 'github.issues' && route.wake && !route.issue) throw new Error('A GitHub Issue wake requires a repository policy');
    const issue = route.issue === undefined ? undefined : issuePolicy(route.issue,args);
    const projection = route.projection===undefined?undefined:projectionPolicy(route.projection);
    if (issue && route.event!=='github.issues') throw Error('Issue policy requires github.issues');
    if (!['auto','poll','push','webhook'].includes(route.transport??'auto')) throw Error('Unknown delivery mode');
    if (route.transport==='webhook' && (!route.webhook || !source.bearerRef)) throw Error('Authorize a callback and bearer credential first');
    const fields=projection?Object.keys(projection.fields):issue?['repository','number','action']:[];
    const schedule=schedulePolicy(route.schedule,fields);
    ids.add(route.id);
    return {
      id: route.id, ...(schedule?{schedule}:{}), endpoint: route.connection ? source.endpoint : eventEndpoint(source.endpoint), event: route.event,
      ...(needsTarget?{sessionId:route.sessionId,workspace:localDirectory(route.workspace),sandboxMode:route.sandboxMode}:{}),
      wake: route.wake, instruction: route.instruction, args: structuredClone(args), ...(projection?{projection}:{}), issue, bearerRef:source.bearerRef,
      ...(route.createSession ? {createSession:true} : {}), ...(verify ? {verify} : {}),
      ...(route.maxAgeMs===undefined ? {} : {maxAgeMs:boundedInteger(route.maxAgeMs,'maxAgeMs',0,Number.MAX_SAFE_INTEGER)}),
      maxWakes: route.maxWakes === undefined ? undefined : boundedInteger(route.maxWakes, 'maxWakes', 1, 100),
      minimumWakeIntervalMs: boundedInteger(route.minimumWakeIntervalMs ?? 30_000, 'minimumWakeIntervalMs', 1000, 86_400_000),
      pollFloorMs: boundedInteger(route.pollFloorMs ?? 1000, 'pollFloorMs', 1000, 60_000),
    };
  });
}

export function start(ctx, config, options = {}) {
  const connections = new Map();
  if (!Array.isArray(config.connections ?? []) || (config.connections?.length ?? 0) > 24) throw new Error('Invalid connections');
  function validateConnection(source) {
    if (!validId(source?.id)) throw Error('Invalid connection id');
    const candidate=connectionSpec(source);
    const saved=connections.get(source.id);
    if (saved && (saved.endpoint!==candidate.endpoint || saved.bearerRef!==candidate.bearerRef) &&
      config.subscriptions.some(route=>route.connection===source.id))
      throw Error('This connection is in use; create a new connection for a different endpoint or credential');
    return true;
  }
  for (const source of config.connections ?? []) {
    if (!validId(source?.id)) throw Error('Invalid connection id');
    if (connections.has(source.id)) throw new Error('Duplicate connection ID');
    connections.set(source.id,connectionSpec(source));
  }
  const routes = validatedRoutes(config,connections);
  const poolConnections=connectionPool(async ref=>(await ctx.get('credentials')?.resolve(ref))?.value,options);
  const routeSources=new Map(config.subscriptions.map(r=>[r.id,connections.get(r.connection)]));
  const preferences=new Map(config.subscriptions.map(r=>[r.id,{transport:r.transport??'auto',webhook:r.webhook && webhookConfig(r.webhook)}]));
  const maxConcurrent = boundedInteger(config.maxConcurrent ?? 2,'maxConcurrent',1,8);
  const timeout = boundedInteger(config.taskTimeoutMs ?? 300000,'taskTimeoutMs',1000,86400000);
  const historyLimit=boundedInteger(config.historyPayloadLimit??0,'historyPayloadLimit',0,100000);
  const defaultState = join(process.env.DSH_HOME || join(homedir(),'.dsh'),'storages','dsh-mcp-events','events.sqlite');
  const discoveryAbort = new AbortController();
  const resolving = new Map();
  const file=config.statePath??defaultState;
  const store=(routes.length || (historyLimit && existsSync(file))) ? openStore(file,routes.map(route=>route.workspace)) : undefined;
  let prune;
  try {
    store?.registerAll(routes);
    if (store && historyLimit) prune=store.retention(historyLimit);
  }
  catch (error) {store?.close(); throw error;}
  const active = new Map();
  const audit = [];
  let disposeTask;
  let final;

  function note(state, kind, fields = {}) {
    audit.push({at:new Date().toISOString(),subscription:state.route.id,kind,...fields});
    if (audit.length > 256) audit.shift();
  }

  async function flushSession(state, agent) {
    const timer = new AbortController();
    try {
      return await Promise.race([
        ctx.sessions.flush(agent.session),
        sleep(5000,false,{signal:AbortSignal.any([state.abort.signal,timer.signal]),ref:false}),
      ]);
    } finally {timer.abort();}
  }

  async function resolveSession(state, pendingKey) {
    const {route,abort:{signal}}=state;
    if (ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(route.sessionId)) return;
    const live = ctx.agents.get(route.sessionId);
    if (live) return live.session.header.origin==='subagent' ? undefined : live;
    const controller = ctx.get('sessionController');
    if (!controller) return;
    const found = await controller.resolveAgent(route.sessionId);
    if (signal.aborted) return;
    if (!found.error) {state.activation='restored';note(state,'session-restored');return found.agent;}
    if (found.error.code !== 'session/not-found') throw found.error;
    if (ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(route.sessionId)) return;
    // A native lookup may finish after pause/resume, discard or expiry. Only
    // the original worker and its still-eligible event can create a Session.
    if (!pendingKey || !route.createSession || disposeTask || !store.subscription(route.id)?.enabled ||
      store.next(route.id)?.key!==pendingKey) return;
    await controller.create({sessionId:route.sessionId,cwd:route.workspace});
    if (signal.aborted) return;
    const restored = await controller.resolveAgent(route.sessionId);
    if (signal.aborted) return;
    if (restored.error) throw restored.error;
    state.activation='created';note(state,'session-created');
    return restored.agent;
  }

  async function target(state, pendingKey) {
    if (state.abort.signal.aborted) return;
    const {route} = state;
    if (ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(route.sessionId)) return;
    const live = ctx.agents.get(route.sessionId);
    if (live) return live.session.header.origin==='subagent' ? undefined : live;
    if (state.activationFailures >= 3) {state.waiting='activation-retry-limit';return;}
    if (Date.now() < (state.nextActivation ?? 0)) return;
    state.nextActivation = Date.now() + 3000;
    if (!resolving.has(route.sessionId)) {
      const promise = resolveSession(state,pendingKey).finally(() => resolving.delete(route.sessionId));
      resolving.set(route.sessionId,promise);
    }
    const pending = resolving.get(route.sessionId);
    const deadline = AbortSignal.any([state.abort.signal,AbortSignal.timeout(5000)]);
    let stop;
    try {
      const agent = await Promise.race([pending,new Promise((_,reject) => {
        stop = () => reject(deadline.reason);
        deadline.addEventListener('abort',stop,{once:true});
        if (deadline.aborted) stop();
      })]);
      state.activationFailures=0;
      return agent?.session.id===route.sessionId && agent.session.header.origin!=='subagent' ? agent : undefined;
    } catch (error) {
      if (!state.abort.signal.aborted) {
        state.activationFailures=(state.activationFailures??0)+1;
        state.nextActivation=Date.now()+1000*2**state.activationFailures;
        state.lastError=error?.code==='session/not-found'?'session/not-found':'session-activation-failed';
      }
      throw error;
    } finally { deadline.removeEventListener('abort',stop); }
  }

  const observer = {store,target,flushSession,timeout,note,errorCode};

  function activeClaim(claim) {
    if (active.has(claim.subscription)) return true;
    // A removed route cannot restore or wake a Session. A still-loaded native
    // turn or inbox entry from it continues to count against the host budget.
    const agent=ctx.agents.get(claim.sessionId);
    return agent && (agent.status!=='idle' || nativeReceipt(agent,claim.message_id).delivery==='queued');
  }

  async function deliver(state, entry=store.next(state.route.id)) {
    const {route} = state;
    const signal = state.abort.signal;
    signal.throwIfAborted();
    if (!entry || !store.subscription(route.id).enabled) return;
    const agent = await target(state,entry.state === 'pending' ? entry.key : undefined);
    signal.throwIfAborted();
    if (!agent || ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(route.sessionId)) {state.waiting=state.activationFailures>=3?'activation-retry-limit':'session-unavailable';return;}
    if (agent.session.id !== route.sessionId) {state.waiting='policy-denied';return;}
    let contract = receiptContract;
    if (entry.state === 'dispatching') {
      const receipt = nativeReceipt(agent,entry.message_id);
      if (receipt.delivery !== 'queued' || state.handedOff === entry.message_id) return;
      contract = originalContract(route,entry,receipt.message);
      if (!contract) {state.waiting='unknown-verification-contract';return;}
    }
    if (agent.status !== 'idle') {state.waiting='session-busy';return;}
    const policy = ctx.sandboxPolicy.resolve({session:agent.session});
    if (!agent.session.header.cwd || localDirectory(agent.session.header.cwd) !== route.workspace) {state.waiting='session-directory-mismatch';return;}
    if (!policy.workspaceRoot || localDirectory(policy.workspaceRoot) !== route.workspace) {state.waiting='sandbox-directory-mismatch';return;}
    if (policy.mode !== route.sandboxMode) {
      state.waiting='sandbox-mode-mismatch';
      state.hostMode=['read-only','workspace-write','danger-full-access'].includes(policy.mode)?policy.mode:undefined;
      return;
    }
    if (policy.additionalWritableRoots?.length) {state.waiting='extra-writable-roots';return;}
    if (entry.state === 'pending') {
      const blocker=admissionBlocker(route,store.claims().filter(activeClaim),maxConcurrent);
      if (blocker) {state.waiting=blocker;return;}
      if (Date.now() < store.subscription(route.id).last_wake + route.minimumWakeIntervalMs) {state.waiting='cooldown';return;}
    }
    signal.throwIfAborted();
    const before = entry.state === 'pending' && route.verify ? artifact(route.workspace,route.verify) : {};
    if (before.error) {
      store.finish(route.id,entry.key,'rejected',before.error);
      return;
    }
    state.lastError=undefined;
    if (!store.begin(route.id,entry.key,before.hash,route.maxWakes,contract)) {
      state.waiting=store.next(route.id)?.seq===entry.seq?'wake-limit':'schedule-changed';
      return;
    }
    if(route.schedule?.merge)entry.members=store.members(entry.seq);
    const message = wakeMessage(route,entry,contract);
    const recovered = entry.state==='dispatching';
    ctx.agents.withoutInitiator(() => {
      if (recovered) agent.inbox.remove(message.id);
      agent.followup(message);
    });
    state.handedOff=message.id;
    note(state,'woken',{key:entry.key,sessionId:route.sessionId,messageId:message.id,recovered});
    return true;
  }

  const scheduledSessions=new Set(routes.filter(r=>r.schedule).map(r=>r.sessionId));
  const sharedPool=new Set(routes.map(r=>r.sessionId)).size>maxConcurrent;
  const pool=Symbol('global admission');
  const admitting=new Set(),activating=new Map();

  function candidates(sessionId) {
    const sessions=new Map(),overdueBefore=Date.now()-5000;
    for(const state of active.values()){
      const route=state.route;
      if(sessionId!==pool && route.sessionId!==sessionId)continue;
      if(!state.abort || state.abort.signal.aborted)continue;
      const subscription=store.subscription(route.id);
      if(!subscription.enabled)continue;
      let group=sessions.get(route.sessionId);
      if(!group){
        group={id:route.sessionId,lastWake:0,first:Infinity,entries:[]};sessions.set(group.id,group);
      }
      group.lastWake=Math.max(group.lastWake,subscription.last_wake);
      const entry=store.next(route.id);
      if(!entry)continue;
      group.first=Math.min(group.first,entry.seq);
      const since=Math.max(Date.parse(entry.received_at),subscription.last_wake);
      group.entries.push({state,entry,overdue:since<=overdueBefore?since:Infinity});
    }
    // Session service order survives restart; route priorities apply inside a Session.
    const groups=[...sessions.values()].filter(g=>g.entries.length)
      .sort((a,b)=>a.lastWake-b.lastWake || a.first-b.first);
    for(const group of groups)group.entries.sort((a,b)=>
      a.overdue-b.overdue || b.entry.priority-a.entry.priority || a.entry.seq-b.entry.seq);
    return groups;
  }

  async function dispatchSession(sessionId) {
    const scope=sharedPool?pool:sessionId;
    if(admitting.has(scope))return;
    admitting.add(scope);
    try {
      const groups=candidates(scope);
      // Reconcile a queued handoff before offering free slots to fresh work.
      for(const phase of ['dispatching','pending']){
        for(const group of groups){
          if(activating.has(group.id))continue;
          for(const {state,entry} of group.entries){
            if(entry.state!==phase || state.abort.signal.aborted || !store.subscription(state.route.id).enabled)continue;
            if(sharedPool && !ctx.agents.get(group.id)){
              // Cold loads may take seconds. Do not park every other ready Session
              // behind one activation, or create new Sessions while all slots are held.
              if(state.activationFailures>=3 || Date.now()<(state.nextActivation??0))continue;
              if(phase==='pending' && activating.size>=maxConcurrent){state.waiting='activation-pending';continue;}
              const blocker=phase==='pending' && admissionBlocker(state.route,store.claims().filter(activeClaim),maxConcurrent);
              if(blocker){state.waiting=blocker;continue;}
              const signal=state.abort.signal;
              const pending=deliver(state,entry).catch(error=>{
                if(!signal.aborted){state.lastError=errorCode(error);note(state,'delivery-error',{code:state.lastError});}
              }).finally(()=>activating.delete(group.id));
              activating.set(group.id,pending);
              break;
            }
            try {
              if(await deliver(state,entry))break;
            } catch(error) {
              if(!state.abort.signal.aborted){state.lastError=errorCode(error);note(state,'delivery-error',{code:state.lastError});}
            }
          }
        }
      }
    } finally {admitting.delete(scope);}
  }

  async function worker(state,paused) {
    const {route} = state;
    const signal = state.abort.signal;
    const secret=async ref=>(await ctx.get('credentials')?.resolve(ref))?.value ?? process.env[ref];
    async function tasks() {
      while(!signal.aborted){
        state.waiting=undefined;
        try{await observe(state,observer);if(!paused && !sharedPool){if(scheduledSessions.has(route.sessionId))await dispatchSession(route.sessionId);else await deliver(state);}}
        catch(error){if(!signal.aborted){state.lastError=errorCode(error);note(state,'delivery-error',{code:state.lastError});}}
        if(paused && !store.held(route.id).length)return;
        try{await sleep(250,undefined,{signal});}catch{return;}
      }
    }
    if(paused)return tasks();
    const lease=await poolConnections.lease({...routeSources.get(route.id),...route});
    try {await Promise.all([tasks(),acquire(state,{client:lease.client,secret,preference:preferences.get(route.id),store,note,errorCode})]);}
    finally {await lease.release();}
  }

  function spawnWorker(state,paused=false) {
    state.abort = new AbortController();
    state.status = paused?'cancelled':'discovering';
    state.task = worker(state,paused).catch(error => {state.status='blocked';note(state,'worker-error',{code:errorCode(error)});});
  }

  for (const route of routes) {
    const state = {route,status:'cancelled',catalog:[],polls:0};
    active.set(route.id,state);
    if (store.subscription(route.id).enabled) spawnWorker(state);
    else if (store.held(route.id).length) spawnWorker(state,true);
  }

  // Only one sweep per service tick when routes compete for a global budget.
  // Per-route workers still observe native completion and manage their own transport.
  async function runPool() {
    const signal=discoveryAbort.signal;
    while(!signal.aborted){
      try {await dispatchSession(pool);}
      catch(error){note({route:{id:'*'}},'pool-error',{code:errorCode(error)});}
      try {await sleep(250,undefined,{signal});} catch {return;}
    }
  }
  const poolTask=sharedPool && runPool();

  const stopMaintenance=prune && maintainHistory(store.nextHistoryRoute,prune,(id,kind,fields)=>note({route:{id}},kind,fields));

  function status(includeHistory=true) {
    if (final) return structuredClone(final);
    return structuredClone({disposed:false,subscriptions:[...active.values()].map(state => ({
      id:state.route.id,sessionId:state.route.sessionId,activation:state.activation,transport:state.transport,availableModes:state.availableModes,possibleGaps:store.possibleGaps(state.route.id),status:state.status,lastError:state.pollError??state.lastError,waiting:state.waiting,polls:state.polls,catalog:state.catalog,
      cursor:store.subscription(state.route.id).cursor,gaps:store.subscription(state.route.id).cursor_gaps,
      ...(state.waiting==='sandbox-mode-mismatch'&&state.hostMode?{hostMode:state.hostMode}:{}),
      queue:store.summary(state.route.id),...(includeHistory?{recent:store.history(state.route.id)}:{}),
    })),audit});
  }

  async function cancel(id) {
    const state=active.get(id);
    if (!state || disposeTask) return false;
    if (state.status==='cancelled') return true;
    state.status='cancelling';
    store.setEnabled(id,false);
    state.abort?.abort();
    await state.task;
    if (disposeTask || state.status!=='cancelling') return false;
    state.status='cancelled';
    if(store.held(id).length) spawnWorker(state,true);
    note(state,'cancelled');
    return true;
  }

  async function resume(id) {
    const state=active.get(id);
    if (!state || disposeTask || !['cancelled','blocked'].includes(state.status)) return false;
    state.status='resuming';
    state.activationFailures=0;state.nextActivation=0;
    state.abort?.abort();
    await state.task;
    if (disposeTask || state.status !== 'resuming') return false;
    // Keep the durable queue paused until the upstream accepts the exact route.
    store.setEnabled(id,false);
    state.reauthorizing=true;
    spawnWorker(state);
    return true;
  }
  async function prepareRemoval(id) {
    const state=active.get(id);
    if (!state || disposeTask) throw Error('Unknown or inactive subscription');
    if (store.hasWork(id)) throw Error('Finish pending and held tasks before removing this subscription');
    if (!await cancel(id)) throw Error('Subscription changed; refresh before removing it');
    if (store.hasWork(id)) throw Error('Finish pending and held tasks before removing this subscription');
    return true;
  }
  function reviewRemoval(id){
    if(disposeTask||!active.has(id))throw Error('Unknown or inactive subscription');
    return store.reviewRemoval(id);
  }
  async function confirmRemoval({id,token}){
    const view=reviewRemoval(id);
    if(view.blocked)throw Error('removalHeld');
    if(view.token!==token||!await cancel(id))throw Error('removalChanged');
    store.settleRemoval(id,token);
    return true;
  }

  function catalogClient(source) {
    if (!source || disposeTask) throw Error('Unknown or inactive connection');
    return poolConnections.lease(source);
  }
  function publicCatalog(catalog) {
    return [...catalog.values()].filter(item=>item.delivery.some(m=>['poll','push','webhook'].includes(m))).map(({name,delivery,inputSchema,payloadSchema})=>{
      let unsupported;
      try{inspectSchema(inputSchema);inspectSchema(payloadSchema);}catch(error){unsupported=error.message;}
      const modes=delivery.filter(m=>['poll','push','webhook'].includes(m));
      return unsupported?{name,delivery:modes,unsupported}:{name,delivery:modes,inputSchema,payloadSchema};
    });
  }
  async function describeSource(source) {
    const signal=AbortSignal.any([discoveryAbort.signal,AbortSignal.timeout(15000)]);
    const lease=await catalogClient(source);
    try {return publicCatalog(await lease.client.discover(signal));}
    finally {await lease.release();}
  }
  let catalogWatches=0;
  async function* watchCatalog(id,signal) {
    if (catalogWatches>=4) throw Error('Too many open catalog views');
    let lease;
    const active=signal?AbortSignal.any([signal,discoveryAbort.signal]):discoveryAbort.signal;
    catalogWatches++;
    try {
      lease=await catalogClient(connections.get(id));
      for await (const catalog of lease.client.watchCatalog(active)) yield publicCatalog(catalog);
    } finally {catalogWatches--;await lease?.release();}
  }
  function describe(id) {return describeSource(connections.get(id));}
  function describeRoute(id) {return describeSource(routeSources.get(id)??active.get(id)?.route);}
  async function discover(id){return (await describe(id)).map(item=>item.name);
  }
  const probes=new Map();
  async function testConnection(id) {
    if (!connections.has(id) || disposeTask) throw Error('Unknown or inactive connection');
    const start=performance.now();
    // Only the most recently started probe owns this connection's report.
    const probe={state:'testing'};
    probes.set(id,probe);
    let catalog;
    try {catalog=await describe(id);}
    catch(error) {
      const failure=probeError(error);
      Object.assign(probe,{state:'failed',error:failure.code,elapsedMs:Math.round(performance.now()-start)});
      throw failure;
    }
    const result={elapsedMs:Math.round(performance.now()-start),events:catalog.length,
      modes:[...new Set(catalog.flatMap(item=>item.delivery??[]))]};
    Object.assign(probe,{state:'connected',...result});
    return result;
  }
  function history(query) {
    if (disposeTask || !active.has(query?.id)) throw Error('Unknown or inactive subscription');
    return store.historyPage(query,discoveryAbort.signal);
  }
  function overview() {
    return status(false).subscriptions.map(({cursor,...row})=>({...row,checkpoint:Boolean(cursor)}));
  }
  function draftRoutes(route) {
    return validatedRoutes({subscriptions:[...config.subscriptions.filter(r=>r.id!==route.id),route]},connections);
  }
  function dryRun(request) {
    if (disposeTask) throw Error('Plugin stopped');
    const all=draftRoutes(request.route);
    checkStateLocation(file,all.map(route=>route.workspace));
    return simulateRoute(all.at(-1),{transport:request.route.transport??'auto',webhook:request.route.webhook},
      request.descriptor,request);
  }
  function pausedStore(id) {
    if (disposeTask || !['cancelled','blocked'].includes(active.get(id)?.status) || store.subscription(id)?.enabled)
      throw Error('Pause the subscription before reviewing or discarding pending work');
    return store;
  }
  async function receiptTarget({id,seq}) {
    if(disposeTask || !active.has(id) || !Number.isSafeInteger(seq) || seq<=0) return null;
    const binding=store.receiptTarget(id,seq);
    if(!binding) return null;
    return findReceiptTurn(ctx,binding,localDirectory,discoveryAbort.signal);
  }
  function validateRoute(route) {
    const all=draftRoutes(route);
    const last=all.at(-1);
    if (!store && !existsSync(file)) {
      checkStateLocation(file,all.map(r=>r.workspace));return true;
    }
    const candidate=store??openStore(file,all.map(r=>r.workspace));
    try {candidate.check(last); } finally {if(!store)candidate.close();}
    return true;
  }
  const targets=()=>nativeTargets(ctx,discoveryAbort.signal);
  const chat=chatService({connections,overview,describe,dryRun,validateRoute,targets});
  return Object.freeze({chat,status,cancel,resume,discover,describe,validateRoute,validateConnection,
    testConnection,watchCatalog,describeRoute,prepareRemoval,reviewRemoval,confirmRemoval,history,overview,dryRun,receiptTarget,
    diagnostics:()=>supportReport(overview(),[...connections.keys()].map(id=>probes.get(id))),hostConnections:()=>nativeConnections(ctx),
    pendingDisposition:id=>pausedStore(id).pendingDisposition(id),
    discardPending:request=>pausedStore(request.id).discardPending(request),
    targets,dispose() {
    return disposeTask ??= (async () => {
      stopMaintenance?.();
      discoveryAbort.abort();
      for (const state of active.values()) state.abort?.abort();
      await Promise.all([...active.values()].map(state => state.task));
      try {
        await Promise.all([poolConnections.close(),poolTask,...activating.values()]);
        final={...status(),disposed:true};
      }
      finally { store?.close(); }
    })();
  }});
}

export function apply(ctx, config) {
  const controller=start(ctx,config);
  ctx.effect(() => () => controller.dispose(),'dsh-mcp-events.workers');
  ctx.provide(serviceName,controller);
  mountControls(ctx,controller);
  mountChatTools(ctx,controller.chat);
}
export {Config} from './config.js';
