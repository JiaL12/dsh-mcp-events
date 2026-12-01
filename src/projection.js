// Shared by the Poll worker and the native preview. A schema never grants field access.
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const scalar = v => ['string','boolean','number'].includes(typeof v) && (typeof v!=='number'||Number.isFinite(v));
const keyOK = k => typeof k==='string' && /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(k) && !Object.hasOwn(Object.prototype,k) && k!=='prototype';
const types=['object','array','string','integer','number','boolean','null'];
const keywords=new Set(['type','properties','required','additionalProperties','items','enum','const','minimum','maximum','minLength','maxLength','minItems','maxItems','title','description','examples','default','$schema','x-mcp-header','$comment','format','readOnly','writeOnly','deprecated']);
function primaryType(s){
  if(!Array.isArray(s.type))return s.type;
  return s.type.length===2 && s.type.includes('null') ? s.type.find(x=>x!=='null') : undefined;
}
export function inspectSchema(root) {
  let count=0;
  function visit(s,depth) {
    if(!object(s)||depth>8||++count>160||!types.includes(primaryType(s))||Object.keys(s).some(k=>!keywords.has(k))) throw Error('unsupported-schema');
    if(s.enum && (!Array.isArray(s.enum)||s.enum.length>100||s.enum.some(v=>!scalar(v)&&v!==null)))throw Error('unsupported-enum');
    if(Object.hasOwn(s,'const')&&!scalar(s.const)&&s.const!==null)throw Error('unsupported-const');
    if(s.required!==undefined&&(!Array.isArray(s.required)||s.required.some(k=>!keyOK(k))))throw Error('invalid-required');
    if(s.additionalProperties!==undefined&&typeof s.additionalProperties!=='boolean')throw Error('unsupported-additional-properties');
    for(const k of ['minimum','maximum','minItems','maxItems','minLength','maxLength'])if(k in s&&(!Number.isFinite(s[k])||(!['minimum','maximum'].includes(k)&&(!Number.isSafeInteger(s[k])||s[k]<0))))throw Error('invalid-bound');
    if(s.properties!==undefined&&!object(s.properties))throw Error('invalid-properties');
    for(const [k,v] of Object.entries(s.properties??{})){if(!keyOK(k))throw Error('unsupported-property');visit(v,depth+1);}
    if(primaryType(s)==='array')visit(s.items,depth+1);
  }
  visit(root,0);
}
export function matchesSchema(s,v) {
  if(s.enum&&!s.enum.includes(v)||Object.hasOwn(s,'const')&&v!==s.const)return false;
  if(v===null && Array.isArray(s.type)&&s.type.includes('null'))return true;
  switch(primaryType(s)){
    case 'object': return object(v)&&(s.required??[]).every(k=>Object.hasOwn(v,k))&&Object.entries(v).every(([k,x])=>keyOK(k)&&(Object.hasOwn(s.properties??{},k)?matchesSchema(s.properties[k],x):s.additionalProperties!==false));
    case 'array': return Array.isArray(v)&&v.length<=(s.maxItems??Infinity)&&v.length>=(s.minItems??0)&&v.every(x=>matchesSchema(s.items,x));
    case 'string': return typeof v==='string'&&[...v].length>=(s.minLength??0)&&[...v].length<=(s.maxLength??Infinity);
    case 'integer': case 'number': return Number.isFinite(v)&&(primaryType(s)!=='integer'||Number.isSafeInteger(v))&&v>=(s.minimum??-Infinity)&&v<=(s.maximum??Infinity);
    case 'null': return v===null;
    default:return primaryType(s)==='boolean'&&typeof v==='boolean';
  }
}
export function leaves(s,prefix=''){
  return Object.entries(s.properties??{}).flatMap(([key,field])=>{
    const path=prefix?prefix+'.'+key:key;
    return primaryType(field)==='object'?leaves(field,path):[{path,type:primaryType(field),field}];
  });
}
export function projectionPolicy(p){
  if(!object(p)||!object(p.fields)||Object.keys(p.fields).length>24||!Array.isArray(p.where??[])||(p.where??[]).length>12)throw Error('invalid-projection');
  const pathOK=x=>typeof x==='string'&&x.split('.').length<=8&&x.split('.').every(keyOK);
  for(const [alias,path] of Object.entries(p.fields))if(!keyOK(alias)||!pathOK(path))throw Error('invalid-field');
  for(const c of p.where??[])if(!object(c)||!pathOK(c.path)||!['eq','gte','lte'].includes(c.op)||!scalar(c.value)||typeof c.value==='string'&&c.value.length>512)throw Error('invalid-filter');
  return {fields:{...p.fields},where:(p.where??[]).map(({path,op,value})=>({path,op,value}))};
}
export function bindPolicy(s,p){
  inspectSchema(s);
  const fields=new Map(leaves(s).map(x=>[x.path,x]));
  for(const path of Object.values(p.fields))if(!fields.has(path)||!['integer','number','boolean','string'].includes(fields.get(path).type))throw Error('unknown-or-nonscalar-field');
  for(const c of p.where){const field=fields.get(c.path);if(!field||!matchesSchema(field.field,c.value)||(c.op!=='eq'&&!['integer','number'].includes(field.type)))throw Error('filter-type-mismatch');}
}
export function project(s,p,data){
  if(!matchesSchema(s,data))return {rejection:'invalid-payload'};
  const get=path=>path.split('.').reduce((v,k)=>object(v)&&Object.hasOwn(v,k)?v[k]:undefined,data);
  for(const c of p.where){const v=get(c.path);if(v==null||!(c.op==='eq'?v===c.value:c.op==='gte'?v>=c.value:v<=c.value))return {rejection:'filtered'};}
  const fields={};
  for(const [alias,path] of Object.entries(p.fields)){const v=get(path);if(v===undefined)continue;if(v===null){fields[alias]=null;continue;}if(!scalar(v)||typeof v==='string'&&(v.length>1024||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)))return {rejection:'unsafe-field'};fields[alias]=v;}
  return JSON.stringify(fields).length<=8192?{data:fields}:{rejection:'projection-too-large'};
}

