// The plugin manager lists configuration namespaces that declare a Host settings schema.
const list = description => ({type:'array',inner:{type:'any',meta:{}},meta:{volatile:true,description}});
const schema = {type:'object',meta:{},dict:{
  connections:list('Operator-approved MCP endpoints and bearer references'),
  subscriptions:list('Operator-approved event routes and task templates'),
  historyPayloadLimit:{type:'number',meta:{description:'Projected payloads kept per subscription (0 disables cleanup)'}},
  statePath:{type:'string',meta:{}},maxConcurrent:{type:'number',meta:{}},taskTimeoutMs:{type:'number',meta:{}}
}};
function describe(node) {
  const inner = node.inner && describe(node.inner);
  const dict = node.dict && Object.fromEntries(Object.entries(node.dict).map(([key,child])=>[key,describe(child)]));
  // Schemastery's JSON envelope names children by numeric reference, including array items.
  function toJSON() {
    const refs={};
    function visit(field) {
      const item={type:field.type,meta:{...field.meta}};
      if (field.inner) item.inner=visit(field.inner);
      if (field.dict) item.dict=Object.fromEntries(Object.entries(field.dict).map(([key,v])=>[key,visit(v)]));
      const id=Object.keys(refs).length;refs[id]=item;return id;
    }
    return {uid:visit(node),refs};
  }
  return {...node,inner,dict,toJSON};
}
export const Config = {...describe(schema),
  '~standard':{version:1,vendor:'dsh-mcp-events',validate(raw){
    const value = raw??{};
    if (typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.connections??[]) || !Array.isArray(value.subscriptions??[]))
      return {issues:[{message:'Invalid MCP Events settings'}]};
    return {value:{...value,connections:value.connections??[],subscriptions:value.subscriptions??[]}};
  }}
};

