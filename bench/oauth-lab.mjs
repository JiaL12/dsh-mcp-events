import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

// Optional lab dependency, isolated from the plugin runtime and user profile.
const require = createRequire(resolve(process.argv[2] ?? '.', 'package.json'));
const client = require('@modelcontextprotocol/client');
assert.equal(require(resolve(dirname(require.resolve('@modelcontextprotocol/client')), '../package.json')).version, '2.2.0');
const codes = new Map(), access = new Map(), refresh = new Map();
const counts = { refresh: 0, invalidGrant: 0, codeExchange: 0 };
let issuer;
function issue(grant) {
  const a = randomUUID(), r = randomUUID();
  access.set(a, grant); refresh.set(r, grant);
  return { access_token: a, refresh_token: r, token_type: 'Bearer', scope: 'events.read' };
}
function reply(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, issuer);
  if (url.pathname === '/token' && req.method === 'POST') {
    let body = '';
    for await (const part of req) body += part;
    const p = new URLSearchParams(body), type = p.get('grant_type');
    if (!['authorization_code','refresh_token'].includes(type)) return reply(res, 400, { error: 'unsupported_grant_type' });
    const code = type === 'authorization_code';
    const store = code ? codes : refresh;
    const key = p.get(code ? 'code' : 'refresh_token'), grant = store.get(key);
    counts[code ? 'codeExchange' : 'refresh']++;
    const proof = createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url');
    if (!grant || p.get('client_id') !== 'lab' || p.get('resource') !== grant.resource ||
        (code && (p.get('redirect_uri') !== issuer+'/callback' || proof !== grant.challenge))) {
      counts.invalidGrant++; return reply(res, 400, { error: 'invalid_grant' });
    }
    store.delete(key);
    return reply(res, 200, issue(grant));
  }
  if (url.pathname === '/revoke' && req.method === 'POST') {
    let body='';
    for await (const part of req) body += part;
    const token=new URLSearchParams(body).get('token'), grant=refresh.get(token);
    if (grant) {
      for (const [id,value] of access) if (value===grant) access.delete(id);
      for (const [id,value] of refresh) if (value===grant) refresh.delete(id);
    }
    return reply(res, 200, {});
  }
  const token = req.headers.authorization?.replace(/^Bearer /, ''), grant = access.get(token);
  if (grant && grant.resource === url.href) return reply(res, 200, { account: grant.account });
  return reply(res, 401, {});
});
server.listen(0, '127.0.0.1');
await once(server,'listening');
issuer = 'http://127.0.0.1:'+server.address().port;
const metadata = { issuer, authorization_endpoint:issuer+'/authorize', token_endpoint:issuer+'/token',
  response_types_supported:['code'], code_challenge_methods_supported:['S256'], token_endpoint_auth_methods_supported:['none'] };

