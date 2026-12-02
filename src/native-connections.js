import {eventEndpoint} from './mcp.js';

// Read the manager's volatile configuration on demand. Never resolve a secret,
// launch a process, unlock a profile or hand the browser the original entries.
export function nativeConnections(ctx) {
  const ref = ctx.get('mcpManager')?.config?.servers;
  if (typeof ref?.get !== 'function') return {available:false,servers:[]};
  const servers = [];
  for (const [name,entry] of Object.entries(ref.get())) {
    if (!/^[a-zA-Z0-9._-]{1,128}$/.test(name)) continue;
    servers.push({name,...importable(entry)});
  }
  return {available:true,servers};
}

function importable(entry) {
  if (!entry?.enabled) return {reason:'disabled'};
  if (entry.transport === 'stdio') return {reason:'stdio'};
  if (entry.oauth != null) return {reason:'oauth'};
  if (entry.transport !== 'streamable-http') return {reason:'unavailable'};
  // An arbitrary path, query, fragment or template can contain a credential.
  // Only share plain MCP endpoints with the native settings renderer.
  if (typeof entry.url !== 'string' || entry.url.includes('${')) return {reason:'endpoint'};
  let endpoint;
  try {
    endpoint = eventEndpoint(entry.url);
    if (!['/mcp','/mcp/','/'].includes(new URL(endpoint).pathname)) return {reason:'endpoint'};
  } catch {return {reason:'endpoint'};}
  const headers = Object.entries(entry.headers ?? {});
  if (!headers.length) return {endpoint};
  if (headers.length === 1 && headers[0][0].toLowerCase() === 'authorization') {
    const match = /^Bearer \$\{credential:([A-Z][A-Z0-9_]{0,95})\}$/.exec(headers[0][1]);
    if (match) return {endpoint,bearerRef:match[1]};
  }
  return {reason:'headers'};
}
