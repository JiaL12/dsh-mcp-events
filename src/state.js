import {eventHistory} from './history.js';
import {queueDisposition} from './disposition.js';
import {payloadRetention} from './retention.js';
import {scheduleSchema,scheduler} from './schedule.js';
import {randomUUID} from 'node:crypto';
import {existsSync, lstatSync, mkdirSync, realpathSync} from 'node:fs';
import {dirname, isAbsolute, relative, resolve, sep} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])])) : value;

export function checkStateLocation(file, workspaces) {
  if (!isAbsolute(file) || file.startsWith('\\\\')) throw new Error('State file must be an absolute local path');
  if (process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(file) || file.slice(2).includes(':'))) {
    throw new Error('Use a local drive path for the state file');
  }
  // Resolve the existing ancestry before creating anything in a writable Session.
  let parent = dirname(file);
  while (!existsSync(parent)) {
    const next = dirname(parent);
    if (next === parent) throw new Error('State directory has no accessible local root');
    parent = next;
  }
  const physical = resolve(realpathSync.native(parent), relative(parent, file));
  for (const workspace of workspaces) {
    if (workspace===undefined) continue; // An observation-only subscription has no filesystem authority.
    const path = relative(realpathSync.native(workspace), physical);
    if (!path || (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep))) {
      throw new Error('Keep the state database outside authorized Session workspaces');
    }
  }
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    const info = lstatSync(file + suffix, {throwIfNoEntry:false});
    if (info && (!info.isFile() || info.nlink !== 1)) throw new Error('State files must be regular files with a single link');
  }
}
export function openStore(file, workspaces = []) {
  checkStateLocation(file, workspaces);
  mkdirSync(dirname(file), {recursive:true, mode:0o700});
  const db = new DatabaseSync(file);
  const exec = sql => db.exec(sql);
  const transaction = work => {
    exec('BEGIN IMMEDIATE');
    try { const result = work(); exec('COMMIT'); return result; }
    catch (error) {
      // SQLITE_FULL and some I/O failures can already have rolled back the transaction.
      if (db.isTransaction) exec('ROLLBACK');
      throw error;
    }
  };
  try {
    exec('PRAGMA busy_timeout=800; PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (![0,1,2,3,4,5].includes(version)) throw new Error('Unsupported queue database version');
    transaction(() => {exec(`
      CREATE TABLE IF NOT EXISTS subscriptions (
        id TEXT PRIMARY KEY, config TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
        cursor TEXT, cursor_gaps INTEGER NOT NULL DEFAULT 0, last_wake INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY, subscription TEXT NOT NULL REFERENCES subscriptions(id),
        key TEXT NOT NULL, data TEXT NOT NULL, received_at TEXT NOT NULL, message_id TEXT NOT NULL UNIQUE,
        state TEXT NOT NULL CHECK(state IN ('pending','dispatching','delivered','rejected')),
        attempts INTEGER NOT NULL DEFAULT 0, reason TEXT, UNIQUE(subscription,key)
      );
      CREATE TABLE IF NOT EXISTS transport_checkpoints(subscription TEXT PRIMARY KEY, possible_gaps INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS webhook_receipts (subscription TEXT NOT NULL, id TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(subscription,id));
      CREATE INDEX IF NOT EXISTS webhook_expiry ON webhook_receipts(expires);
      CREATE INDEX IF NOT EXISTS events_wakes ON events(subscription) WHERE attempts>0;
      CREATE INDEX IF NOT EXISTS events_queue ON events(subscription,state,seq);
      CREATE INDEX IF NOT EXISTS events_recent ON events(subscription,seq);
      CREATE TABLE IF NOT EXISTS tasks (
        message_id TEXT PRIMARY KEY REFERENCES events(message_id), started INTEGER NOT NULL,
        baseline TEXT, task TEXT NOT NULL DEFAULT 'tracking', verification TEXT NOT NULL DEFAULT 'pending',
        reason TEXT, hash TEXT
      );
    `);
      exec(scheduleSchema);
      exec(`CREATE TABLE IF NOT EXISTS prior_task_targets (
        message_id TEXT PRIMARY KEY REFERENCES tasks(message_id) ON DELETE CASCADE,
        session_id TEXT NOT NULL, workspace TEXT NOT NULL
      )`);
      if (version < 3) exec(`
        ALTER TABLE tasks ADD COLUMN contract INTEGER CHECK(contract IN (1,2));
        ALTER TABLE tasks ADD COLUMN held INTEGER NOT NULL DEFAULT 0 CHECK(held IN (0,1));
        UPDATE tasks SET held=1 WHERE task='tracking' OR reason='observation-timeout';
        CREATE INDEX tasks_held ON tasks(message_id) WHERE held=1;

      `);
      if(version<4)exec('PRAGMA user_version=4');
    });
  } catch (error) {db.close(); throw error;}

  // These statements use fixed SQL and bound parameters. Reuse them for this
  // connection instead of compiling another statement on each worker tick.
  const statements = new Map();
  function statement(sql) {
    if (!statements.has(sql)) statements.set(sql,db.prepare(sql));
    return statements.get(sql);
  }
  const lookup = statement('SELECT * FROM subscriptions WHERE id=?');
  const insert = statement("INSERT INTO events(subscription,key,data,received_at,message_id,state) VALUES(?,?,?,?,?,?) ON CONFLICT(subscription,key) DO NOTHING");
  const schedule=scheduler(db);
  const policies=new Map();
  const heldTask=statement('SELECT 1 FROM tasks t INDEXED BY tasks_held CROSS JOIN events e USING(message_id) WHERE e.subscription=? AND t.held=1 LIMIT 1');
  const wakeCount=statement('SELECT count(*) AS n FROM events WHERE subscription=? AND attempts>0');
  function hasWork(id) {
    const open=statement("SELECT 1 FROM events WHERE subscription=? AND state IN ('pending','dispatching') LIMIT 1");
    return Boolean(open.get(id) || heldTask.get(id));
  }
  function extendsExhaustedBudget(route,previous,config) {
    if (!Number.isSafeInteger(previous.maxWakes) || !Number.isSafeInteger(route.maxWakes) ||
      route.maxWakes<=previous.maxWakes || route.maxWakes>100) return false;
    if (JSON.stringify(canonical({...previous,maxWakes:route.maxWakes}))!==config) return false;
    const used=wakeCount.get(route.id).n;
    if (used<previous.maxWakes || used>=route.maxWakes || heldTask.get(route.id)) return false;
    const attempted=statement("SELECT 1 FROM events WHERE subscription=? AND (state='dispatching' OR (state='pending' AND attempts>0)) LIMIT 1");
    return !attempted.get(route.id);
  }
  function authorization(route) {
    const config=JSON.stringify(canonical(route));
    const row=lookup.get(route.id);
    if (!row || row.config===config) return {config,row};
    // Only the upstream identity owns the cursor and deduplication namespace.
    const previous=JSON.parse(row.config);
    for (const field of ['endpoint','bearerRef','event','args']) {
      if (JSON.stringify(previous[field])!==JSON.stringify(canonical(route[field])))
        throw Error('Subscription identity changed; use a new id to authorize a different stream');
    }
    const targetKeys=['sessionId','workspace','sandboxMode'];
    const changedTarget=targetKeys.some(k=>previous[k]!==route[k]);
    if (row.enabled) throw Error('Subscription policy changed; pause before editing');
    if (changedTarget) {
      const attempted=statement("SELECT 1 FROM events WHERE subscription=? AND (state='dispatching' OR (state='pending' AND attempts>0)) LIMIT 1");
      if (heldTask.get(route.id) || attempted.get(route.id)) throw Error('target-in-flight');
      const withTarget={...previous};
      for (const key of targetKeys) withTarget[key]=route[key];
      if (JSON.stringify(canonical(withTarget))===config) return {config,row,previousTarget:previous};
    }
    if (hasWork(route.id) && !extendsExhaustedBudget(route,previous,config))
      throw Error('Subscription policy changed; finish queued work and pause before editing');
    return {config,row,previousTarget:changedTarget?previous:undefined};
  }
  function registerAll(routes) {
    transaction(()=>{
      for (const route of routes) {
        const {config,row,previousTarget}=authorization(route);
        if (previousTarget) {
          // Older readers infer every receipt's destination from the current route.
          exec('PRAGMA user_version=5');
          statement(`INSERT OR IGNORE INTO prior_task_targets(message_id,session_id,workspace)
            SELECT t.message_id,?,? FROM events e JOIN tasks t USING(message_id) WHERE e.subscription=?`)
            .run(previousTarget.sessionId??null,previousTarget.workspace??null,route.id);
        }
        if (!row) statement('INSERT INTO subscriptions(id,config) VALUES(?,?)').run(route.id,config);
        else if (row.config!==config) statement('UPDATE subscriptions SET config=? WHERE id=?').run(config,route.id);
      }
    });
    for (const route of routes) {
      if (route.schedule) policies.set(route.id,route.schedule);
      else policies.delete(route.id);
    }
  }
  return {
    hasWork,
    check(route) {
      checkStateLocation(file,[route.workspace]);
      authorization(route);
    },
    registerAll,
    register(route) {registerAll([route]);},
    subscription(id) {return lookup.get(id);},
    setEnabled(id, enabled) {statement('UPDATE subscriptions SET enabled=? WHERE id=?').run(Number(enabled),id);},
    possibleGaps(id) {return statement('SELECT possible_gaps FROM transport_checkpoints WHERE subscription=?').get(id)?.possible_gaps ?? 0;},
    accept(id, expectedCursor, nextCursor, batch, truncated = false, {deliveryIds=[],firstCheckpoint=false,controlOnly=false,terminate=false,pendingChallenge=false}={}) {
      if (nextCursor !== null && typeof nextCursor !== 'string') throw new Error('INVALID_CURSOR');
      return transaction(() => {
        const route = lookup.get(id);
        const challenge=pendingChallenge && controlOnly && !terminate && batch.length===0 && nextCursor===expectedCursor;
        if (!route || (!route.enabled && !challenge) || route.cursor !== expectedCursor) throw new Error('CURSOR_OR_AUTH_CHANGED');
        if (deliveryIds.length) {
          statement('DELETE FROM webhook_receipts WHERE expires<?').run(Date.now());
          const seen=statement('SELECT 1 FROM webhook_receipts WHERE subscription=? AND id=?');
          if(deliveryIds.some(key=>seen.get(id,key)))return {added:0,duplicates:1,replayed:true};
          const insertReceipt=statement('INSERT INTO webhook_receipts VALUES(?,?,?)');
          for(const key of deliveryIds)insertReceipt.run(id,key,Date.now()+610000);
        }
        if(terminate)statement('UPDATE subscriptions SET enabled=0 WHERE id=?').run(id);
        if(!controlOnly) statement(`INSERT INTO transport_checkpoints VALUES(?,0)
          ON CONFLICT(subscription) DO UPDATE SET possible_gaps=possible_gaps+?`).run(id,Number(firstCheckpoint && expectedCursor===null));
        let added = 0;
        for (const item of batch) {
          const now=Date.now();
          const insertResult = insert.run(id,item.key,JSON.stringify(item.data ?? {}),new Date(now).toISOString(),randomUUID(),item.rejection ? 'rejected' : 'pending');
          if(insertResult.changes && !item.rejection && policies.has(id))schedule.add(id,insertResult.lastInsertRowid,item,policies.get(id),now);
          if (insertResult.changes && item.rejection) statement('UPDATE events SET reason=? WHERE subscription=? AND key=?').run(item.rejection,id,item.key);
          added += Number(insertResult.changes);
        }
        const open = statement("SELECT count(*) AS count FROM events WHERE subscription=? AND state IN ('pending','dispatching')").get(id).count;
        if (open > 1000) throw new Error('QUEUE_CAPACITY');
        statement('UPDATE subscriptions SET cursor=?, cursor_gaps=cursor_gaps+? WHERE id=?').run(nextCursor,Number(truncated),id);
        return {added, duplicates:batch.length-added};
      });
    },
    next(id) {return schedule.next(id,Date.now(),policies.get(id)?.expiresMs);},
    members(seq) {return schedule.members(seq);},
    begin(id, key, baseline = null, maxWakes, contract = 2) {
      return transaction(() => {
        if (!lookup.get(id)?.enabled) throw new Error('CANCELLED');
        if(policies.has(id) && schedule.next(id,Date.now(),policies.get(id).expiresMs)?.key!==key)return false;
        if (maxWakes !== undefined) {
          const used=wakeCount.get(id).n;
          const event=statement('SELECT attempts FROM events WHERE subscription=? AND key=?').get(id,key);
          if (event?.attempts===0 && used>=maxWakes) return false;
        }
        const changed = statement("UPDATE events SET state='dispatching', attempts=attempts+1, reason=NULL WHERE subscription=? AND key=? AND state IN ('pending','dispatching')").run(id,key);
        if(policies.has(id))statement(`UPDATE events SET state='dispatching' WHERE state='pending' AND seq IN
          (SELECT s.seq FROM scheduled s JOIN events h ON h.seq=s.leader WHERE h.subscription=? AND h.key=?)`).run(id,key);
        if (!changed.changes) throw new Error('EVENT_NOT_PENDING');
        statement(`INSERT INTO tasks(message_id,started,baseline,contract,held)
          SELECT message_id,?,?,?,1 FROM events WHERE subscription=? AND key=?
          ON CONFLICT(message_id) DO UPDATE SET contract=coalesce(tasks.contract,excluded.contract)`).run(Date.now(),baseline,contract,id,key);
        statement('UPDATE subscriptions SET last_wake=? WHERE id=?').run(Date.now(),id);
        return true;
      });
    },
    finish(id,key,state,reason = null) {
      if (!['delivered','rejected'].includes(state)) throw new Error('Invalid terminal state');
      if(policies.has(id))statement(`UPDATE events SET state=?,reason=? WHERE state IN ('pending','dispatching') AND seq IN
        (SELECT s.seq FROM scheduled s JOIN events h ON h.seq=s.leader WHERE h.subscription=? AND h.key=?)`).run(state,reason,id,key);
      statement("UPDATE events SET state=?,reason=? WHERE subscription=? AND key=? AND state IN ('pending','dispatching')").run(state,reason,id,key);
    },
    held(id) {
      return statement(`SELECT t.*,e.state,e.key,e.data,e.received_at FROM tasks t INDEXED BY tasks_held CROSS JOIN events e USING(message_id)
        WHERE e.subscription=? AND t.held=1`).all(id);
    },
    claims() {
      return statement(`SELECT e.subscription,t.message_id,json_extract(s.config,'$.sessionId') AS sessionId,
        json_extract(s.config,'$.workspace') AS workspace,json_extract(s.config,'$.verify.file') AS file
        FROM tasks t JOIN events e USING(message_id) JOIN subscriptions s ON s.id=e.subscription WHERE t.held=1`).all();
    },
    release(message) {statement("UPDATE tasks SET held=0 WHERE message_id=? AND task<>'tracking'").run(message);},
    settle(id,item,delivery,task,result,idle) {
      transaction(() => {
        const reason = delivery==='rejected' && result.reason==='observation-timeout' ? 'handoff-unconfirmed' : result.reason;
        this.finish(id,item.key,delivery,delivery==='rejected' ? reason : null);
        statement(`UPDATE tasks SET task=?,verification=?,reason=?,hash=?,held=? WHERE message_id=? AND task='tracking'`)
          .run(task,result.verification,result.reason,result.hash ?? null,Number(!idle),item.message_id);
      });
    },
    summary(id) {
      const totals = {pending:0,dispatching:0,delivered:0,rejected:0};
      for (const row of statement('SELECT state,count(*) AS count FROM events WHERE subscription=? GROUP BY state').iterate(id)) totals[row.state]=row.count;
      return totals;
    },
    ...eventHistory(db),
    ...queueDisposition(db,transaction,hasWork),
    nextHistoryRoute(previous) {
      return statement('SELECT id FROM subscriptions WHERE id>? ORDER BY id LIMIT 1').get(previous)?.id;
    },
    retention(limit) {return payloadRetention(db,limit,transaction);},
    close() {db.close();},
  };
}
