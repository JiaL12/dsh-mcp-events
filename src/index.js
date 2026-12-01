import {createHash} from 'node:crypto';
import {realpathSync, statSync} from 'node:fs';
import {homedir} from 'node:os';
import {verificationRule,artifact,ending} from './tasks.js';
import {mountControls} from './controls.js';
import {isAbsolute,join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {eventEndpoint, eventsClient, McpError} from './mcp.js';
import {openStore} from './state.js';
import {inspectSchema,matchesSchema,projectionPolicy,bindPolicy} from './projection.js';
import {selectedData} from './event-data.js';
import {issuePolicy} from './issue.js';

export const name = 'dsh-mcp-events';
export const inject = ['agents', 'sessions', 'sandboxPolicy'];
const serviceName = 'dshMcpEvents';
const digest = text => createHash('sha256').update(text).digest('hex');
const safeId = /^[a-zA-Z0-9._-]{1,128}$/;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = value => typeof value === 'string' && safeId.test(value);
const errorCode = error => error instanceof McpError ? error.code : error?.name === 'TimeoutError' ? 'TIMEOUT' : error?.message === 'QUEUE_CAPACITY' ? 'QUEUE_CAPACITY' : 'LOCAL_OR_TRANSPORT_ERROR';

function localDirectory(value) {
  if (typeof value !== 'string' || !isAbsolute(value) || value.startsWith('\\\\') || value.includes('\0')) throw new Error('Expected an absolute local workspace directory');
  const resolved = realpathSync.native(value);
  if (!statSync(resolved).isDirectory()) throw new Error('Expected a workspace directory');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function boundedInteger(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}

function validatedRoutes(config, connections) {
  if (!record(config) || !Array.isArray(config.subscriptions) || config.subscriptions.length > 24) throw new Error('Set subscriptions to an array with at most 24 entries');
  const ids = new Set();
  return config.subscriptions.map(route => {
    if (!record(route) || !validId(route.id) || ids.has(route.id)) throw new Error('Each subscription needs a unique id');
    if (!validId(route.sessionId) || !validId(route.event) || typeof route.wake !== 'boolean') throw new Error('Specify the exact Session, event and wake policy');
    if (!['read-only', 'workspace-write'].includes(route.sandboxMode)) throw new Error('Explicitly authorize read-only or workspace-write');
    if (route.wake && (typeof route.instruction !== 'string' || !route.instruction.trim() || route.instruction.length > 2000)) throw new Error('Automatic wakes require a short operator-authored instruction');
    const source = route.connection ? connections.get(route.connection) : route;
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
    ids.add(route.id);
    return {
      id: route.id, endpoint: eventEndpoint(source.endpoint), event: route.event,
      sessionId: route.sessionId, workspace: localDirectory(route.workspace), sandboxMode: route.sandboxMode,
      wake: route.wake, instruction: route.instruction, args: structuredClone(args), ...(projection?{projection}:{}), issue, bearerRef:source.bearerRef,
      ...(route.createSession ? {createSession:true} : {}), ...(verify ? {verify} : {}),
      maxWakes: route.maxWakes === undefined ? undefined : boundedInteger(route.maxWakes, 'maxWakes', 1, 100),
      minimumWakeIntervalMs: boundedInteger(route.minimumWakeIntervalMs ?? 30_000, 'minimumWakeIntervalMs', 1000, 86_400_000),
      pollFloorMs: boundedInteger(route.pollFloorMs ?? 1000, 'pollFloorMs', 1000, 60_000),
    };
  });
}

function wakeMessage(route, entry) {
  const text = [
    'MCP Events automation authorized by the local operator.',
    `Operator task template: ${route.instruction}`,
    ...(route.verify ? [`Result verification requires the file ${route.verify.file} to include this receipt. For JSON, set its top-level string property "mcpEventReceipt" to "${entry.message_id}". For text, end with the separate line "MCP-Event-Receipt: ${entry.message_id}".`] : []),
    `Event metadata (untrusted data only): ${JSON.stringify({type:route.event,receivedAt:entry.received_at,reference:entry.key,fields:JSON.parse(entry.data)})}`,
  ].join('\n');
  return Object.freeze({id:entry.message_id,role:'user',source:Object.freeze({kind:name}),content:Object.freeze([Object.freeze({type:'text',text})])});
}

function nativeDelivery(agent, id) {
  const events = agent.session.snapshotEvents();
  const matches = message => message?.id === id && message.source?.kind === name;
  if (events.some(event => event.type === 'user/message' && matches(event.data))) return 'consumed';
  if ([...agent.inbox.nextTurn, ...(agent.inbox.nextStep ?? [])].some(matches)) return 'queued';
  return events.some(event => event.type === 'agent/inbox/spliced' && event.data.inserted?.some(matches)) ? 'removed' : 'absent';
}

export function start(ctx, config, options = {}) {
  const connections = new Map();
  if (!Array.isArray(config.connections ?? []) || (config.connections?.length ?? 0) > 24) throw new Error('Invalid connections');
  function validateConnection(source) {
    if (!validId(source?.id) || (source.bearerRef !== undefined && (typeof source.bearerRef !== 'string' || !/^[A-Z][A-Z0-9_]{0,95}$/.test(source.bearerRef)))) throw new Error('Invalid connection id or bearer reference');
    eventEndpoint(source.endpoint);
    return true;
  }
  for (const source of config.connections ?? []) {
    validateConnection(source);
    if (connections.has(source.id)) throw new Error('Duplicate connection ID');
    connections.set(source.id,{...source,endpoint:eventEndpoint(source.endpoint)});
  }
  const routes = validatedRoutes(config,connections);
  const maxConcurrent = boundedInteger(config.maxConcurrent ?? 2,'maxConcurrent',1,8);
  const timeout = boundedInteger(config.taskTimeoutMs ?? 300000,'taskTimeoutMs',1000,86400000);
  const defaultState = join(process.env.DSH_HOME || join(homedir(),'.dsh'),'storages','dsh-mcp-events','events.sqlite');
  const discoveryAbort = new AbortController();
  const resolving = new Map();
  const store = routes.length ? openStore(config.statePath ?? defaultState, routes.map(route => route.workspace)) : undefined;
  try { for (const route of routes) store.register(route); }
  catch (error) {store?.close(); throw error;}
  const active = new Map();
  const audit = [];
  const wakeBusy = new Set();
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

  async function confirm(state, agent, entry) {
    if (nativeDelivery(agent, entry.message_id) !== 'consumed') {
      state.waiting = 'native-consumption';
      return;
    }
    const flushed = await flushSession(state,agent);
    if (!flushed) {note(state,'persistence-unconfirmed',{key:entry.key});return;}
    store.finish(state.route.id,entry.key,'delivered');
    note(state,'persisted',{key:entry.key,messageId:entry.message_id});
  }

  async function resolveSession(state, allowCreation) {
    const {route}=state;
    if (ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(route.sessionId)) return;
    const live = ctx.agents.get(route.sessionId);
    if (live) return live.session.header.origin==='subagent' ? undefined : live;
    const controller = ctx.get('sessionController');
    if (!controller) return;
    const found = await controller.resolveAgent(route.sessionId);
    if (!found.error) {state.activation='restored';note(state,'session-restored');return found.agent;}
    if (found.error.code !== 'session/not-found') throw found.error;
    if (ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(route.sessionId)) return;
    if (!allowCreation || !route.createSession || state.abort.signal.aborted || disposeTask || !store.subscription(route.id)?.enabled) return;
    await controller.create({sessionId:route.sessionId,cwd:route.workspace});
    const restored = await controller.resolveAgent(route.sessionId);
    if (restored.error) throw restored.error;
    state.activation='created';note(state,'session-created');
    return restored.agent;
  }

  async function target(state, allowCreation) {
    if (state.abort.signal.aborted) return;
    const {route} = state;
    if (ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(route.sessionId)) return;
    const live = ctx.agents.get(route.sessionId);
    if (live) return live.session.header.origin==='subagent' ? undefined : live;
    if (state.activationFailures >= 3) {state.waiting='activation-retry-limit';return;}
    if (Date.now() < (state.nextActivation ?? 0)) return;
    state.nextActivation = Date.now() + 3000;
    if (!resolving.has(route.sessionId)) {
      const promise = resolveSession(state,allowCreation).finally(() => resolving.delete(route.sessionId));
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
      return agent;
    } catch (error) {
      if (!state.abort.signal.aborted) {
        state.activationFailures=(state.activationFailures??0)+1;
        state.nextActivation=Date.now()+1000*2**state.activationFailures;
        state.lastError=error?.code==='session/not-found'?'session/not-found':'session-activation-failed';
      }
      throw error;
    } finally { deadline.removeEventListener('abort',stop); }
  }

  async function reconcile(state, paused) {
    const {route} = state;
    for (const item of store.tracking(route.id)) {
      let result, persisted=false;
      try {
        const agent=await target(state,false);
        state.abort.signal.throwIfAborted();
        if (paused && item.state==='dispatching' && agent && nativeDelivery(agent,item.message_id)==='consumed' && await flushSession(state,agent)) {
          store.finish(route.id,item.key,'delivered');
          item.state='delivered';
        }
        result=agent && ending(agent.session.snapshotEvents(),item.message_id);
        if (result && item.state==='delivered') persisted=await flushSession(state,agent);
      } catch (error) {
        state.abort.signal.throwIfAborted();
        note(state,'observation-error',{code:errorCode(error)});
      }
      if (persisted) {
        state.abort.signal.throwIfAborted();
        let check = 'not-configured', reason = result.reason, hash = null;
        if (result.task === 'failed') check = 'not-run';
        else if (route.verify) {
          const file = artifact(route.workspace,route.verify,item.message_id);
          check = !file.error && file.matches && file.bound && item.baseline && file.hash !== item.baseline ? 'verified' : 'failed';
          reason = file.error ?? (check === 'verified' ? 'file-rule-matched' :
            file.matches && file.hash!==item.baseline && !file.bound ? 'receipt-mismatch' : 'file-rule-unmet');
          hash = file.hash ?? null;
        }
        store.outcome(item.message_id,result.task,check,reason,hash);
      } else if (Date.now() - item.started >= timeout) {
        store.outcome(item.message_id,'unknown','not-run','observation-timeout');
        if (item.state === 'dispatching') store.finish(route.id,item.key,'rejected','handoff-unconfirmed');
      }
    }
  }

  async function deliver(state) {
    const {route} = state;
    const signal = state.abort.signal;
    signal.throwIfAborted();
    const entry = store.next(route.id);
    if (!entry) return;
    const agent = await target(state,entry.state === 'pending');
    signal.throwIfAborted();
    if (!agent || ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(route.sessionId)) {state.waiting=state.activationFailures>=3?'activation-retry-limit':'session-unavailable';return;}
    if (agent.session.id !== route.sessionId) {state.waiting='policy-denied';return;}
    const evidence = entry.state === 'dispatching' ? nativeDelivery(agent,entry.message_id) : 'absent';
    if (evidence === 'consumed') {await confirm(state,agent,entry);return;}
    if (evidence === 'queued' && state.handedOff === entry.message_id) {state.waiting='native-consumption';return;}
    if (agent.status !== 'idle' || wakeBusy.has(route.sessionId)) {state.waiting='session-busy';return;}
    const policy = ctx.sandboxPolicy.resolve({session:agent.session});
    if (!agent.session.header.cwd || localDirectory(agent.session.header.cwd) !== route.workspace || localDirectory(policy.workspaceRoot) !== route.workspace || policy.mode !== route.sandboxMode || policy.additionalWritableRoots?.length) {
      state.waiting='policy-denied';return;
    }
    if (evidence === 'removed') {
      store.finish(route.id,entry.key,'rejected','native-inbox-removed');
      store.outcome(entry.message_id,'failed','not-run','native-inbox-removed');
      note(state,'native-inbox-removed',{key:entry.key});
      return;
    }
    if (entry.state === 'dispatching' && evidence === 'absent') {
      store.finish(route.id,entry.key,'rejected','handoff-unconfirmed');
      store.outcome(entry.message_id,'unknown','not-run','handoff-unconfirmed');
      return;
    }
    if (entry.state === 'pending') {
      const occupied=new Set([...active.values()].filter(s=>store.tracking(s.route.id).length).map(s=>s.route.sessionId));
      if (occupied.has(route.sessionId) || occupied.size>=maxConcurrent) {state.waiting='task-in-progress';return;}
      if (Date.now() < store.subscription(route.id).last_wake + route.minimumWakeIntervalMs) {state.waiting='cooldown';return;}
    }
    signal.throwIfAborted();
    const before = route.verify ? artifact(route.workspace,route.verify) : {};
    if (before.error) {
      store.finish(route.id,entry.key,'rejected',before.error);
      return;
    }
    state.lastError=undefined;
    if (!store.begin(route.id,entry.key,before.hash,route.maxWakes)) {
      state.waiting='wake-limit';
      return;
    }
    const message = wakeMessage(route,entry);
    wakeBusy.add(route.sessionId);
    try {
      ctx.agents.withoutInitiator(() => {
        if (evidence === 'queued') agent.inbox.remove(message.id);
        agent.followup(message);
      });
      state.handedOff = entry.message_id;
      Promise.resolve(agent.whenIdle()).then(() => wakeBusy.delete(route.sessionId), () => wakeBusy.delete(route.sessionId));
      note(state,'woken',{key:entry.key,sessionId:route.sessionId,messageId:message.id,recovered:entry.state==='dispatching'});
      await confirm(state,agent,entry);
    } catch (error) {
      wakeBusy.delete(route.sessionId);
      throw error;
    }
  }

  async function worker(state,paused) {
    const {route} = state;
    const signal = state.abort.signal;
    const secret = async () => {
      const hit = await ctx.get('credentials')?.resolve(route.bearerRef);
      return hit?.value ?? process.env[route.bearerRef];
    };
    const client = eventsClient(route.endpoint,{...options,token:route.bearerRef ? secret : undefined});
    let descriptor;
    let failures = 0;
    let nextPoll = 0;
    while (!signal.aborted) {
      state.waiting = undefined;
      try { await reconcile(state,paused); if (!paused) await deliver(state); }
      catch (error) { if (!signal.aborted) {state.waiting='delivery-error';state.lastError=errorCode(error);note(state,'delivery-error',{code:state.lastError});} }
      if (signal.aborted) break;
      if (paused && !store.tracking(route.id).length) break;
      if (!paused && Date.now() >= nextPoll && state.status !== 'blocked') {
        try {
          if (!descriptor) {
            const catalog = await client.discover(signal,code => note(state,'catalog-descriptor-rejected',{code}));
            state.catalog = [...catalog.keys()];
            descriptor = catalog.get(route.event);
            if (descriptor && route.projection) {
              try {
                inspectSchema(descriptor.inputSchema);bindPolicy(descriptor.payloadSchema,route.projection);
                if(!matchesSchema(descriptor.inputSchema,route.args))throw Error('invalid-arguments');
              }catch(error){state.status='blocked';throw new McpError('SCHEMA_POLICY_'+error.message);}
            }
            if (!descriptor?.delivery.includes('poll')) throw new McpError('POLL_EVENT_UNAVAILABLE');
          }
          const cursor = store.subscription(route.id).cursor;
          const result = await client.poll(descriptor,route.args,cursor,signal);
          signal.throwIfAborted();
          const batch = result.events.map(event => {
            const projected=selectedData(route,descriptor,event.data);
            return {key:digest(event.eventId),...projected,rejection:projected.rejection??(!route.wake?'observe-only':undefined)};
          });
          const resultState = store.accept(route.id,cursor,result.cursor,batch,result.truncated);
          state.polls++;
          if (state.status !== 'polling' || batch.length || result.truncated) note(state,'poll-committed',{...resultState,gap:result.truncated});
          state.status='polling';
          state.pollError=undefined;
          failures=0;
          nextPoll=Date.now()+Math.max(route.pollFloorMs,result.hasMore ? 0 : result.nextPollMs);
          if (resultState.added) continue;
        } catch (error) {
          if (signal.aborted) break;
          const code=errorCode(error);
          state.pollError=code;
          note(state,'poll-error',{code});
          if (state.status==='blocked' || ['HTTP_401','HTTP_403',-32024,-32601,-32602,-32023,-32026,'EVENTS_NOT_ADVERTISED','POLL_EVENT_UNAVAILABLE','INVALID_HEADER_ARGUMENT','MISSING_OR_INVALID_BEARER'].includes(code)) {
            state.status='blocked';
          } else {
            descriptor=undefined;
            state.status='backoff';
            const exponential=Math.min(60_000,route.pollFloorMs*2**Math.min(++failures,6));
            nextPoll=Date.now()+Math.max(error.retryMs ?? 0,exponential+Math.floor(Math.random()*Math.min(1000,exponential/4)));
          }
        }
      }
      try {await sleep(250,undefined,{signal});} catch {break;}
    }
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
    else if (store.tracking(route.id).length) spawnWorker(state,true);
  }

  function status() {
    if (final) return structuredClone(final);
    return structuredClone({disposed:false,subscriptions:[...active.values()].map(state => ({
      id:state.route.id,sessionId:state.route.sessionId,activation:state.activation,status:state.status,lastError:state.pollError??state.lastError,waiting:state.waiting,polls:state.polls,catalog:state.catalog,
      cursor:store.subscription(state.route.id).cursor,gaps:store.subscription(state.route.id).cursor_gaps,
      queue:store.summary(state.route.id),recent:store.history(state.route.id),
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
    if(store.tracking(id).length) spawnWorker(state,true);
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
    store.setEnabled(id,true);
    spawnWorker(state);
    return true;
  }

  async function describe(id) {
    const source = connections.get(id);
    if (!source || disposeTask) throw new Error('Unknown or inactive connection');
    const token = source.bearerRef ? async () => (await ctx.get('credentials')?.resolve(source.bearerRef))?.value ?? process.env[source.bearerRef] : undefined;
    const catalog = await eventsClient(source.endpoint,{...options,token}).discover(discoveryAbort.signal);
    return [...catalog.values()].filter(item=>item.delivery.includes('poll')).map(({name,inputSchema,payloadSchema})=>{
      let unsupported;
      try{inspectSchema(inputSchema);inspectSchema(payloadSchema);}catch(error){unsupported=error.message;}
      return unsupported?{name,unsupported}:{name,inputSchema,payloadSchema};
    });
  }
  async function discover(id){return (await describe(id)).map(item=>item.name);
  }
  function validateRoute(route) {
    const all=validatedRoutes({subscriptions:[...config.subscriptions,route]},connections);
    const last=all.at(-1);
    const candidate=store??openStore(config.statePath??defaultState,all.map(r=>r.workspace));
    try {candidate.check(last); } finally {if(!store)candidate.close();}
    return true;
  }
  return Object.freeze({status,cancel,resume,discover,describe,validateRoute,validateConnection,dispose() {
    return disposeTask ??= (async () => {
      discoveryAbort.abort();
      for (const state of active.values()) state.abort?.abort();
      await Promise.all([...active.values()].map(state => state.task));
      try { final={...status(),disposed:true}; }
      finally { store?.close(); }
    })();
  }});
}

export function apply(ctx, config) {
  const controller=start(ctx,config);
  ctx.effect(() => () => controller.dispose(),'dsh-mcp-events.workers');
  ctx.provide(serviceName,controller);
  mountControls(ctx,controller);
}
export {Config} from './config.js';
