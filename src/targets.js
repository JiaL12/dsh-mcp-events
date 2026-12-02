// Read native headers without resolving, loading, or creating an Agent.
export async function nativeTargets(ctx,signal) {
  const registry=ctx.get('workspaceRegistry');
  const query=ctx.get('sessionQuery');
  const records=query ? await query.listSessions(signal) : (ctx.sessions.list?.() ?? []);
  signal.throwIfAborted();
  const archived=new Set(registry?.archivedSessionIds ?? []);
  const workspaces=new Set((registry?.list?.() ?? []).map(workspace=>workspace.path).filter(Boolean));
  const sessions=[];
  for (const {header} of records) {
    if (!header?.cwd || header.origin==='subagent' || archived.has(header.id)) continue;
    sessions.push({id:header.id,workspace:header.cwd});
    workspaces.add(header.cwd);
  }
  return {sessions,workspaces:[...workspaces]};
}
