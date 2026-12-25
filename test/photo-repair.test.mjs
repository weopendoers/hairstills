import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accountSlot, journalSlot, recoverySlot, vaultDatabase } from '../src/accounts.mjs'
import { repairFromDrive } from '../src/photo-repair.mjs'

const journalId = 'af'.repeat(16)
const accountId = 'fictional'
const connection = { token:'mock', accountId, expires:Date.now()+600000 }
const revision = crypto.randomUUID()
const linked = { accountId, head:'confirmed' }

function fixture(options, { state=linked, later=state, other={}, listed, fail=false, abort=false }={}) {
  const calls = []
  const ctl = new AbortController()
  let reads = 0
  const file = { id:'confirmed', revision, journalId, ...other }
  const source = new Blob(['HAIRST1\n',Buffer.from(journalId,'hex'),revision])
  function run(grant=connection) {
    return repairFromDrive('fictional', options, grant, ctl.signal, {
      identify: async () => journalId, revision: async () => revision,
      progress(id) {
        assert.equal(id, options.slot ? vaultDatabase(options)+':'+journalId : journalId)
        return { read: async () => ++reads===1 ? state : later }
      },
      connect(token,signal) {
        assert.equal(signal,ctl.signal)
        assert.equal(token,connection.token)
        return {
          async journalFile(id){calls.push(id); return file},
          async listJournals(id){calls.push(id); return listed??[file]},
          async downloadJournal(record){
            calls.push('read')
            assert.equal(record,file)
            if(fail)throw Error('private detail')
            if(abort)ctl.abort()
            return source
          },
        }
      },
      async repair(password,profile,blob,signal){
        calls.push('repair')
        assert.equal(blob,source)
        assert.equal(profile,options)
        assert.equal(signal,ctl.signal)
        return 'unlocked'
      },
    })
  }
  return {run,calls}
}

test('Drive repair reads only the confirmed head of this writer, including a paused legacy journal',async()=>{
  for (const profile of [{},{slot:await accountSlot(accountId)}]){
    const {run,calls}=fixture(profile)
    assert.equal(await run(),'unlocked')
    assert.deepEqual(calls,['confirmed','read','repair'])
  }
})

test('interrupted restores require the exact Drive revision, verified account slot and one match', async()=>{
  for (const slot of [await accountSlot(accountId),await journalSlot(accountId,journalId),await recoverySlot(accountId)]){
    const {run,calls}=fixture({slot},{state:null})
    assert.equal(await run(),'unlocked')
    assert.deepEqual(calls,[journalId,'read','repair'])
  }
  for (const slot of [null,await accountSlot('another'),await journalSlot(accountId,'01'.repeat(16))]){
    const {run,calls}=fixture(slot?{slot}:{},{state:null})
    await assert.rejects(run(),{code:'REPAIR'})
    assert.deepEqual(calls,[])
  }
  for(const listed of [[],[{revision:'newer'}],[{revision},{revision}]]){
    const {run,calls}=fixture({slot:await accountSlot(accountId)},{state:null,listed})
    await assert.rejects(run(),{code:'REPAIR'})
    assert.deepEqual(calls,[journalId])
  }
})

test('wrong account, expiry, changed checkpoint, mismatched download and cancellation cannot start repair',async()=>{
  for(const config of [{state:{accountId:'other'}},{other:{id:'other'}},{other:{revision:crypto.randomUUID()}},{other:{journalId:'other'}},
    {later:null},{later:{...linked,head:'changed'}},{later:{...linked,accountId:'changed'}},
    {fail:true},{abort:true},{expired:true}]){
    const {run,calls}=fixture({},config)
    await assert.rejects(run(config.expired?{...connection,expires:1}:connection),error=>{
      assert.doesNotMatch(error.message,/private detail/)
      return config.abort ? error.name==='AbortError' : error.code==='REPAIR'
    })
    assert.ok(!calls.includes('repair'))
  }
})