function provider(account,path) {
  const resource = issuer+path;
  // Each instance owns one account/resource, just as a real application must scope its storage.
  return { account,resource,redirectUrl:issuer+'/callback',
    clientMetadata:{ redirect_uris:[issuer+'/callback'], token_endpoint_auth_method:'none',scope:'events.read' },
    clientInformation:()=>({issuer,client_id:'lab',token_endpoint_auth_method:'none'}),
    discoveryState:()=>({authorizationServerUrl:issuer,authorizationServerMetadata:metadata,
      resourceMetadata:{resource,authorization_servers:[issuer]}}),
    tokens(){return this.saved;},saveTokens(value){this.saved=value;},
    invalidateCredentials(kind){assert.equal(kind,'tokens');this.saved=undefined;},
    state(){return this.csrf=randomUUID();},
    saveCodeVerifier(v){this.verifier=v;},codeVerifier(){return this.verifier;},
    // Capture an authorization request, without opening a browser. Consent is a separate lab action.
    redirectToAuthorization(url){this.request=url;}
  };
}
const auth = (p, options={})=>client.auth(p,{serverUrl:new URL(p.resource),scope:'events.read',...options});
async function consent(p) {
  const params=p.request.searchParams;
  assert.equal(params.get('state'),p.csrf);
  assert.equal(params.get('resource'),p.resource);
  assert.equal(params.get('code_challenge_method'),'S256');
  const code=randomUUID();
  codes.set(code,{account:p.account,resource:p.resource,challenge:params.get('code_challenge')});
  p.request=undefined;
  assert.equal(await auth(p,{authorizationCode:code,iss:issuer}),'AUTHORIZED');
}
async function signIn(p) {
  assert.equal(await auth(p),'REDIRECT');await consent(p);
}
async function read(p,resource=p.resource) {
  const response=await fetch(resource,{headers:{authorization:'Bearer '+p.saved?.access_token}});
  const data=await response.json();
  return {status:response.status,...data};
}
try {
  const a=provider('alpha','/events/a'), b=provider('beta','/events/a'), c=provider('alpha','/events/b');
  for(const p of [a,b,c]) await signIn(p);
  for(const p of [a,b,c]) assert.deepEqual(await read(p),{status:200,account:p.account});
  const foreignAudienceStatus=(await read(a,c.resource)).status;
  assert.equal(foreignAudienceStatus,401);
  const distinctGrants=new Set([a,b,c].map(p=>p.saved.refresh_token)).size;
  assert.equal(distinctGrants,3);

  // Two simultaneous auth() calls on the same rotating token. The AS consumes it exactly once.
  const before=counts.refresh;
  const competing=await Promise.all([auth(a),auth(a)]);
  const uncoordinated=counts.refresh-before;
  assert.equal(uncoordinated,2);
  assert.deepEqual(competing.slice().sort(),['AUTHORIZED','REDIRECT']);
  const refreshedBefore=counts.refresh;
  // Experimental application-level control, keyed by the isolated provider identity.
  const flights=new WeakMap();
  function joinedRefresh(p) {
    const active=flights.get(p);
    if (active) return active;
    const pending=auth(p).finally(()=>flights.delete(p));
    flights.set(p,pending);
    return pending;
  }
  assert.deepEqual(await Promise.all([joinedRefresh(b),joinedRefresh(b)]),['AUTHORIZED','AUTHORIZED']);
  const coordinated=counts.refresh-refreshedBefore;
  assert.equal(coordinated,1);
  const oldAccess=b.saved.access_token;
  const revoked=await fetch(issuer+'/revoke',{method:'POST',body:new URLSearchParams({token:b.saved.refresh_token})});
  assert.equal(revoked.status,200);await revoked.arrayBuffer();
  const afterRevocation=(await read(b)).status;
  assert.equal(afterRevocation,401);
  const invalidBefore=counts.invalidGrant;
  const next=await auth(b);
  const revokedRefreshInvalidGrant=counts.invalidGrant-invalidBefore;
  assert.equal(next,'REDIRECT');assert.equal(revokedRefreshInvalidGrant,1);assert.equal(b.saved,undefined);
  const unaffectedOtherResourceStatus=(await read(c)).status;
  assert.equal(unaffectedOtherResourceStatus,200);
  await consent(b);
  assert.notEqual(b.saved.access_token,oldAccess);
  const afterConsent=(await read(b)).status;
  assert.equal(afterConsent,200);

  const foreign=provider('alpha','/events/a');
  foreign.saved={...c.saved,issuer:issuer+'/different-issuer'};
  const beforeMismatch=counts.refresh;
  assert.equal(await auth(foreign),'REDIRECT');
  const foreignIssuerRefreshPosts=counts.refresh-beforeMismatch;
  assert.equal(foreignIssuerRefreshPosts,0);
  console.log(JSON.stringify({sdk:'@modelcontextprotocol/client@2.2.0',distinctGrants,
    foreignAudienceStatus,foreignIssuerRefreshPosts,simultaneousCalls:2,
    independentRefreshPosts:uncoordinated,independentOutcomes:competing.slice().sort(),
    joinedRefreshPosts:coordinated,postRevocationStatus:afterRevocation,revokedRefreshInvalidGrant,
    afterRevocation:next,unaffectedOtherResourceStatus,afterExplicitConsentStatus:afterConsent,
    ...counts},null,2));
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
}
