// Scheduling uses local receipt time. A source timestamp is provenance, never a clock for admission.
export function schedulePolicy(value, fields) {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid scheduling policy');
  const {merge=false, by, debounceMs=0, priority=0, expiresMs=0}=value;
  if(typeof merge!=='boolean'||(by!==undefined && !fields.includes(by))||
    (merge && (!by || !debounceMs)) || (!merge && debounceMs)) throw Error('Merging requires a projected correlation field and a debounce window');
  for(const [n,max] of [[debounceMs,3600000],[priority,9],[expiresMs,86400000]])
    if(!Number.isSafeInteger(n)||n<0||n>max)throw Error('Invalid scheduling interval or priority');
  if(expiresMs && expiresMs<=debounceMs)throw Error('Expiry must exceed the debounce window');
  return {merge, ...(by?{by}:{}),debounceMs,priority,expiresMs};
}

export const scheduleSchema = `
  CREATE TABLE IF NOT EXISTS scheduled (
    seq INTEGER PRIMARY KEY REFERENCES events(seq), leader INTEGER NOT NULL REFERENCES events(seq),
    correlation TEXT, source_at TEXT, ready INTEGER NOT NULL, expires INTEGER NOT NULL,
    priority INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS scheduled_members ON scheduled(leader,seq);
  CREATE INDEX IF NOT EXISTS scheduled_open_window ON scheduled(correlation,ready) WHERE seq=leader;
  DROP INDEX IF EXISTS scheduled_key;
`;

export function scheduler(db) {
  const sql=query=>db.prepare(query);
  const group=sql(`SELECT s.*,e.received_at FROM scheduled s JOIN events e USING(seq)
    WHERE e.subscription=? AND s.correlation=? AND s.seq=s.leader AND e.state='pending'
    AND s.ready>? AND (s.expires=0 OR s.expires>?) ORDER BY s.seq DESC LIMIT 1`);
  const size=sql('SELECT count(*) AS n,sum(length(cast(e.data as blob))) AS bytes FROM scheduled JOIN events e USING(seq) WHERE leader=?');
  const insert=sql('INSERT INTO scheduled VALUES(?,?,?,?,?,?,?)');
  const extend=sql('UPDATE scheduled SET ready=? WHERE seq=?');
  const expire=sql(`UPDATE events AS e SET state='rejected',reason='schedule-expired' WHERE subscription=? AND state='pending'
    AND EXISTS (SELECT 1 FROM scheduled m JOIN scheduled h ON h.seq=m.leader WHERE m.seq=e.seq AND h.expires>0 AND h.expires<=?)`);
  // Each route has one immutable priority. Scan FIFO within each state by index,
  // checking recovery first; priority across routes is handled by the Session.
  const queue=sql(`SELECT e.*,t.contract,coalesce(s.priority,0) AS priority FROM events e
    LEFT JOIN scheduled s USING(seq) LEFT JOIN tasks t USING(message_id)
    WHERE e.subscription=? AND e.state=? AND (s.seq IS NULL OR s.seq=s.leader)
    AND (e.state='dispatching' OR s.ready IS NULL OR s.ready<=?)
    ORDER BY e.seq LIMIT 1`);
  const members=sql(`SELECT e.key,e.data,s.source_at FROM scheduled s JOIN events e USING(seq) WHERE s.leader=? ORDER BY s.seq`);
  return {
    add(id,seq,item,policy,now) {
      const field=item.data?.[policy.by];
      const correlation=policy.by && ['number','boolean','string'].includes(typeof field)?JSON.stringify(field):null;
      let leader=seq, ready=now, expires=policy.expiresMs?now+policy.expiresMs:0;
      if(policy.merge && correlation!==null){
        ready+=policy.debounceMs;
        const head=group.get(id,correlation,now,now);
        if(head){
          const {n,bytes}=size.get(head.seq);
          if(n<16 && bytes+Buffer.byteLength(JSON.stringify(item.data))<=32768){
            leader=head.seq;expires=head.expires;
            ready=Math.min(ready,Date.parse(head.received_at)+4*policy.debounceMs);
            extend.run(ready,leader);
          }
        }
      }
      insert.run(seq,leader,correlation,item.timestamp??null,ready,expires,policy.priority);
    },
    next(id,now,expiresMs){
      if(expiresMs)expire.run(id,now);
      return queue.get(id,'dispatching',now) ?? queue.get(id,'pending',now);
    },
    members(seq){return members.all(seq).map(row=>({reference:row.key,timestamp:row.source_at,fields:JSON.parse(row.data)}));},
  };
}
