import {accountSlot, vaultDatabase} from './accounts.mjs'

const last = 'hair-stills-last-profile'
export function previousProfile() {
  try {
    const slot = localStorage.getItem(last)
    if (slot) {
      vaultDatabase({slot})
      return {slot}
    }
  } catch {}
  return {}
}
export function rememberProfile(options) {
  vaultDatabase(options)
  try {
    if (options.slot) localStorage.setItem(last, options.slot)
    else localStorage.removeItem(last)
  } catch {
    // Google sign-in can rediscover the account even without a local pointer.
  }
}

// Selection is not consent. Only a verified account matching an existing
// checkpoint can reopen a linked original browser journal in the Google flow.
export async function chooseProfile(account, {exists, originalId, checkpoint}) {
  const options = {slot: await accountSlot(account.accountId)}
  if (await exists(options)) return {options, saved:true}
  const id = await originalId()
  if (id && (await checkpoint(id).read())?.accountId === account.accountId) {
    return {options:{}, saved:true}
  }
  return {options, saved:false}
}
