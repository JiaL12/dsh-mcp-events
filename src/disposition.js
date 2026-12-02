import {createHash} from 'node:crypto';

// At most 1,000 open events per route. Read identities only. Keep a whole
// scheduled group if even one member has a handoff attempt or task receipt.
export function queueDisposition(db,transaction) {
  const route=db.prepare('SELECT enabled,config FROM subscriptions WHERE id=?');
  const pending=db.prepare(`
    SELECT e.seq,e.message_id,coalesce(s.leader,e.seq) AS leader FROM events e
    LEFT JOIN scheduled s ON s.seq=e.seq LEFT JOIN tasks own ON own.message_id=e.message_id
    WHERE e.subscription=? AND e.state='pending' AND e.attempts=0 AND own.message_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM scheduled m JOIN events b ON b.seq=m.seq
        LEFT JOIN tasks t ON t.message_id=b.message_id WHERE m.leader=s.leader
          AND (b.subscription<>e.subscription OR b.state<>'pending' OR b.attempts<>0 OR t.message_id IS NOT NULL)
      )
    ORDER BY e.seq`);
  const mark=db.prepare(`UPDATE events SET state='rejected',reason='operator-discarded'
    WHERE subscription=? AND state='pending' AND attempts=0 AND seq IN (SELECT value FROM json_each(?))`);
  function snapshot(id) {
    const subscription=route.get(id);
    if (!subscription || subscription.enabled) throw Error('Pause this subscription before handling queued events');
    const rows=pending.all(id);
    const token=createHash('sha256').update(JSON.stringify([id,subscription.config,rows])).digest('hex');
    return {rows,token,events:rows.length,batches:new Set(rows.map(row=>row.leader)).size};
  }
  return {
    pendingDisposition(id) {
      const {events,batches,token}=snapshot(id);
      return {events,batches,token};
    },
    discardPending({id,token}) {
      return transaction(()=>{
        const view=snapshot(id);
        if (!view.events || token!==view.token) throw Error('Queue changed; preview it again');
        const seqs=view.rows.map(row=>row.seq);
        const {changes}=mark.run(id,JSON.stringify(seqs));
        if (Number(changes)!==view.events) throw Error('Queue changed during disposition');
        return {events:view.events,batches:view.batches};
      });
    },
  };
}
