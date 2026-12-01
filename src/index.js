import {createHash} from 'node:crypto';
import {realpathSync, statSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {eventEndpoint, eventsClient, McpError} from './mcp.js';
import {openStore} from './state.js';
import {issuePolicy,projectIssue} from './issue.js';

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

function validatedRoutes(config) {
  if (!record(config) || !Array.isArray(config.subscriptions) || config.subscriptions.length > 24) throw new Error('Set subscriptions to an array with at most 24 entries');
  const ids = new Set();
  return config.subscriptions.map(route => {
    if (!record(route) || !validId(route.id) || ids.has(route.id)) throw new Error('Each subscription needs a unique id');
    if (!validId(route.sessionId) || !validId(route.event) || typeof route.wake !== 'boolean') throw new Error('Specify the exact Session, event and wake policy');
    if (!['read-only', 'workspace-write'].includes(route.sandboxMode)) throw new Error('Explicitly authorize read-only or workspace-write');
    if (route.wake && (typeof route.instruction !== 'string' || !route.instruction.trim() || route.instruction.length > 2000)) throw new Error('Automatic wakes require a short operator-authored instruction');
    const args = route.arguments ?? {};
    if (!record(args) || Buffer.byteLength(JSON.stringify(args)) > 8192) throw new Error('Expected bounded JSON subscription arguments');
    if (route.bearerRef !== undefined && (typeof route.bearerRef !== 'string' || !/^[A-Z][A-Z0-9_]{0,95}$/.test(route.bearerRef))) throw new Error('Invalid bearer credential reference');
    if (route.event === 'github.issues' && route.wake && !route.issue) throw new Error('A GitHub Issue wake requires a repository policy');
    const issue = route.issue === undefined ? undefined : issuePolicy(route.issue,args);
    ids.add(route.id);
    return {
      id: route.id, endpoint: eventEndpoint(route.endpoint), event: route.event,
      sessionId: route.sessionId, workspace: localDirectory(route.workspace), sandboxMode: route.sandboxMode,
      wake: route.wake, instruction: route.instruction, args: structuredClone(args), issue, bearerRef:route.bearerRef,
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
  const routes = validatedRoutes(config);
  const store = routes.length ? openStore(config.statePath, routes.map(route => route.workspace)) : undefined;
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

  async function confirm(state, agent, entry) {
    if (nativeDelivery(agent, entry.message_id) !== 'consumed') {
      state.waiting = 'native-consumption';
      return;
    }
    const timer = new AbortController();
    let flushed;
    try {
      flushed = await Promise.race([
        ctx.sessions.flush(agent.session),
        sleep(5000, false, {signal:AbortSignal.any([state.abort.signal,timer.signal]), ref:false}),
      ]);
    } finally { timer.abort(); }
    if (!flushed) {note(state,'persistence-unconfirmed',{key:entry.key});return;}
    store.finish(state.route.id,entry.key,'delivered');
    state.delivered++;
    note(state,'persisted',{key:entry.key,messageId:entry.message_id});
  }

  async function deliver(state) {
    const {route} = state;
    const signal = state.abort.signal;
    signal.throwIfAborted();
    const entry = store.next(route.id);
    if (!entry) return;
    const agent = ctx.agents.get(route.sessionId);
    if (!agent || ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(route.sessionId)) {state.waiting='session-unavailable';return;}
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
      note(state,'native-inbox-removed',{key:entry.key});
      return;
    }
    if (entry.state === 'dispatching' && evidence === 'absent') {
      const retryMs = Math.min(60000, 1000 * 2 ** Math.min(entry.attempts - 1, 6));
      if (Date.now() < store.subscription(route.id).last_wake + retryMs) {state.waiting='delivery-backoff';return;}
    }
    if (entry.state === 'pending') {
      if (route.maxWakes !== undefined && state.delivered >= route.maxWakes) {state.waiting='wake-limit';return;}
      if (Date.now() < store.subscription(route.id).last_wake + route.minimumWakeIntervalMs) {state.waiting='cooldown';return;}
    }
    signal.throwIfAborted();
    store.begin(route.id,entry.key);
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

  async function worker(state) {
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
      try { await deliver(state); }
      catch (error) { if (!signal.aborted) note(state,'delivery-error',{code:errorCode(error)}); }
      if (signal.aborted) break;
      if (Date.now() >= nextPoll && state.status !== 'blocked') {
        try {
          if (!descriptor) {
            const catalog = await client.discover(signal,code => note(state,'catalog-descriptor-rejected',{code}));
            state.catalog = [...catalog.keys()];
            descriptor = catalog.get(route.event);
            if (!descriptor?.delivery.includes('poll')) throw new McpError('POLL_EVENT_UNAVAILABLE');
          }
          const cursor = store.subscription(route.id).cursor;
          const result = await client.poll(descriptor,route.args,cursor,signal);
          signal.throwIfAborted();
          const batch = result.events.map(event => {
            const data = route.issue ? projectIssue(event.data,route.issue) : {};
            return {key:digest(event.eventId),data,rejection:!data ? 'issue-policy' : !route.wake ? 'observe-only' : undefined};
          });
          const resultState = store.accept(route.id,cursor,result.cursor,batch,result.truncated);
          state.polls++;
          if (state.status !== 'polling' || batch.length || result.truncated) note(state,'poll-committed',{...resultState,gap:result.truncated});
          state.status='polling';
          failures=0;
          nextPoll=Date.now()+Math.max(route.pollFloorMs,result.hasMore ? 0 : result.nextPollMs);
          if (resultState.added) continue;
        } catch (error) {
          if (signal.aborted) break;
          const code=errorCode(error);
          note(state,'poll-error',{code});
          if (['HTTP_401','HTTP_403',-32024,-32601,-32602,-32023,-32026,'EVENTS_NOT_ADVERTISED','POLL_EVENT_UNAVAILABLE','INVALID_HEADER_ARGUMENT','MISSING_OR_INVALID_BEARER'].includes(code)) {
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

  function spawnWorker(state) {
    state.abort = new AbortController();
    state.status = 'discovering';
    state.task = worker(state).catch(error => {state.status='blocked';note(state,'worker-error',{code:errorCode(error)});});
  }

  for (const route of routes) {
    const state = {route,status:'cancelled',catalog:[],polls:0,delivered:store.summary(route.id).delivered};
    active.set(route.id,state);
    if (store.subscription(route.id).enabled) spawnWorker(state);
  }

  function status() {
    if (final) return structuredClone(final);
    return structuredClone({disposed:false,subscriptions:[...active.values()].map(state => ({
      id:state.route.id,sessionId:state.route.sessionId,status:state.status,waiting:state.waiting,polls:state.polls,catalog:state.catalog,
      cursor:store.subscription(state.route.id).cursor,gaps:store.subscription(state.route.id).cursor_gaps,
      queue:store.summary(state.route.id),recent:store.history(state.route.id),
    })),audit});
  }

  async function cancel(id) {
    const state=active.get(id);
    if (!state || disposeTask) return false;
    state.status='cancelling';
    store.setEnabled(id,false);
    state.abort?.abort();
    await state.task;
    state.status='cancelled';
    note(state,'cancelled');
    return true;
  }

  async function resume(id) {
    const state=active.get(id);
    if (!state || disposeTask || !['cancelled','blocked'].includes(state.status)) return false;
    state.status='resuming';
    state.abort?.abort();
    await state.task;
    if (disposeTask || state.status !== 'resuming') return false;
    store.setEnabled(id,true);
    spawnWorker(state);
    return true;
  }

  return Object.freeze({status,cancel,resume,dispose() {
    return disposeTask ??= (async () => {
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
}
