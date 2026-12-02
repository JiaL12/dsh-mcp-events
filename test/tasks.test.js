import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,mkdirSync,realpathSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ending,artifact,verificationRule} from '../src/tasks.js';
import {Config} from '../src/config.js';

const msg=id=>({type:'user/message',data:{id,source:{kind:'dsh-mcp-events'}}});
const turn=(type,turn,kind)=>({type,data:{turn,reason:{kind}}});
test('turn result belongs to the exact consumed message, independently of later success',()=>{
  const events=[turn('turn/start',1),turn('step/start',1),msg('a'),turn('turn/end',1,'aborted'),
    turn('turn/start',2),turn('step/start',2),msg('b'),turn('turn/end',2,'completed')];
  assert.deepEqual(ending(events,'a'),{task:'failed',reason:'aborted'});
  assert.equal(ending(events,'b').task,'completed');
  assert.equal(ending(events,'other'),undefined);
  assert.equal(ending([turn('turn/start',3),msg('a'),turn('turn/end',3,'completed')],'a').task,'failed');
});
test('file verification binds physical path, bounded bytes and literal',()=>{
  const root=mkdtempSync(join(realpathSync.native(tmpdir()),'event-check-')), work=join(root,'work');
  mkdirSync(work);const rule=verificationRule({file:'report.md',contains:'CASE-35'});
  assert.equal(artifact(work,rule).hash,'absent');
  writeFileSync(join(work,rule.file),'CASE-35');const first=artifact(work,rule);assert(first.matches);
  assert.equal(first.hash,artifact(work,rule).hash);
  writeFileSync(join(work,rule.file),'CASE-99');assert.equal(artifact(work,rule).matches,false);
  for(const file of ['../secret','NUL.txt','C:log','a/b','file.'])assert.throws(()=>verificationRule({file,contains:'x'}));
  const alias=join(root,'link');symlinkSync(work,alias,process.platform==='win32'?'junction':'dir');
  assert(artifact(alias,rule).error);
});
test('nested list schema publishes resolvable schemastery refs for the browser settings decoder',()=>{
  const {uid,refs}=Config.dict.connections.toJSON();
  assert.equal(refs[refs[uid].inner].type,'any');
  assert.equal(Config['~standard'].validate({}).value.subscriptions.length,0);
});

