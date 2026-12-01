import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {runFault} from '../bench/faults.mjs';

const checkout=fileURLToPath(new URL('../',import.meta.url));
for(const scenario of ['after-queued-inbox','abort-settle']){
  test('persistent batch recovery: '+scenario,async t=>{
    const parent=realpathSync(tmpdir()),root=mkdtempSync(join(parent,'dsh-fault-regression-'));
    t.after(()=>{
      // The runner owns exactly this newly created child of the temp directory.
      assert.equal(dirname(realpathSync(root)),parent);
      rmSync(root,{recursive:true,force:true});
    });
    const result=await runFault(checkout,root,scenario);
    assert.equal(result.completed,7);
    assert.equal(result.wakes,2);
    assert.equal(result.filtered,1);
    assert.equal(result.pluginLost,0);
    assert.equal(result.repeatedHandoffs,scenario==='after-queued-inbox'?1:0);
    assert.equal(result.duplicateWakes,0);
  });
}
