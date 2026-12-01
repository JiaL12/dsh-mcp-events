// This local Poll adapter exposes the immutable result of one completed experiment.
import {createServer} from 'node:http';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {extension,protocol} from '../src/mcp.js';
const resultFile=process.argv[2];
const monitor=process.argv[3]==='monitor';
const name=monitor?'monitor.alert':'research.experiment.completed';
const filter=monitor?'environment':'project';
const inputSchema={type:'object',properties:{[filter]:{type:'string'}},required:[filter],additionalProperties:false};
const payloadSchema=monitor?{type:'object',properties:{environment:{type:'string'},host:{type:'string'},cpu:{type:'object',properties:{percent:{type:'number',minimum:0,maximum:100}},required:['percent']}},required:['environment','host','cpu']}:{type:'object',properties:{project:{type:'string'},run:{type:'string'},metrics:{type:'object',properties:{rmse:{type:'number'},samples:{type:'integer'}},required:['rmse','samples']}},required:['project','run','metrics']};
const server=createServer(async(req,res)=>{
  const send=(code,body)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(body));};
  if(req.url!=='/mcp'||req.method!=='POST')return send(404,{});
  try{
    let raw='';for await(const part of req){raw+=part;if(raw.length>16384)return send(413,{});}
    const {id,method,params}=JSON.parse(raw);
    if(req.headers['mcp-protocol-version']!==protocol)return send(400,{});
    const ok=value=>send(200,{jsonrpc:'2.0',id,result:{resultType:'complete',...value}});
    if(method==='server/discover')return ok({serverInfo:{name:'experiment-results',version:'1'},capabilities:{extensions:{[extension]:{}}}});
    if(method==='events/list')return ok({events:[{name,inputSchema,payloadSchema,delivery:['poll']}]});
    if(method!=='events/poll'||params.name!==name||typeof params.arguments?.[filter]!=='string')return send(400,{jsonrpc:'2.0',id,error:{code:-32602,message:'Invalid request'}});
    let events=[],cursor=params.cursor??'empty';
    if(existsSync(resultFile)){
      const bytes=readFileSync(resultFile),record=JSON.parse(bytes),key=createHash('sha256').update(bytes).digest('hex');
      if(params.cursor!==null&&params.cursor!==key&&record.data[filter]===params.arguments[filter])
        events=[{name,eventId:key,timestamp:record.timestamp,data:record.data,cursor:key}];
      cursor=key;
    }
    ok({events,cursor,hasMore:false,truncated:false,nextPollMs:1000});
  }catch{send(400,{});}
});
server.listen(0,'127.0.0.1',()=>console.log(server.address().port));

