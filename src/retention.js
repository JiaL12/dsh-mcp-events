// Preserve the event row: its unique key suppresses upstream replays and its
// attempts count is a durable part of the operator's wake budget.
export function payloadRetention(db, keep, transaction) {
  if (!Number.isSafeInteger(keep) || keep < 1 || keep > 100000)
    throw new Error('historyPayloadLimit must be between 1 and 100000');
  db.exec(`CREATE INDEX IF NOT EXISTS events_payload_candidates ON events(subscription,seq)
    WHERE state IN ('delivered','rejected') AND data <> 'null'`);
  const cutoff = db.prepare('SELECT seq FROM events WHERE subscription=? ORDER BY seq DESC LIMIT 1 OFFSET ?');
  const scan = db.prepare(`
    WITH slice AS MATERIALIZED (
      SELECT seq,state,message_id FROM events
      WHERE subscription=? AND seq>? AND seq<? AND state IN ('delivered','rejected') AND data <> 'null'
      ORDER BY seq LIMIT 128
    )
    SELECT e.seq, CASE WHEN t.message_id IS NULL THEN e.state='rejected'
      ELSE t.task IN ('completed','failed') AND t.held=0 END AS eligible
    FROM slice e LEFT JOIN scheduled s ON s.seq=e.seq LEFT JOIN events h ON h.seq=s.leader
    LEFT JOIN tasks t ON t.message_id=coalesce(h.message_id,e.message_id) ORDER BY e.seq`);
  const clear = db.prepare("UPDATE events SET data='null' WHERE seq=?");
  const positions = new Map();
  return function prune(subscription) {
    const result=transaction(() => {
      const boundary=cutoff.get(subscription,keep-1);
      const rows=boundary ? scan.all(subscription,positions.get(subscription)??0,boundary.seq) : [];
      let pruned=0;
      for (const row of rows) {
        if (row.eligible) pruned+=Number(clear.run(row.seq).changes);
      }
      return {examined:rows.length,pruned,last:rows.at(-1)?.seq??0};
    });
    if(result.last)positions.set(subscription,result.last);
    else positions.delete(subscription);
    return {examined:result.examined,pruned:result.pruned};
  };
}

// Visit one route per tick, including paused routes. Closing the store never
// races an asynchronous cleanup: each bounded SQLite slice is synchronous.
export function maintainHistory(nextRoute, prune, notify) {
  let previous='';
  const timer=setInterval(() => {
    try {
      const id=nextRoute(previous) ?? nextRoute('');
      if(!id)return;
      previous=id;
      const result=prune(id);
      if (result.pruned) notify(previous,'history-compacted',result);
    } catch {
      notify(previous,'history-maintenance-error',{});
    }
  },1000);
  timer.unref();
  return () => clearInterval(timer);
}
