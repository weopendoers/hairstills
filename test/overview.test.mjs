import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyJournal, angleNames } from '../src/shared.mjs'
import { overviewPair, filterCheckIns, overviewTrends } from '../src/overview.mjs'
import { selectionSource, openSelection } from '../src/compare-selection.mjs'

function example() {
  const journal = emptyJournal()
  journal.sessions = ['2026-02-10', '2026-04-10', '2026-04-10'].map((date, i) => ({
    id:String(i), date, created:i, notes:i ? 'Near window' : '', condition:'dry',
    photos: { [i === 2 ? 'crown':'front']: { id: 'shot'+i, blob:new Blob(['sample']) } },
  }))
  journal.sessions[1].events = [{type:'cut', note:'Shorter ends'}]
  return journal
}

test('Overview follows a pin, keeps gaps and never substitutes an angle or deleted date', () => {
  const j = example()
  j.prefs.baseline = '0'
  const first = overviewPair(j)
  assert.equal(first.reference.id, '0')
  assert.equal(first.current.id, '2')
  assert.equal(first.pinned, true)
  const moved = overviewPair(j,'1','crown')
  assert.deepEqual(moved.views, ['front','crown'])
  assert.ok(!moved.reference.photos.crown && !moved.current.photos.crown)
  assert.equal(overviewPair(j,'gone'),undefined)
  assert.equal(overviewPair(j,'0').reference,undefined)
})

test('a synced retake stops both compare and AI handoffs, including previously missing angles', () => {
  const journal = example()
  const {current,reference} = overviewPair(journal)
  const source = selectionSource(journal)
  const next = [], notices = []
  const ctx = {get:()=>journal,go:(...args)=>next.push(args),notify:msg=>notices.push(msg)}
  openSelection(ctx,source,'ai',[current],['crown'])
  assert.deepEqual(next,[['ai',{sessionIds:['2'],views:['crown']}]])
  reference.photos.crown = {id:'new',blob:new Blob()}
  openSelection(ctx,source,'compare',[reference,current],['crown'])
  current.photos.crown.blob = new Blob(['retake'])
  openSelection(ctx,source,'ai',[current],['crown'])
  assert.equal(next.length,1)
  assert.equal(notices.length,2)
})

test('search matches displayed dates, event labels, angle and notes with inclusive boundaries',()=>{
  const j=example()
  const find=(query,from,to)=>filterCheckIns(j.sessions,angleNames(j),{query,from,to}).map(row=>row.id)
  const hidden=query=>filterCheckIns(j.sessions,angleNames(j),{query,includeNotes:false}).map(row=>row.id)
  assert.deepEqual(hidden('window'),[])
  assert.deepEqual(hidden('shorter'),[])
  assert.deepEqual(hidden('Haircut'),['1'])
  assert.deepEqual(find('Haircut'),['1'])
  assert.deepEqual(find('april WINDOW front'),['1'])
  assert.deepEqual(find('crown','2026-04-10','2026-04-10'),['2'])
  assert.deepEqual(find('','2026-04-10','2026-02-10'),[])
  assert.deepEqual(find(''),['0','1','2'])
})

test('Overview skips empty favorites before limiting readings and retains same-day values', () => {
  const journal = example()
  assert.deepEqual(overviewTrends(journal), [])
  journal.prefs.favorites = ['01','02','03','04','05','06','32']
  for (const session of journal.sessions.slice(1)) {
    session.observations = [{metric:'32', view:'', value:12}]
  }
  const result = overviewTrends(journal)
  assert.deepEqual(result.map(item => item.id), ['32'])
  assert.equal(result[0].latest, '12 cm')
  assert.deepEqual(result[0].points, [])
  assert.equal(result[0].change, '—')
})

test('journal, Overview and the default comparison agree on the previous check-in, including exact ties',async()=>{
  const {comparison,newestFirst,sorted,checkInPair}=await import('../src/shared.mjs')
  const {sessionLabels}=await import('../src/compare-selection.mjs')
  const j=example()
  for(const tied of [false,true]){
    if(tied)j.sessions[2].created=j.sessions[1].created
    const sessions=newestFirst(j)
    const labels=sessionLabels(j)
    assert.match(labels.get(sessions[0].id),/Check-in 2$/)
    assert.equal(checkInPair(sessions,0).prior.id,'1')
    assert.equal(overviewPair(j).reference.id,'1')
    assert.deepEqual(comparison(j,'2'),['1','2'])
    assert.deepEqual(comparison(j,'0'),['0'])
    assert.deepEqual(comparison(j,'deleted'),[])
  }
  assert.deepEqual(sorted(j).map(row=>row.id),['1','2','0'],'preserve established tie order for backup import')
  j.prefs.baseline='2'
  assert.equal(overviewPair(j,'0').reference.id,'2')
  assert.deepEqual(comparison(j,'0'),['0','2'])
  assert.equal(overviewPair(j,'2').reference.id,'1')
})
