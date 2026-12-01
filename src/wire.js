// Kept in the browser bundle by scripts/build-client.mjs.
const codec = (name,parse) => ({mode:'strict',typeSymbol:'dsh-mcp-events#'+name,create:()=>({parse})});
const identifier = codec('Identifier',value=>{
  if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(value)) throw Error('Invalid identifier');
  return value;
});
export const descriptors = ['snapshot','pause','resume','discover','describe','validateRoute','validateConnection'].map(method=>({
  id:'dsh-mcp-events#mcpEventsControl/'+method, service:'mcpEventsControl',namespace:'mcpEventsControl',method,
  invocation:{kind:'direct'},result:codec('Result',value=>value),
  parameters:method==='snapshot'?[]:[{name:'id',wire:'id',source:'json',codec:method.startsWith('validate')?codec('Draft',v=>{if(!v || typeof v!=='object' || Array.isArray(v) || JSON.stringify(v).length>16000)throw Error('Invalid draft');return v;}):identifier}],
}));

