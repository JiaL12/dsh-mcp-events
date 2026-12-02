import {catalogUpdates} from './catalog-watch.js';
import manifest from '../package.json' with {type:'json'};
import {readStream} from './stream.js';
import {validOccurrence} from './event-data.js';
export const protocol = '2026-07-28';
export const extension = 'io.modelcontextprotocol/events';
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const maxResponseBytes = 512 * 1024;
const maxPollEvents = 16;

export class McpError extends Error {
  constructor(code, retryMs) {
    super(String(code));
    this.code = code;
    this.retryMs = retryMs;
  }
}

// Only rediscover on an explicit catalog change. Credential revocation must stop delivery.
function catalogChange(error) {
  return (error?.code === -32023 && error.data?.kind === 'event') ||
    (error?.code === -32026 && error.data?.reason === 'schema_changed' &&
      ['inputSchema','payloadSchema'].includes(error.data.feature));
}
export function termination(error) {
  if (!record(error) || !Number.isInteger(error.code) || typeof error.message !== 'string' ||
      (error.data !== undefined && !record(error.data))) throw new McpError('INVALID_TERMINATION');
  return new McpError(catalogChange(error) ? 'EVENT_CATALOG_CHANGED' : 'EVENT_TERMINATED');
}

export function eventEndpoint(value) {
  const url = new URL(value);
  const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) || url.username || url.password || url.hash || url.search || /\/mcp\/.+/i.test(decodeURIComponent(url.pathname))) {
    throw new Error('Use HTTPS or loopback HTTP without URL credentials or fragments');
  }
  return url.href;
}

// Remote event names are wire strings, separate from local route/session IDs.
export function validEventName(name) {
  return typeof name==='string' && name.trim().length>0 && name.length<=256 &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(name);
}

function headerValue(value) {
  const text = String(value);
  if (/^[\x20-\x7e\t]*$/.test(text) && text === text.trim() && !/^=\?base64\?.*\?=$/.test(text)) return text;
  return `=?base64?${Buffer.from(text).toString('base64')}?=`;
}

// Only a chain of properties produces a stable instance path. Other JSON
// Schema applicators still need inspection to reject misplaced annotations.
// Literal data in examples, defaults, enum and const are never subschemas.
const schemaMaps=['$defs','definitions','patternProperties','dependentSchemas','dependencies'];
const schemaSingles=['items','additionalItems','additionalProperties','unevaluatedProperties','unevaluatedItems',
  'contains','propertyNames','not','if','then','else','contentSchema'];
const schemaLists=['oneOf','allOf','anyOf','prefixItems'];
const fieldName=/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
function routingParameters(root) {
  if (!record(root)) throw new McpError('INVALID_EVENT_SCHEMA');
  const found=new Map();
  let nodes=0;
  function visit(schema,path,depth) {
    if (!record(schema)) return;
    if (++nodes>4096 || depth>32) throw new McpError('INVALID_EVENT_SCHEMA');
    if (Object.hasOwn(schema,'x-mcp-header')) {
      const header=schema['x-mcp-header'];
      if (!path?.length || typeof header!=='string' || header.length>80 || !fieldName.test(header) ||
          !['string','integer','boolean'].includes(schema.type) || found.has(header.toLowerCase()))
        throw new McpError('INVALID_EVENT_HEADER');
      found.set(header.toLowerCase(),{path,type:schema.type});
    }
    if(record(schema.properties))for(const [key,child] of Object.entries(schema.properties))
      visit(child,path && [...path,key],depth+1);
    for(const keyword of schemaMaps)
      if(record(schema[keyword]))for(const child of Object.values(schema[keyword]))visit(child,null,depth+1);
    for(const keyword of schemaSingles)visit(schema[keyword],null,depth+1);
    for(const keyword of schemaLists.concat('items'))
      if(Array.isArray(schema[keyword]))for(const child of schema[keyword])visit(child,null,depth+1);
  }
  visit(root,[],0);
  return found;
}

function eventHeaders(descriptor, args) {
  const values = {};
  for (const [header, item] of descriptor.routing) {
    const value = item.path.reduce((value, key) => record(value) && Object.hasOwn(value, key) ? value[key] : undefined, args);
    if (value === undefined || value === null) continue;
    const valid = item.type === 'integer' ? Number.isSafeInteger(value) : typeof value === item.type;
    if (!valid) throw new McpError('INVALID_HEADER_ARGUMENT');
    values[`Mcp-Param-${header}`] = headerValue(value);
  }
  return values;
}

async function boundedText(response) {
  if (!response.body) throw new McpError('MISSING_RESPONSE_BODY');
  const body = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > maxResponseBytes) throw new McpError('RESPONSE_TOO_LARGE');
    body.push(chunk);
  }
  return Buffer.concat(body).toString('utf8');
}

