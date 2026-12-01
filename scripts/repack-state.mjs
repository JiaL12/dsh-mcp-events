// Offline maintenance. Publish a checked database inside a new directory; keep the original.
import {DatabaseSync} from 'node:sqlite';
import {lstatSync,mkdirSync,renameSync,unlinkSync,rmdirSync,statSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';

export function repack(source, destinationDirectory) {
  const input=resolve(source), dir=resolve(destinationDirectory);
  const normalize=p=>process.platform==='win32'?p.toLowerCase():p;
  const info=lstatSync(input);
  if(!info.isFile() || info.nlink!==1 || lstatSync(dir,{throwIfNoEntry:false}) ||
      ['-journal','-wal','-shm'].some(s=>normalize(dir)===normalize(input+s)))
    throw Error('Use a regular queue database and a new destination directory');
  const db=new DatabaseSync(input,{readOnly:true});
  const partial=join(dir,'state.partial'),output=join(dir,'state.sqlite');
  let reserved=false,published=false;
  try {
    if(db.prepare('PRAGMA user_version').get().user_version!==4)
      throw Error('Expected schema version 4');
    const counts="SELECT (SELECT count(*) FROM events) AS events,(SELECT count(*) FROM scheduled) AS members,(SELECT count(*) FROM tasks WHERE held=1) AS held,(SELECT count(*) FROM webhook_receipts) AS deliveries";
    const expected=db.prepare(counts).get();
    // mkdir is the no-overwrite reservation. The empty directory also excludes stale SQLite sidecars.
    mkdirSync(dir,{mode:0o700});reserved=true;
    db.prepare('VACUUM INTO ?').run(partial);
    const packed=new DatabaseSync(partial,{readOnly:true});
    try {
      if(packed.prepare('PRAGMA quick_check').get().quick_check!=='ok' ||
          packed.prepare('PRAGMA foreign_key_check').get() ||
          JSON.stringify(packed.prepare(counts).get())!==JSON.stringify(expected))
        throw Error('Compacted copy failed verification');
    } finally {packed.close();}
    renameSync(partial,output);published=true;
    return {...expected,originalBytes:statSync(input).size,copyBytes:statSync(output).size};
  } finally {
    db.close();
    if(reserved && !published){
      if(lstatSync(partial,{throwIfNoEntry:false}))unlinkSync(partial);
      rmdirSync(dir);
    }
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv.length!==4)throw Error('Usage: node scripts/repack-state.mjs SOURCE NEW-DIRECTORY');
  console.log(JSON.stringify(repack(process.argv[2],process.argv[3])));
}
