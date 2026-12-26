import {accountSlot, journalSlot, matchesJournalSlot, recoverySlot, vaultDatabase} from './accounts.mjs'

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
  const key=signedOutKey(options)
  signedOutHere.delete(key)
  try {
    localStorage.setItem(key,'available')
    if(options.slot)localStorage.setItem(registered,JSON.stringify([...new Set([...knownSlots(),options.slot])]))
    if (options.slot) localStorage.setItem(last, options.slot)
    else localStorage.removeItem(last)
  } catch {
    // Google sign-in can rediscover the account even without a local pointer.
  }
}

async function browserJournal(originalId) {
  try {
    return await originalId()
  } catch (error) {
    // A damaged legacy header cannot identify an account. Leave the original
    // database untouched and let Drive recovery use the empty account slot.
    if (error?.code !== 'CORRUPT') throw error
    return null
  }
}

// Select an existing writer before picking empty storage. A journal already
// present in browser-only storage needs an explicit link to this account.
export async function driveTarget(accountId, journalId, {originalId, checkpoint}) {
  const dedicated = {slot:await journalSlot(accountId, journalId)}
  const primary = {slot:await accountSlot(accountId)}
  const recovery = {slot:await recoverySlot(accountId)}
  async function linked(options) {
    const saved = await checkpoint(vaultDatabase(options) + ':' + journalId).read()
    if (saved && saved.accountId !== accountId) {
      throw Object.assign(new Error('Check the Google account linked to the saved journal.'), {code:'DRIVE_TARGET'})
    }
    return !!saved
  }
  // A disconnected recovery copy is independent. Once linked, even a paused
  // copy can contain unsynced changes and must keep its own checkpoint.
  if (await originalId(recovery) === journalId && await linked(recovery)) {
    throw Object.assign(new Error('This journal is linked to a recovered copy. Choose Open recovered copy and sync it there.'), {code:'DRIVE_TARGET'})
  }
  const current = await originalId(primary)
  if (current === journalId && await linked(primary)) return primary
  const alternate = await originalId(dedicated)
  if (alternate === journalId && await linked(dedicated)) return dedicated
  if (await browserJournal(originalId) === journalId) {
    if ((await checkpoint(journalId).read())?.accountId === accountId) return {}
    throw Object.assign(new Error('This journal is already in browser-only storage. Open it there and check its Drive connection.'), {code:'DRIVE_TARGET'})
  }
  if (current === journalId) return primary
  if (alternate === journalId) return dedicated
  if (current === null) return primary
  if (alternate === null) return dedicated
  throw Object.assign(new Error('Another journal is saved here. Reopen your saved journals before trying again.'), {code:'DRIVE_TARGET'})
}

const preference = slot => 'hair-stills-drive-journal-' + slot
export async function preferDriveTarget(accountId, journalId, options) {
  const primary = await accountSlot(accountId)
  const selector = await journalSlot(accountId, journalId)
  vaultDatabase(options)
  if (options.slot && options.slot !== primary && options.slot !== selector) return false
  try {
    if (options.slot === primary) localStorage.removeItem(preference(primary))
    else localStorage.setItem(preference(primary), selector)
    return true
  } catch {
    return false
  }
}

// Selection is not consent. Only a verified account matching an existing
// checkpoint can reopen a linked original browser journal in the Google flow.
export async function chooseProfile(account, {exists, originalId, checkpoint}) {
  const options = {slot: await accountSlot(account.accountId)}
  let preferred, id
  try { preferred = localStorage.getItem(preference(options.slot)) } catch {}
  if (typeof preferred === 'string' && /^[a-f0-9]{64}$/.test(preferred)) {
    if (await matchesJournalSlot(account.accountId, preferred, originalId)) {
      return {options:{slot:preferred}, saved:true}
    }
    id = await browserJournal(originalId)
    if (id && await journalSlot(account.accountId, id) === preferred &&
        (await checkpoint(id).read())?.accountId === account.accountId) return {options:{}, saved:true}
  }
  if (await exists(options)) return {options, saved:true}
  if (id === undefined) id = await browserJournal(originalId)
  if (id && (await checkpoint(id).read())?.accountId === account.accountId) {
    return {options:{}, saved:true}
  }
  return {options, saved:false}
}

// Only opaque slot selectors are retained. Display stable, device-local numbers
// so returning users can choose a journal even when Google is unreachable.
const registered = 'hair-stills-profiles'
export function knownSlots(){
  try {
    const slots=JSON.parse(localStorage.getItem(registered) || '[]')
    if(Array.isArray(slots))return [...new Set(slots.filter(id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)))]
  } catch {}
  return []
}
const signedOutKey = options => 'hair-stills-signed-out-'+vaultDatabase(options)
const signedOutHere = new Set()
export function signedOut(options){
  const key=signedOutKey(options)
  try {return signedOutHere.has(key)||localStorage.getItem(key)!=='available'}
  catch {return true}
}
export function signOut(options){
  const key=signedOutKey(options)
  signedOutHere.add(key)
  try {localStorage.removeItem(key);return localStorage.getItem(key)===null} catch {return false}
}
const delayKey='hair-stills-lock-minutes'
const never='never', defaultLock='2'
export const LOCK_CHOICES=['1','2','5','15',never]
export function lockChoice(){
  try {
    const saved=localStorage.getItem(delayKey)
    if(LOCK_CHOICES.includes(saved))return saved
  } catch {}
  return defaultLock
}
export function setLockChoice(choice){
  if(!LOCK_CHOICES.includes(choice))return false
  try {localStorage.setItem(delayKey,choice);return lockChoice()===choice}
  catch {return false}
}
export function lockDelay(){
  const choice=lockChoice()
  return choice===never?Infinity:Number(choice)*60000
}
// Another tab can change the choice. An empty key means that all storage was cleared.
export function onLockChoice(changed,win=window){
  win.addEventListener('storage',event=>{if(event.key===delayKey||event.key===null)changed()})
}
