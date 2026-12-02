// Return only the matching native location. No Session log content crosses the gateway.
function locate(events,start,messageId) {
  let turn;
  for (let i=start;i<events.length;i++) {
    const {type,data,time,seq}=events[i];
    if (type==='turn/start') turn=data.turn;
    else if (type==='turn/end') turn=undefined;
    else if (type==='user/message' && data.id===messageId && data.source?.kind==='dsh-mcp-events') {
      const match={};
      if (Number.isSafeInteger(turn)) match.turn=turn;
      if (Number.isSafeInteger(seq) && seq>=0) match.nativeSeq=seq;
      if (Number.isSafeInteger(time) && time>=0 && time<=8.64e15) match.messageTime=time;
      return match;
    }
  }
}

export async function findReceiptTurn(ctx,binding,route,physicalDirectory,signal) {
  const {sessionId,messageId}=binding;
  const archived=()=>ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(sessionId);
  if (sessionId!==route.sessionId || archived()) return null;
  const query=ctx.get('sessionQuery');
  let observation;
  try {
    if (query?.observeSession) {
      observation=await query.observeSession(sessionId,{signal:AbortSignal.any([signal,AbortSignal.timeout(5000)]),projectionMode:'none'});
    }
    signal.throwIfAborted();
    const session=observation??ctx.agents?.get(sessionId)?.session;
    const header=session?.header;
    if (!header || (header.id??session.id)!==sessionId || header.origin==='subagent' || archived() ||
        !header.cwd || physicalDirectory(header.cwd)!==route.workspace) return null;
    const events=observation?observation.events:session.snapshotEvents();
    const match=locate(events,session.inheritedEventCount??0,messageId);
    return {sessionId,messageId,...match};
  } catch (error) {
    if (error?.code==='SESSION_QUERY_SESSION_NOT_FOUND' || error?.code==='ENOENT') return null;
    throw Error('Native session history unavailable');
  } finally {observation?.[Symbol.dispose]();}
}
