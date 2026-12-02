export function selectTransport(modes, preference) {
  const permitted = mode => modes.includes(mode) && (mode !== 'webhook' || preference.webhook);
  const choices = preference.transport === 'auto' ? ['poll','push','webhook'] : [preference.transport];
  return choices.find(permitted);
}
