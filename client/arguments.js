function SubscriptionArguments({schema,text,setText,disabled,t}) {
  let data;
  try {data=jsonObject(text,t);}catch{}
  function setValue(path,value){
    const next=structuredClone(data??{}),keys=path.split('.');
    let parent=next;
    for(const key of keys.slice(0,-1)){
      if(!object(parent[key]))parent[key]={};
      parent=parent[key];
    }
    if(value===undefined)delete parent[keys.at(-1)];else parent[keys.at(-1)]=value;
    setText(JSON.stringify(next,null,2));
  }
  return h('div',null,h('div',{className:'fields'},...leaves(schema).map(({path,type,field})=>{
    const value=path.split('.').reduce((o,k)=>o?.[k],data);
    if(type==='array'||type==='null')return null;
    const select=field.enum??(type==='boolean'?[true,false]:null);
    return h('label',{key:path},path,
      select?h('select',{disabled:disabled||!data,value:value===undefined?'':JSON.stringify(value),onChange:e=>setValue(path,e.target.value?JSON.parse(e.target.value):undefined)},
        h('option',{value:''},t('select')),...select.map(v=>h('option',{key:JSON.stringify(v),value:JSON.stringify(v)},String(v)))):
      h('input',{disabled:disabled||!data,type:['integer','number'].includes(type)?'number':'text',value:value??'',onChange:e=>setValue(path,e.target.value===''?undefined:type==='string'?e.target.value:Number(e.target.value))}));
  })),h('details',{className:'editor'},h('summary',null,t('filter')),h('textarea',{'aria-label':t('filter'),rows:3,value:text,disabled,onChange:e=>setText(e.target.value)})));
}
