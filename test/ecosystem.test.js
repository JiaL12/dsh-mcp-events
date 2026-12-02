import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {nativeConnections} from '../src/native-connections.js';
import {eventsClient,extension} from '../src/mcp.js';
import {selectTransport} from '../src/delivery-mode.js';

test('native import reads enabled HTTP settings without disclosing opaque credentials or launching stdio',()=>{
  const base={enabled:true,transport:'streamable-http',url:'https://source.invalid/mcp',headers:{}};
  const entries={plain:base,template:{...base,headers:{Authorization:'Bearer ${credential:EVENT_TOKEN}'}},
    disabled:{...base,enabled:false},process:{enabled:true,transport:'stdio',command:'OMIT_COMMAND'},
    oauth:{...base,oauth:{credentialKey:'OMIT_PRIVATE_GRANT'}},
    literal:{...base,headers:{Authorization:'Bearer OMIT_TOKEN'}},key:{...base,headers:{'x-key':'OMIT_HEADER'}},
    dynamic:{...base,url:'https://example.invalid/${credential:OMIT_PATH}'},opaque:{...base,url:'https://example.invalid/OMIT_PATH'}};
  const ctx={get(name){assert.equal(name,'mcpManager');return {config:{servers:{get:()=>entries}}};}};
  const view=nativeConnections(ctx);
  assert.equal(view.available,true);
  assert.deepEqual(view.servers.slice(0,2),[{name:'plain',endpoint:base.url},
    {name:'template',endpoint:base.url,bearerRef:'EVENT_TOKEN'}]);
  assert.deepEqual(view.servers.slice(2).map(x=>x.reason),['disabled','stdio','oauth','headers','headers','endpoint','endpoint']);
  assert(!JSON.stringify(view).includes('OMIT'));
  assert.deepEqual(nativeConnections({get(){}}),{available:false,servers:[]});
  assert.equal(selectTransport(['webhook'],{transport:'auto'}),undefined);
  assert.equal(selectTransport(['webhook','push'],{transport:'auto'}),'push');
});

test('live HTTP editor catalog reconciles after acknowledgement, updates a changed schema and closes its stream',async t=>{
  const methods=[],controller=new AbortController(),listening=Promise.withResolvers(),closed=Promise.withResolvers();
  let version=1,subscriptions=0,releases=0,count=0;
  const server=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const {method,params,id}=JSON.parse(Buffer.concat(chunks));
    methods.push(method);
    const reply=value=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({jsonrpc:'2.0',id,result:{resultType:'complete',...value}}));};
    if(method==='server/discover')return reply({capabilities:{extensions:{[extension]:{listChanged:true}}}});
    if(method==='events/list'){
      count++;
      return reply({events:[{name:'alert-v'+version,delivery:['poll'],inputSchema:{type:'object'}}]});
    }
    if(method==='subscriptions/listen'){
      subscriptions++;
      assert.deepEqual(params.notifications,{eventsListChanged:true});
      res.writeHead(200,{'content-type':'text/event-stream'});res.flushHeaders();
      res.on('close',()=>{releases++;closed.resolve();});
      listening.resolve((method,p)=>res.write('data: '+JSON.stringify({jsonrpc:'2.0',method,params:{...p,_meta:{'io.modelcontextprotocol/subscriptionId':id}}})+'\n\n'));
      return;
    }
    res.writeHead(400);res.end();
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{controller.abort();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const c=eventsClient('http://127.0.0.1:'+server.address().port+'/mcp');
  const stream=c.watchCatalog(controller.signal);
  assert.deepEqual([...(await stream.next()).value.keys()],['alert-v1']);
  const afterAck=stream.next(),notify=await listening.promise;
  version=2;
  notify('notifications/subscriptions/acknowledged',{notifications:{eventsListChanged:true}});
  assert.deepEqual([...(await afterAck).value.keys()],['alert-v2']);
  const changed=stream.next();version=3;
  for(let i=0;i<16;i++)notify('notifications/events/list_changed',{});
  assert.deepEqual([...(await changed).value.keys()],['alert-v3']);
  assert.equal(count,3);
  controller.abort();await stream.return();await closed.promise;
  assert.equal(subscriptions,1);assert.equal(releases,1);
  assert.deepEqual(new Set(methods),new Set(['server/discover','events/list','subscriptions/listen']));
});

test('catalog updates respect capability, acknowledgement and authorization boundaries',async()=>{
  for(const mode of ['static','declined','denied','early']){
    const calls=[];
    const c=eventsClient('https://source.invalid/mcp',{fetch:async(_url,init)=>{
      const {id,method}=JSON.parse(init.body);calls.push(method);
      const reply=value=>Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...value}});
      if(method==='server/discover')return reply({capabilities:{extensions:{[extension]:{listChanged:mode!=='static'}}}});
      if(method==='events/list')return reply({events:[]});
      if(mode==='denied')return new Response(null,{status:401});
      const methodName=mode==='early'?'notifications/events/list_changed':'notifications/subscriptions/acknowledged';
      const msg={jsonrpc:'2.0',method:methodName,params:{notifications:{},_meta:{'io.modelcontextprotocol/subscriptionId':id}}};
      return new Response('data: '+JSON.stringify(msg)+'\n\n',{headers:{'content-type':'text/event-stream'}});
    }});
    const it=c.watchCatalog(new AbortController().signal);
    assert.equal((await it.next()).value.size,0);
    if(mode==='denied'||mode==='early')await assert.rejects(it.next(),{code:mode==='denied'?'HTTP_401':'INVALID_CATALOG_NOTIFICATION'});
    else assert.equal((await it.next()).done,true);
    assert.equal(calls.filter(s=>s==='subscriptions/listen').length,mode==='static'?0:1);
  }
});
