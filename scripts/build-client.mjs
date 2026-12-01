import { readFileSync, writeFileSync } from 'node:fs';
const file = name => new URL('../'+name,import.meta.url);
const wire = readFileSync(file('src/wire.js'),'utf8').replace('export const descriptors','const descriptors');
const shared=readFileSync(file('src/projection.js'),'utf8').replaceAll('export function ','function ');
const selectors=['src/issue.js','src/event-data.js'].map(name=>readFileSync(file(name),'utf8').replace(/^import .*;$/gm,'').replaceAll('export function ','function ')).join('\n');
const client = selectors+'\n'+shared+'\n'+readFileSync(file('client/page.js'),'utf8');
writeFileSync(file('client/index.js'), 'window.__ModuleLoader__.load({id:"dsh-mcp-events",factory(require){\n'+wire+'\n'+client+'\n}});\n');

