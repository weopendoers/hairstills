// Use the verified Drive permission ID. Neither an email nor an OAuth token
// belongs in the database name. This identifier selects storage, never access.
export const accountSlot = id => slotFor(id, 'drive')
export const recoverySlot = id => slotFor(id, 'recovery')

async function slotFor(accountId, purpose) {
  if (typeof accountId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(accountId)) {
    throw new Error('Choose a verified Google account.')
  }
  const bytes = new TextEncoder().encode('hair-stills/' + purpose + '/v1/' + accountId)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function vaultDatabase(options = {}) {
  if (!options || Object.getPrototypeOf(options) !== Object.prototype ||
      Object.keys(options).some(key => key !== 'slot' && key !== 'signal')) {
    throw new Error('Choose a journal before continuing.')
  }
  if (!Object.hasOwn(options, 'slot')) return 'hair-stills-vault'
  if (typeof options.slot !== 'string' || !/^[a-f0-9]{64}$/.test(options.slot)) {
    throw new Error('Choose a valid account before continuing.')
  }
  return 'hair-stills-vault-account-' + options.slot
}
