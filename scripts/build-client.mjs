import { readFileSync, writeFileSync } from 'node:fs';
const file = name => new URL('../'+name,import.meta.url);
const wire = readFileSync(file('src/wire.js'),'utf8').replace('export const descriptors','const descriptors');
const client = readFileSync(file('client/page.js'),'utf8');
writeFileSync(file('client/index.js'), 'window.__ModuleLoader__.load({id:"dsh-mcp-events",factory(require){\n'+wire+'\n'+client+'\n}});\n');

