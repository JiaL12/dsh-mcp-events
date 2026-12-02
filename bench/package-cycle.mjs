// Run via npm run test:upgrade -- <checkout of the previous release>.
import assert from 'node:assert/strict';
import {execFileSync, fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const script=fileURLToPath(import.meta.url);
const route={id:'rc-route',wake:true,sessionId:'test-session',event:'tick',endpoint:'https://example.invalid/mcp'};
const stateModule=profile=>pathToFileURL(join(profile,'node_modules/dsh-mcp-events/src/state.js')).href;
const manifest=path=>JSON.parse(readFileSync(join(path,'package.json'),'utf8'));

if(process.argv[2]==='--writer'){
  const [, , ,profile,dbPath]=process.argv;
  const {openStore}=await import(stateModule(profile));
  const store=openStore(dbPath);
  store.register(route);
  store.accept(route.id,null,'checkpoint',[{key:'in-flight'},{key:'queued'},{key:'filtered',rejection:'condition'}]);
  assert.ok(store.begin(route.id,'in-flight',null,1));
  store.setEnabled(route.id,false);
  process.send(store.held(route.id)[0].message_id);
  setInterval(()=>{},10000); // Parent terminates this process before orderly close.
}else{
  const root=dirname(dirname(script));
  assert.ok(process.argv[2],'Supply a previous version checkout');
  const previous=resolve(process.argv[2]);
  assert.equal(manifest(previous).name,manifest(root).name);
  assert.notEqual(manifest(previous).version,manifest(root).version);
  const lab=mkdtempSync(join(tmpdir(),'dsh-package-cycle-'));
  const profile=join(lab,'profile'), dbPath=join(lab,'private','events.sqlite');
  const npm=(cwd,...args)=>execFileSync(process.execPath,[process.env.npm_execpath,...args],{
    cwd,encoding:'utf8',env:{...process.env,npm_config_cache:join(lab,'cache'),npm_config_audit:'false',
      npm_config_fund:'false',npm_config_update_notifier:'false'},timeout:60000,
  }).trim();
  let writer;
  try{
    mkdirSync(profile);
    writeFileSync(join(profile,'package.json'),JSON.stringify({name:'rc-isolated-profile',private:true}));
    const pack=source=>join(lab,npm(source,'pack','--offline','--ignore-scripts','--silent','--pack-destination',lab));
    const oldPackage=pack(previous), candidate=pack(root);
    const installed=join(profile,'node_modules','dsh-mcp-events');
    const install=pkg=>npm(profile,'install','--offline','--ignore-scripts',pkg);
    install(oldPackage);
    assert.equal(manifest(installed).version,manifest(previous).version);
    writer=fork(script,['--writer',profile,dbPath],{stdio:['ignore','inherit','inherit','ipc']});
    const exit=once(writer,'exit');
    const [message]=await Promise.race([once(writer,'message',{signal:AbortSignal.timeout(20000)}),
      exit.then(()=>{throw Error('Writer exited before durable handoff');})]);
    writer.kill('SIGKILL');
    await exit;
    install(candidate);
    assert.equal(manifest(installed).version,manifest(root).version);
    const {openStore}=await import(stateModule(profile));
    function verify(){
      const db=openStore(dbPath);
      try{
        db.register(route);
        assert.equal(db.subscription(route.id).cursor,'checkpoint');
        assert.equal(db.subscription(route.id).enabled,0);
        assert.deepEqual(db.summary(route.id),{pending:1,dispatching:1,delivered:0,rejected:1});
        assert.deepEqual(db.held(route.id).map(t=>t.message_id),[message]);
      }finally{db.close();}
    }
    verify();
    npm(profile,'uninstall','--ignore-scripts','--offline','dsh-mcp-events');
    assert.ok(!manifest(profile).dependencies?.['dsh-mcp-events']);
    install(candidate);
    verify();
    const db=openStore(dbPath);
    try{
      db.setEnabled(route.id,true);
      assert.equal(db.accept(route.id,'checkpoint','checkpoint',[{key:'in-flight'}]).duplicates,1);
      assert.equal(db.begin(route.id,'queued',null,1),false);
    }finally{db.close();}
    console.log(JSON.stringify({from:manifest(previous).version,to:manifest(installed).version,
      abruptExit:true,cursorRetained:true,heldReceiptRetained:true,pausedAfterReinstall:true,
      replayDuplicates:1,extraWakeAdmitted:false}));
  }finally{if(writer?.exitCode===null&&!writer.signalCode)writer.kill('SIGKILL');rmSync(lab,{recursive:true,force:true,maxRetries:3});}
}
