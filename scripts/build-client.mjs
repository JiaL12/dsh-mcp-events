import { readFileSync, writeFileSync } from 'node:fs';
const file = name => new URL('../'+name,import.meta.url);
const read = name => readFileSync(file(name),'utf8').replaceAll('\r\n','\n');
const shared = ['src/wire.js','src/issue.js','src/event-data.js','src/projection.js'].map(name=>
  read(name).replace(/^import .*;$/gm,'').replaceAll('export function ','function ').replaceAll('export const ','const '));
const scenarios = 'const scenarioPresets = '+JSON.stringify(JSON.parse(read('demo/scenarios.json')))+';';
const modules = ['client/operator.js','client/arguments.js','client/editor.js','client/history.js','client/manager.js','client/page.js'].map(read);
const source = [...shared,scenarios,...modules].join('\n');
const bundle = 'window.__ModuleLoader__.load({id:"dsh-mcp-events",factory(require){\n'+source+'\n}});\n';
if (process.argv.includes('--check')) {
  if (read('client/index.js') !== bundle) throw Error('Rebuild the Desktop bundle with npm run build:client');
} else {
  writeFileSync(file('client/index.js'), bundle);
}
