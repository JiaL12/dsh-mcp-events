import test from 'node:test';
import assert from 'node:assert/strict';
import {eventsClient,extension} from '../src/mcp.js';
import manifest from '../package.json' with {type:'json'};

const rpc=(id,result)=>Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...result}});
const descriptor={name:'jobs',routing:new Map()};

test('routing header annotations use HTTP token names only on static property paths',async()=>{
  const field={type:'string','x-mcp-header':'Tenant_Region'};
  const valid={type:'object',properties:{scope:{type:'object',properties:{region:field}}},
    examples:[{'x-mcp-header':'example data'}]};
  const invalid=[{type:'array',items:field},{oneOf:[{properties:{x:field}}]},
    {type:'object',$defs:{unreachable:field}},{properties:{x:field,y:{...field,'x-mcp-header':'tenant_region'}}}];
  const warnings=[];
  const c=eventsClient('http://localhost:1',{fetch:async(_,init)=>{
    const {method,params,id}=JSON.parse(init.body);
    assert.equal(params._meta['io.modelcontextprotocol/clientInfo'].version,manifest.version);
    if(method==='server/discover')return rpc(id,{capabilities:{extensions:{[extension]:{}}}});
    if(method==='events/list')return rpc(id,{events:[valid,...invalid].map((schema,i)=>({name:'event'+i,inputSchema:schema,delivery:['poll']}))});
    assert.equal(init.headers['Mcp-Param-tenant_region'],'=?base64?'+Buffer.from('east coast ').toString('base64')+'?=');
    return rpc(id,{events:[],hasMore:false,truncated:false,nextPollMs:2000});
  }});
  const catalog=await c.discover(undefined,code=>warnings.push(code));
  assert.deepEqual([...catalog.keys()],['event0']);
  assert.deepEqual(warnings,invalid.map(()=>'INVALID_EVENT_HEADER'));
  await c.poll(catalog.get('event0'),{scope:{region:'east coast '}},null);
});

test('Push preserves terminal JSON-RPC errors over SSE including split CRLF and CR-only framing',async()=>{
  for(const eol of ['\r','\n','\r\n']){
    const client=eventsClient('http://localhost:1',{fetch:async(_,init)=>{
      const {id}=JSON.parse(init.body);
      const active={jsonrpc:'2.0',method:'notifications/events/active',params:{heartbeatMs:30000,truncated:false,
        _meta:{'io.modelcontextprotocol/subscriptionId':id}}};
      const denied={jsonrpc:'2.0',id,error:{code:-32024,message:'Forbidden'}};
      const bytes=Buffer.from([active,denied].map(o=>'data: '+JSON.stringify(o)+eol+eol).join(''));
      return new Response(new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close();}}),
        {headers:{'content-type':'text/event-stream; charset=utf-8'}});
    }});
    const frames=[];
    await assert.rejects(client.stream(descriptor,{},null,new AbortController().signal,x=>frames.push(x)),{code:-32024});
    assert.equal(frames.length,1);
  }
});

test('a changed Webhook subscription schema requests rediscovery',async()=>{
  const client=eventsClient('https://example.invalid/mcp',{fetch:async(_,init)=>Response.json({jsonrpc:'2.0',
    id:JSON.parse(init.body).id,error:{code:-32026,message:'Unsupported',data:{reason:'schema_changed',feature:'inputSchema'}}})});
  await assert.rejects(client.subscribe(descriptor,{}, {mode:'webhook'},null),{code:'EVENT_CATALOG_CHANGED'});
});

test('the age bound is optional on every replay request and never changes the subscription key',async()=>{
  for(const maxAgeMs of [undefined,0,300000]){
    const methods=[];
    const client=eventsClient('http://localhost:1',{maxAgeMs,fetch:async(_,init)=>{
      const {method,params,id}=JSON.parse(init.body);methods.push(method);
      assert.equal(Object.hasOwn(params,'maxAgeMs'),method!=='events/unsubscribe' && maxAgeMs!==undefined);
      if(method!=='events/unsubscribe'){
        assert.equal(params.maxAgeMs,maxAgeMs);
        assert.equal(params.cursor,'opaque');
      }
      return rpc(id,{events:[],cursor:'fresh',truncated:true,hasMore:false,nextPollMs:1000});
    }});
    assert.equal((await client.poll(descriptor,{},'opaque')).truncated,true);
    await assert.rejects(client.stream(descriptor,{},'opaque',new AbortController().signal,()=>{}),{code:'STREAM_ENDED'});
    await client.subscribe(descriptor,{}, {mode:'webhook'},'opaque');
    await client.unsubscribe(descriptor,{},'https://example.invalid/hook');
    assert.deepEqual(methods,['events/poll','events/stream','events/subscribe','events/unsubscribe']);
  }
});

test('remote event names survive nested namespaces and non-ASCII header encoding',async()=>{
  const name='jobs/\u5b8c\u6210';
  const client=eventsClient('http://localhost:1',{fetch:async(_,init)=>{
    const {method,id,params}=JSON.parse(init.body);
    if(method==='server/discover')return rpc(id,{capabilities:{extensions:{[extension]:{}}}});
    if(method==='events/list')return rpc(id,{events:[{name:'bad\u0001name',inputSchema:{},delivery:['poll']},
      {name,inputSchema:{type:'object'},delivery:['poll']}]});
    assert.equal(params.name,name);assert.equal(init.headers['Mcp-Name'],'=?base64?'+Buffer.from(name).toString('base64')+'?=');
    return rpc(id,{events:[],hasMore:false,nextPollMs:1000,truncated:false});
  }});
  const excluded=[],catalog=await client.discover(undefined,code=>excluded.push(code));
  assert.deepEqual([...catalog.keys()],[name]);assert.deepEqual(excluded,['INVALID_EVENT_DESCRIPTOR']);
  await client.poll(catalog.get(name),{},null);
});
