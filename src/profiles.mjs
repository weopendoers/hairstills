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

// Selection is not consent. Only a verified account matching an existing
// checkpoint can reopen a linked original browser journal in the Google flow.
export async function chooseProfile(account, {exists, originalId, checkpoint}) {
  const options = {slot: await accountSlot(account.accountId)}
  if (await exists(options)) return {options, saved:true}
  let id
  try {
    id = await originalId()
  } catch (error) {
    // A damaged legacy header cannot identify an account. Leave the original
    // database untouched and let Drive recovery use the empty account slot.
    if (error?.code !== 'CORRUPT') throw error
    return {options, saved:false}
  }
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
export function lockMinutes(){
  try {
    const minutes=Number(localStorage.getItem(delayKey))
    if([1,5,15].includes(minutes))return minutes
  } catch {}
  return 5
}
export function setLockMinutes(minutes){
  if(![1,5,15].includes(minutes))return false
  try {localStorage.setItem(delayKey,String(minutes));return lockMinutes()===minutes}
  catch {return false}
}
