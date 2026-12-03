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
    if (!header?.cwd || header.origin==='subagent' || (header.delegationDepth??0)!==0 || archived.has(header.id)) continue;
    const target={id:header.id,workspace:header.cwd};
    if (typeof header.title==='string' && header.title.trim()) target.title=header.title;
    // Only inspect policy for already loaded sessions. An unloaded one is checked at delivery.
    const loaded=ctx.agents?.get?.(header.id)?.session;
    if (loaded) {
      const mode=ctx.sandboxPolicy?.resolve({session:loaded})?.mode;
      if (['read-only','workspace-write','danger-full-access'].includes(mode)) target.hostMode=mode;
    }
    sessions.push(target);
    workspaces.add(header.cwd);
  }
  return {sessions,workspaces:[...workspaces]};
}
