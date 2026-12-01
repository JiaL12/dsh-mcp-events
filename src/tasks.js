import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

export function verificationRule(rule) {
  if (!rule) return undefined;
  if (typeof rule.file !== 'string' || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,119}$/.test(rule.file) ||
      rule.file.endsWith('.') || /^(con|prn|aux|nul|(?:com|lpt)[1-9])(?:\.|$)/i.test(rule.file) ||
      typeof rule.contains !== 'string' || !rule.contains.trim() || rule.contains.length > 256)
    throw new Error('Verification requires a plain filename and a short required literal');
  return {file: rule.file, contains: rule.contains};
}

// Read only a bounded regular file directly inside the authorized workspace.
export function artifact(workspace, rule, receipt) {
  if (!rule) return {};
  let fd;
  try {
    if (relative(workspace,realpathSync.native(workspace))) return {error:'workspace-changed'};
    const target = join(workspace, rule.file);
    const before = lstatSync(target);
    if (before.isSymbolicLink() || !before.isFile() || before.nlink !== 1 ||
        relative(realpathSync.native(workspace), dirname(realpathSync.native(target)))) return {error: 'unsafe-file'};
    fd = openSync(target, 'r');
    const info = fstatSync(fd);
    if (info.size > 1024 * 1024 || info.nlink !== 1 || info.dev !== before.dev || info.ino !== before.ino)
      return {error: 'unsafe-file'};
    // Bounded even if another process appends after the stat.
    const buffer = Buffer.alloc(info.size);
    if (readSync(fd, buffer, 0, buffer.length, 0) !== info.size || fstatSync(fd).size !== info.size)
      return {error:'file-changing'};
    const text=buffer.toString('utf8');
    let bound=false;
    if (receipt) {
      try {bound=JSON.parse(text)?.mcpEventReceipt===receipt;}
      catch {bound=text.trimEnd().split(/\r?\n/).at(-1)===`MCP-Event-Receipt: ${receipt}`;}
    }
    return {hash:createHash('sha256').update(buffer).digest('hex'), matches:text.includes(rule.contains),bound};
  } catch (error) { return error.code === 'ENOENT' ? {hash:'absent'} : {error:'unreadable-file'}; }
  finally { if (fd !== undefined) closeSync(fd); }
}

export function ending(events, messageId) {
  let turn, owned, stepped = false;
  for (const event of events) {
    if (event.type === 'turn/start') {turn = event.data.turn; stepped = false;}
    if (event.type === 'step/start' && event.data.turn === turn) stepped = true;
    if (event.type === 'user/message' && event.data.id === messageId && event.data.source?.kind === 'dsh-mcp-events') owned = turn;
    if (event.type === 'turn/end' && event.data.turn === turn) {
      if (owned !== undefined && owned === turn) {
        const reason = event.data.reason?.kind;
        return {task:reason === 'completed' && stepped ? 'completed' : 'failed',
          reason: ['completed','aborted','interrupted','error','blocked','max-tokens','forked'].includes(reason) ? reason : 'unknown-ending'};
      }
      turn = undefined;
    }
  }
}