function parseReply(text, type, id) {
  try {
    if (type==='application/json') return JSON.parse(text);
    if (type==='text/event-stream') {
      for (const block of text.replace(/\r\n?/g,'\n').split('\n\n')) {
        const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
        if (!data) continue;
        const message = JSON.parse(data);
        if (message.id === id) return message;
      }
    }
  } catch {
    throw new McpError('INVALID_JSON_RPC_RESPONSE');
  }
  throw new McpError('UNSUPPORTED_RESPONSE_TYPE');
}

export function validateOccurrence(event,name){
  if (!validOccurrence(event,name)) {
    throw new McpError('INVALID_EVENT_OCCURRENCE');
  }
}

export async function resolveCredential(provider,active){
  active.throwIfAborted();
  let onAbort;
  const cancelled = new Promise((_, reject) => {
    onAbort = () => reject(active.reason);
    active.addEventListener('abort', onAbort, {once:true});
  });
  let token;
  try { token = await Promise.race([provider(), cancelled]); }
  finally { active.removeEventListener('abort', onAbort); }
  active.throwIfAborted();
  return token;
}

function httpExchange(endpoint, options) {
  const url = eventEndpoint(endpoint);
  const fetchImpl = options.fetch ?? globalThis.fetch;
  let serial = 0;
  return async function exchange(method, params, active, extra, stream) {
    const id = ++serial;
    const headers = {'content-type': 'application/json', accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': protocol, 'Mcp-Method': method, ...extra};
    if (params.name !== undefined) headers['Mcp-Name'] = headerValue(params.name);
    if (options.token) {
      const token=await resolveCredential(options.token,active);
      if (typeof token !== 'string' || !/^[A-Za-z0-9._~+\/=-]{1,8192}$/.test(token)) throw new McpError('MISSING_OR_INVALID_BEARER');
      headers.authorization = `Bearer ${token}`;
    }
    const response = await fetchImpl(url, {
      method: 'POST', redirect: 'error', signal: active, headers,
      body: JSON.stringify({jsonrpc: '2.0', id, method, params}),
    });
    if ([401,403,429,502,503,504].includes(response.status)) {
      await response.body?.cancel();
      const header = response.headers.get('retry-after');
      const wait = header && /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header ?? '') - Date.now();
      throw new McpError(`HTTP_${response.status}`, Number.isFinite(wait) ? Math.max(0,Math.min(2_147_483_647,wait)) : undefined);
    }
    const contentType=(response.headers.get('content-type')??'').split(';')[0].trim().toLowerCase();
    const answer = stream && response.ok && contentType==='text/event-stream'
      ? await readStream(response,id,stream,McpError)
      : parseReply(await boundedText(response),contentType,id);
    if (!record(answer) || answer.jsonrpc !== '2.0' || answer.id !== id) throw new McpError('UNMATCHED_JSON_RPC_RESPONSE');
    if (!response.ok && !Number.isInteger(answer.error?.code)) throw new McpError(`HTTP_${response.status}`);
    return answer;
  };
}

export function eventsClient(endpoint, options = {}) {
  return protocolClient(httpExchange(endpoint, options),options);
}

