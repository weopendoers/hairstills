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

// Only opaque slot selectors are retained, never an email. Returning users can
// choose a journal even when Google is unreachable.
const registered = 'hair-stills-profiles'
export function knownSlots(){
  try {
    const slots=JSON.parse(localStorage.getItem(registered) || '[]')
    if(Array.isArray(slots))return [...new Set(slots.filter(id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)))]
  } catch {}
  return []
}
// Name a locked journal by where it lives. The email is known only while its
// Google account is connected. The date of the last sync tells others apart.
export function journalName(options,link,connection){
  if(connection&&(!link||link.accountId===connection.accountId))return connection.email
  return options.slot||link?'Google Drive':'This browser'
}
export function syncedText(link,time=false,now=new Date()){
  if(!link)return ''
  if(!link.lastSynced)return 'Not synced yet'
  const date=new Date(link.lastSynced)
  return 'Last synced '+date.toLocaleString('en-US',{month:'short',day:'numeric',
    ...date.getFullYear()!==now.getFullYear()&&{year:'numeric'},...time&&{hour:'numeric',minute:'2-digit'}})
}
export async function savedJournals(current,connection,{exists,originalId,checkpoint}){
  const found=[]
  for(const options of [{},...knownSlots().map(slot=>({slot}))]){
    if(options.slot===current.slot||!await exists(options).catch(()=>false))continue
    // A damaged header or checkpoint still leaves a journal that can be repaired.
    const id=await originalId(options).catch(()=>null)
    const link=id&&await checkpoint(options.slot?vaultDatabase(options)+':'+id:id).read().catch(()=>null)
    found.push({options,link,name:journalName(options,link,link&&connection)})
  }
  return found.map(({options,link,name})=>{
    const day=syncedText(link)
    const shared=link?.lastSynced&&found.some(other=>other.link!==link&&syncedText(other.link)===day)
    return {options,name,detail:link?syncedText(link,shared):options.slot?'Saved here. Sync is off.':'No account'}
  })
}
// The other journals in this browser that sync with one Google account. A copy
// that someone chose to keep in this browser only is not one of them.
export async function linkedJournals(current,accountId,{exists,originalId,originalRevision,checkpoint}){
  const found=[]
  for(const options of [{},...knownSlots().map(slot=>({slot}))]){
    if(options.slot===current.slot||!await exists(options).catch(()=>false))continue
    const id=await originalId(options).catch(()=>null)
    if(!id)continue
    const storageId=options.slot?vaultDatabase(options)+':'+id:id
    const link=await checkpoint(storageId).read()
    if(link?.accountId!==accountId||link.apart)continue
    const revision=await originalRevision(options)
    found.push({id,storageId,options,revision,selector:await journalSlot(accountId,id),
      unsaved:!link.head||Boolean(link.pending)||link.revision!==revision})
  }
  return found
}
// After its journal was deleted, nothing here points to this storage any more.
export function forgetProfile(options,selector){
  const {slot}=options
  signedOutHere.delete(signedOutKey(options))
  localStorage.removeItem(signedOutKey(options))
  if((localStorage.getItem(last)??undefined)===slot)localStorage.removeItem(last)
  for(const key of Object.keys(localStorage))if(key.startsWith(preference(''))&&[slot,selector].includes(localStorage.getItem(key)))localStorage.removeItem(key)
  if(!slot)return
  const rest=knownSlots().filter(known=>known!==slot)
  if(rest.length)localStorage.setItem(registered,JSON.stringify(rest))
  else localStorage.removeItem(registered)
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
export const MAX_LOCK_MINUTES=1440
const defaultMinutes=2
// Whole minutes as someone types them. Null for anything else.
export function lockMinutes(text){
  const minutes=/^\d{1,6}$/.test(text)?Number(text):0
  return minutes>=1&&minutes<=MAX_LOCK_MINUTES?minutes:null
}
// Stored as "15", or as "never 15" to keep the time for later.
export function lockChoice(){
  try {
    const [,never,text]=/^(never )?(\d+)$/.exec(localStorage.getItem(delayKey))??[]
    const minutes=lockMinutes(text)
    if(minutes)return {never:!!never,minutes}
  } catch {}
  return {never:false,minutes:defaultMinutes}
}
export function setLockChoice({never=false,minutes}){
  if(lockMinutes(String(minutes))!==minutes)return false
  try {
    localStorage.setItem(delayKey,(never?'never ':'')+minutes)
    const saved=lockChoice()
    return saved.never===never&&saved.minutes===minutes
  } catch {return false}
}
export function lockDelay(){
  const {never,minutes}=lockChoice()
  return never?Infinity:minutes*60000
}
// Another tab can change the choice. An empty key means that all storage was cleared.
export function onLockChoice(changed,win=window){
  win.addEventListener('storage',event=>{if(event.key===delayKey||event.key===null)changed()})
}
