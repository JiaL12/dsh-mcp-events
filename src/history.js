import {setImmediate as yieldToHost} from 'node:timers/promises';

// The operator sees only the fields already authorized and stored on receipt.
const select = `SELECT e.seq, json_extract(e.data,'$.number') AS issue_number, e.data AS mapped_data,
  e.key,e.state,e.attempts,e.message_id,e.reason,e.received_at,t.task,t.verification,
  t.reason AS task_reason,t.held,t.hash,s.correlation,s.source_at,h.message_id AS batch_id,
  t.started AS dispatch_ms FROM events e LEFT JOIN scheduled s ON s.seq=e.seq
  LEFT JOIN events h ON h.seq=s.leader LEFT JOIN tasks t ON t.message_id=coalesce(h.message_id,e.message_id)
  WHERE e.subscription=? AND e.seq<? ORDER BY e.seq DESC LIMIT ?`;

const statuses=new Set(['all','pending','dispatching','delivered','rejected','tracking','completed','failed','unknown','verified']);
function matches(row,status,search) {
  if (status!=='all' && ![row.state,row.task,row.verification].includes(status)) return false;
  return !search || [row.key,row.message_id,row.batch_id,row.correlation,row.reason,row.task_reason,row.mapped_data,row.hash]
    .some(value=>typeof value==='string' && value.toLowerCase().includes(search));
}

export function eventHistory(db) {
  const query=db.prepare(select);
  const older=db.prepare('SELECT 1 FROM events WHERE subscription=? AND seq<? LIMIT 1');
  // A batch member points to the one native handoff reserved by its leader.
  const owner=db.prepare(`SELECT coalesce(p.session_id,json_extract(r.config,'$.sessionId')) AS sessionId,
    coalesce(p.workspace,json_extract(r.config,'$.workspace')) AS workspace, h.message_id AS messageId
    FROM events e JOIN subscriptions r ON r.id=e.subscription
    LEFT JOIN scheduled s ON s.seq=e.seq
    JOIN events h ON h.seq=coalesce(s.leader,e.seq) AND h.subscription=e.subscription
    JOIN tasks t ON t.message_id=h.message_id
    LEFT JOIN prior_task_targets p ON p.message_id=t.message_id
    WHERE e.subscription=? AND e.seq=? AND h.attempts>0`);
  return {
    receiptTarget(id,seq) {
      if (!Number.isSafeInteger(seq) || seq<1) throw Error('Invalid history sequence');
      return owner.get(id,seq);
    },
    history(id,limit=40) {return query.all(id,Number.MAX_SAFE_INTEGER,limit).reverse();},
    async historyPage({id,before=Number.MAX_SAFE_INTEGER,limit=25,status='all',search=''},signal) {
      if (!Number.isSafeInteger(before) || before<=0 || !Number.isSafeInteger(limit) || limit<1 || limit>100 ||
        !statuses.has(status) || typeof search!=='string' || search.length>160) throw Error('invalid-history-query');
      search=search.toLowerCase().trim();
      const rows=[];
      // Bound each synchronous SQLite call even when looking for a rare status in a long history.
      for (let examined=0;examined<1024;examined+=64) {
        signal?.throwIfAborted();
        const chunk=query.all(id,before,64);
        for (const row of chunk) {
          if (!matches(row,status,search)) continue;
          if (rows.length===limit) return {rows,nextBefore:rows.at(-1).seq};
          rows.push(row);
        }
        if (chunk.length<64) return {rows,nextBefore:null};
        before=chunk.at(-1).seq;
        await yieldToHost();
      }
      signal?.throwIfAborted();
      const partial=Boolean(older.get(id,before));
      return {rows,nextBefore:partial?before:null,partial};
    },
  };
}
