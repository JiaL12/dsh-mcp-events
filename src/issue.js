const repositoryName = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

export function issuePolicy(value, args) {
  if (!value || typeof value.repository !== 'string' || !repositoryName.test(value.repository)) throw new Error('Issue route requires one exact owner/repo');
  const repository = value.repository.toLowerCase();
  if (args.repository?.toLowerCase?.() !== repository || args.actions?.length !== 1 || args.actions[0] !== 'opened') throw new Error('Poll filter must match the authorized repo and opened action');
  const labels = value.labels ?? [];
  if (!Array.isArray(labels) || labels.length > 30 || labels.some(label => typeof label !== 'string' || !/^[a-z0-9-]{1,32}$/.test(label))) throw new Error('Issue labels must be an explicit list of simple slugs');
  return {repository, labels:[...new Set(labels)].sort()};
}

export function projectIssue(payload, policy) {
  if (!payload || payload.event !== 'issues' || payload.action !== 'opened' || payload.repository !== policy.repository || !Number.isSafeInteger(payload.number) || payload.number < 1) return null;
  return {repository:policy.repository, action:'opened', number:payload.number,
    labels:policy.labels.filter(label => Array.isArray(payload.labels) && payload.labels.includes(label))};
}
