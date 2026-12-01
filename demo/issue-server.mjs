import {createServer} from 'node:http';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {appendFileSync} from 'node:fs';
import {extension,protocol} from '../src/mcp.js';

const {DEMO_POLL_TOKEN:pollToken,DEMO_AUTHOR_TOKEN:authorToken,DEMO_LOG:log} = process.env;
if (!pollToken || !authorToken || pollToken === authorToken) throw new Error('Set different opaque poll and author tokens');
const records = [];
const name='github.issues';
const repo='demo/issue-repro';
const complete = value => ({resultType:'complete',...value});
const audit = (action,fields={}) => { if(log)appendFileSync(log,JSON.stringify({at:new Date().toISOString(),action,...fields})+'\n'); };
const matches = (header,token) => {
  const actual=Buffer.from(header ?? '');
  const expected=Buffer.from(`Bearer ${token}`);
  return actual.length===expected.length && timingSafeEqual(actual,expected);
};
const write = (res,status,value) => {res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));};
async function body(req) {
  let size=0;
  const chunks=[];
  for await (const chunk of req) {size+=chunk.length;if(size>32_768)throw new Error('fixture body too large');chunks.push(chunk);}
  return JSON.parse(Buffer.concat(chunks));
}
const server=createServer(async (req,res) => {
  try {
    if(req.method!=='POST')return write(res,404,{});
    if(req.url==='/fixtures/issues') {
      if(!matches(req.headers.authorization,authorToken))return write(res,401,{});
      const issue=await body(req);
      const number=records.length+1;
      const timestamp=new Date().toISOString();
      const event={eventId:randomUUID(),name,timestamp,cursor:String(number),data:{event:'issues',action:'opened',repository:repo,number,state:'open',labels:issue.labels,title:issue.title,body:issue.body,url:issue.url,sender:'fixture-author'}};
      records.push(event);
      audit('issue-opened',{eventId:event.eventId,number});
      return write(res,201,{number,eventId:event.eventId});
    }
    if(req.url!=='/mcp')return write(res,404,{});
    if(!matches(req.headers.authorization,pollToken)){audit('authentication-denied');return write(res,401,{});}
    const request=await body(req);
    const {id,params,method}=request;
    const answer=(result)=>write(res,200,{jsonrpc:'2.0',id,result});
    const fail=(status,code)=>write(res,status,{jsonrpc:'2.0',id,error:{code,message:'fixture contract mismatch'}});
    if(req.headers['mcp-protocol-version']!==protocol || req.headers['mcp-method']!==method || params?._meta?.['io.modelcontextprotocol/protocolVersion']!==protocol)return fail(400,-32020);
    if(method==='server/discover')return answer(complete({serverInfo:{name:'issue-fixture',version:'1'},capabilities:{extensions:{[extension]:{}}}}));
    if(method==='events/list')return answer(complete({events:[{name,delivery:['poll'],inputSchema:{type:'object',properties:{repository:{type:'string'},actions:{type:'array',items:{type:'string'}}}},payloadSchema:{type:'object'}}]}));
    if(method!=='events/poll')return fail(404,-32601);
    if(req.headers['mcp-name']!==name || params.name!==name)return fail(400,-32020);
    if(params.arguments?.repository!==repo || params.arguments?.actions?.length!==1 || params.arguments.actions[0]!=='opened')return fail(400,-32602);
    const start=params.cursor===null?records.length:Number(params.cursor);
    if(!Number.isSafeInteger(start) || start<0 || start>records.length)return fail(400,-32602);
    const events=records.slice(start,start+(params.maxEvents ?? 16));
    const stop=start+events.length;
    audit('poll',{cursor:params.cursor,next:String(stop),events:events.map(event=>event.eventId)});
    answer(complete({events,cursor:String(stop),truncated:false,hasMore:stop<records.length,nextPollMs:1000}));
  } catch { if(!res.headersSent)write(res,400,{}); }
});
server.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({port:server.address().port})));
