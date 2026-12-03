// Kept in the browser bundle by scripts/build-client.mjs.
const codec = (name,parse) => ({mode:'strict',typeSymbol:'dsh-mcp-events#'+name,create:()=>({parse})});
const identifier = codec('Identifier',value=>{
  if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(value)) throw Error('Invalid identifier');
  return value;
});
const noArgument = ['snapshot','overview','targets','hostConnections','diagnostics','chatDrafts'];
function boundedObject(name,limit) {
  return codec(name,value=>{
    if (!value || typeof value!=='object' || Array.isArray(value) || JSON.stringify(value).length>limit)
      throw Error('Invalid or oversized request');
    return value;
  });
}
const draft = boundedObject('Draft',16000);
const simulation = boundedObject('Simulation',256*1024);
const inputs = {validateRoute:draft,validateConnection:draft,history:draft,discardPending:draft,confirmRemoval:draft,receiptTarget:draft,dryRun:simulation};
export const descriptors = [...noArgument,...Object.keys(inputs),'pause','resume','discover','describe','describeRoute',
  'prepareRemoval','reviewRemoval','testConnection','pendingDisposition','watchCatalog','readChatDraft'].map(method=>({
  id:'dsh-mcp-events#mcpEventsControl/'+method, service:'mcpEventsControl',namespace:'mcpEventsControl',method,
  ...(method==='watchCatalog'?{mode:'stream',cancellation:{parameter:'signal'}}:{}),
  invocation:{kind:'direct'},result:codec('Result',value=>value),
  parameters:noArgument.includes(method)?[]:[{name:'id',wire:'id',source:'json',codec:inputs[method]??identifier}],
}));