// The carrier owns request IDs, correlation, cancellation and framing.
export function protocolClient(exchange, options = {}) {
  const requestTimeout = options.timeoutMs ?? 10_000;
  async function request(method, params, signal, extra = {}, stream) {
    const deadline = stream ? signal : AbortSignal.timeout(requestTimeout);
    const active = signal && !stream ? AbortSignal.any([signal,deadline]) : deadline;
    const metadata = {
      'io.modelcontextprotocol/protocolVersion': protocol,
      'io.modelcontextprotocol/clientInfo': {name:'dsh-mcp-events',version:manifest.version},
      'io.modelcontextprotocol/clientCapabilities': {extensions:{[extension]:{}}},
    };
    const answer = await exchange(method,{...params,_meta:metadata},active,extra,stream);
    if (record(answer.error) && Number.isInteger(answer.error.code))
      throw new McpError(catalogChange(answer.error) ? 'EVENT_CATALOG_CHANGED' : answer.error.code);
    if (!record(answer.result)) throw new McpError('INVALID_JSON_RPC_RESPONSE');
    return answer.result;
  }

  async function capabilities(signal) {
    const reply=await request('server/discover',{},signal);
    const caps=reply.capabilities?.extensions?.[extension];
    if (!record(caps)) throw new McpError('EVENTS_NOT_ADVERTISED');
    return caps;
  }

  async function list(signal,rejected) {
    const catalog = new Map();
    const pages = new Set();
    let cursor;
    for (let page = 0; page < 32; page++) {
      const result = await request('events/list', cursor === undefined ? {} : {cursor}, signal);
      if (result.resultType !== 'complete' || !Array.isArray(result.events)) throw new McpError('INVALID_EVENT_CATALOG');
      for (const event of result.events) {
        if (!record(event) || !validEventName(event.name) || !Array.isArray(event.delivery)) {
          rejected('INVALID_EVENT_DESCRIPTOR');continue;
        }
        if(catalog.size>=256) throw new McpError('CATALOG_SIZE_LIMIT');
        if (catalog.has(event.name)) throw new McpError('DUPLICATE_EVENT_DESCRIPTOR');
        try {
          catalog.set(event.name, {name: event.name, delivery: options.deliveryModes ? event.delivery.filter(mode=>options.deliveryModes.includes(mode)) : event.delivery,inputSchema:event.inputSchema,payloadSchema:event.payloadSchema, routing: routingParameters(event.inputSchema)});
        } catch (error) {
          rejected(error instanceof McpError ? error.code : 'INVALID_EVENT_SCHEMA');
        }
      }
      if (result.nextCursor === undefined) return catalog;
      cursor = result.nextCursor;
      if (typeof cursor !== 'string' || cursor.length > 4096 || pages.has(cursor)) throw new McpError('INVALID_CATALOG_CURSOR');
      pages.add(cursor);
    }
    throw new McpError('CATALOG_PAGE_LIMIT');
  }

  return {
    async discover(signal,rejected=()=>{}) {
      await capabilities(signal);
      return list(signal,rejected);
    },
    async *watchCatalog(signal,rejected=()=>{}) {
      const caps=await capabilities(signal);
      const snapshot=()=>list(AbortSignal.any([signal,AbortSignal.timeout(15000)]),rejected);
      yield await snapshot();
      if (caps.listChanged!==true || signal.aborted) return;
      yield* catalogUpdates({signal,snapshot,request,ackTimeout:requestTimeout});
    },
    subscribe(d,args,delivery,cursor,signal) {
      return request('events/subscribe',{name:d.name,arguments:args,delivery,cursor,maxAgeMs:options.maxAgeMs,ttlMs:3600000},signal,eventHeaders(d,args));
    },
    unsubscribe(d,args,url,signal) {
      return request('events/unsubscribe',{name:d.name,arguments:args,delivery:{mode:'webhook',url}},signal,eventHeaders(d,args));
    },
    async stream(d,args,cursor,signal,commit,notice) {
      const stop=new AbortController();
      let interval=0,timer;
      const arm=ms=>{clearTimeout(timer);timer=setTimeout(()=>stop.abort(new McpError('HEARTBEAT_TIMEOUT')),ms);};
      arm(requestTimeout);
      try {
        await request('events/stream',{name:d.name,arguments:args,cursor,maxAgeMs:options.maxAgeMs,heartbeatMs:15000},
          AbortSignal.any([signal,stop.signal]),eventHeaders(d,args),(method,p)=>{
            if(method==='notifications/events/terminated')throw termination(p.error);
            if(method==='notifications/events/active'){
              if(!Number.isSafeInteger(p.heartbeatMs)||p.heartbeatMs<1||p.heartbeatMs>715827882||typeof p.truncated!=='boolean')throw new McpError('INVALID_STREAM');
              interval=p.heartbeatMs;
            }
            if(!interval)throw new McpError('STREAM_NOT_ACTIVE');
            if(method==='notifications/events/error') notice('UPSTREAM_ERROR');
            else if(['notifications/events/active','notifications/events/heartbeat','notifications/events/event'].includes(method))
              commit({events:method==='notifications/events/event'?[p]:[],cursor:p.cursor,truncated:method==='notifications/events/active'&&p.truncated});
            else throw new McpError('INVALID_STREAM');
            arm(interval*3);
          });
        throw new McpError('STREAM_ENDED');
      } catch(error){if(stop.signal.aborted)throw stop.signal.reason;throw error;}
      finally {clearTimeout(timer);stop.abort();}
    },
    async poll(descriptor, args, cursor, signal) {
      const result = await request('events/poll', {name: descriptor.name, arguments: args, cursor, maxAgeMs:options.maxAgeMs, maxEvents: maxPollEvents}, signal, eventHeaders(descriptor, args));
      result.cursor ??= null;
      const validCursor = result.cursor === null || (typeof result.cursor === 'string' && Buffer.byteLength(result.cursor) <= 128 * 1024);
      if (result.resultType !== 'complete' || !Array.isArray(result.events) || result.events.length > maxPollEvents || !validCursor || typeof result.truncated !== 'boolean' || typeof result.hasMore !== 'boolean' || !Number.isSafeInteger(result.nextPollMs) || result.nextPollMs < 0 || result.nextPollMs > 2_147_483_647) {
        throw new McpError('INVALID_POLL_RESULT');
      }
      for (const event of result.events) validateOccurrence(event,descriptor.name);
      return result;
    },
  };
}
