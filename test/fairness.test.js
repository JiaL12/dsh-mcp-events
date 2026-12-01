import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {start} from '../src/index.js';
import {extension} from '../src/mcp.js';

test('a backlogged high-priority route yields an eligible Session slot to a waiting lower-priority route',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'dsh-fairness-'));
  const workspace=join(folder,'work');mkdirSync(workspace);
  t.after(()=>rmSync(folder,{force:true,recursive:true}));
  const names=['urgent','routine'];
  const reports=[[],[]],history=[],order=[];
  // Keep admission windows deterministic while native worker ticks remain real.
  let clock=Date.now();
  t.mock.method(Date,'now',()=>clock);
  for(const [i,name] of names.entries()){
    for(let n=0;n<(i===0?12:1);n++)reports[i].push({name,eventId:String(n),timestamp:new Date(clock).toISOString(),data:{}});
  }
  async function fetchRpc(_url,init){
    const {id,method,params}=JSON.parse(init.body);
    let result;
    if(method==='server/discover')result={capabilities:{extensions:{[extension]:{}}}};
    else if(method==='events/list')result={events:names.map(name=>({name,delivery:['poll'],inputSchema:{type:'object'}}))};
    else result={cursor:'end',events:params.cursor?[]:reports[names.indexOf(params.name)],truncated:false,hasMore:false,nextPollMs:60000};
    return Response.json({jsonrpc:'2.0',id,result:{resultType:'complete',...result}});
  }
  const agent={status:'running',inbox:{nextTurn:[]},session:{id:'s',header:{cwd:workspace},snapshotEvents:()=>history},
    followup(m){
      const data=JSON.parse(m.content[0].text.split('Event metadata (untrusted data only): ')[1]);
      const turn=order.push(data.type);
      history.push({type:'turn/start',data:{turn}},{type:'user/message',data:m},{type:'step/start',data:{turn}},
        {type:'turn/end',data:{turn,reason:{kind:'completed'}}});
      clock+=1500; // The next free slot is beyond the 1 s cooldown.
    }};
  const ctx={get:()=>undefined,agents:{get:()=>agent,withoutInitiator:fn=>fn()},sessions:{flush:async()=>true},
    sandboxPolicy:{resolve:()=>({workspaceRoot:workspace,mode:'read-only'})}};
  const subscriptions=names.map((id,i)=>({id,event:id,sessionId:'s',workspace,endpoint:'http://127.0.0.1:1/mcp',
    sandboxMode:'read-only',wake:true,instruction:'Record the event.',minimumWakeIntervalMs:1000,schedule:{priority:i===0?9:0}}));
  const host=start(ctx,{subscriptions,statePath:join(folder,'state.sqlite'),maxConcurrent:1},{fetch:fetchRpc});
  try{
    for(let i=0;i<80 && !host.status().subscriptions.every(s=>s.queue.pending>0);i++)await delay(20);
    assert.deepEqual(host.status().subscriptions.map(s=>s.queue.pending),[12,1]);
    agent.status='idle';
    for(let i=0;i<200 && !order.includes('routine') && order.length<7;i++)await delay(25);
    assert.equal(order[0],'urgent');
    assert.ok(order.indexOf('routine')>=1 && order.indexOf('routine')<=5,'actual admissions: '+order.join(','));
  }finally{await host.dispose();}
});
