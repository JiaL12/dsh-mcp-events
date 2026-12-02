import manifest from '../package.json' with {type:'json'};
import {bindPolicy,inspectSchema,matchesSchema} from './projection.js';
import {selectedData,validOccurrence} from './event-data.js';
import {selectTransport} from './delivery-mode.js';
import {protocol} from './mcp.js';

export function simulateRoute(route, preference, descriptor, request) {
  if (!descriptor || descriptor.name!==route.event || !Array.isArray(descriptor.delivery))
    throw Error('Select a discovered descriptor for this event');
  const transport=selectTransport(descriptor.delivery,preference);
  if (!transport) throw Error('TRANSPORT_UNAVAILABLE');
  inspectSchema(descriptor.inputSchema);
  if (!matchesSchema(descriptor.inputSchema,route.args)) throw Error('invalid-arguments');
  if (route.projection) bindPolicy(descriptor.payloadSchema,route.projection);
  const target={transport,sessionId:route.sessionId,sandboxMode:route.sandboxMode};
  if (!Object.hasOwn(request,'sample')) return {...target,decision:'checked'};
  if (!['data','envelope'].includes(request.format)) throw Error('Invalid sample format');
  if (request.format==='envelope' && !validOccurrence(request.sample,route.event))
    throw Error('INVALID_EVENT_OCCURRENCE');
  const data=request.format==='envelope'?request.sample.data:request.sample;
  if (!data || typeof data!=='object' || Array.isArray(data)) throw Error('Expected an event data object');
  const projected=selectedData(route,descriptor,data);
  return projected.rejection ? {...target,decision:'filtered',reason:projected.rejection} :
    {...target,decision:route.wake?'eligible':'record-only',projected:projected.data};
}

// A support export has a closed vocabulary. New fields added to status(), RPC errors,
// catalog descriptors and receipts are private until deliberately included here.
const phases=new Set(['cancelled','resuming','cancelling','discovering','polling','connected','blocked','backoff']);
const waits=new Set(['activation-retry-limit','session-unavailable','policy-denied','unknown-verification-contract',
  'session-busy','report-in-use','task-in-progress','cooldown','wake-limit','schedule-changed','activation-pending']);
const modes=new Set(['poll','push','webhook']);
function errorCategory(code) {
  if (code==null) return null;
  if (['HTTP_401','HTTP_403','MISSING_OR_INVALID_BEARER',-32024].includes(code)) return 'authorization';
  if (code==='QUEUE_CAPACITY') return 'capacity';
  if (code==='STORAGE_FULL') return 'storage-full';
  if (code==='TIMEOUT'||code==='HEARTBEAT_TIMEOUT') return 'timeout';
  if (typeof code==='string' && /^HTTP_[1-5][0-9]{2}$/.test(code)) return code;
  if (['EVENTS_NOT_ADVERTISED','TRANSPORT_UNAVAILABLE','INVALID_SIGNING_SECRET','EVENT_TERMINATED','EVENT_CATALOG_CHANGED'].includes(code)) return code;
  return 'other';
}
export function supportReport(rows) {
  return {format:1,plugin:manifest.version,protocol,routes:rows.map(row=>({
    phase:phases.has(row.status)?row.status:'other',
    mode:modes.has(row.transport)?row.transport:null,
    waiting:row.waiting ? (waits.has(row.waiting)?row.waiting:'other') : null,
    error:errorCategory(row.lastError),
    checkpoint:!!row.checkpoint,gaps:row.gaps,possibleGaps:row.possibleGaps,
    queue:Object.fromEntries(['pending','dispatching','delivered','rejected'].map(key=>[key,row.queue[key]])),
  }))};
}
