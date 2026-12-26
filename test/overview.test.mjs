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

test('capture and chat use the same latest visit as Overview on a restored timestamp tie',async()=>{
  const {captureReferences}=await import('../src/capture-journal.mjs')
  const {photoChoices}=await import('../src/chat-request.mjs')
  const j=example()
  const [first,a,b]=j.sessions
  b.created=a.created
  b.photos.front=b.photos.crown
  delete b.photos.crown
  const reference=session=>captureReferences(j,session,'front')[0]?.session
  assert.equal(reference({...b}),a)
  assert.equal(reference({...a}),first)
  assert.equal(reference({...a,id:'new'}),b)
  assert.equal(reference({...b,date:'2026-01-01'}),undefined)
  assert.equal(photoChoices(j)[0].sessionId,overviewPair(j).current.id)
})

test('provider setup cannot replace the AI or Chat photo selected before navigation',async()=>{
  const {rememberSelection,bindSelection}=await import('../src/ai-selection.mjs')
  const j=example(), options={sessionIds:['2'],views:['crown']}
  rememberSelection(j,options)
  assert.deepEqual(bindSelection(j,options).photoIds,['shot2'])
  j.sessions[2].photos.crown={id:'replacement',blob:new Blob(['retake'])}
  rememberSelection(j,options)
  assert.throws(()=>bindSelection(j,options),/changed/)
  const fresh={...options}
  rememberSelection(j,fresh)
  assert.deepEqual(bindSelection(j,fresh).photoIds,['replacement'])
})

test('search accepts a copied visit label and matches a same-day number separately from the year',async()=>{
  const {sessionLabels}=await import('../src/compare-selection.mjs')
  const j=example(),titles=sessionLabels(j)
  for(const query of ['Check-in 2','check in 2',titles.get('2')]){
    assert.deepEqual(filterCheckIns(j.sessions,angleNames(j),{query,titles}).map(row=>row.id),['2'])
  }
})

test('a pasted visit on April 1 never selects April 11 or 21, and date bounds still apply',async()=>{
  const {sessionLabels}=await import('../src/compare-selection.mjs')
  const j=example()
  j.sessions=[1,11,21].flatMap(day=>[1,2].map(created=>({
    ...j.sessions[0],id:day+'-'+created,created,date:'2026-04-'+String(day).padStart(2,'0'),
  })))
  const titles=sessionLabels(j),query=titles.get('1-2')
  assert.deepEqual(filterCheckIns(j.sessions,angleNames(j),{query,titles}).map(row=>row.id),['1-2'])
  assert.deepEqual(filterCheckIns(j.sessions,angleNames(j),{query,titles,from:'2026-04-11'}),[])
  for(const query of ['Apr 1, 2026','April 1, 2026','Apr 1','April 01','2026-04-01']){
    assert.deepEqual(filterCheckIns(j.sessions,angleNames(j),{query,titles}).map(row=>row.id),['1-1','1-2'])
  }
})

test('a chosen photo is still the same after a backup makes a smaller copy',async()=>{
  const {bindSelection}=await import('../src/ai-selection.mjs')
  const j=example(), options={sessionIds:['2'],views:['crown']}
  bindSelection(j,options)
  j.sessions[2].photos.crown={id:'small',blob:new Blob(['s']),remote:{sourceId:'shot2',preview:true}}
  assert.deepEqual(bindSelection(j,options).photoIds,['small'])
})

test('search finds a check-in by the topic, older scale or words of a rating', () => {
  const journal = example()
  const [, , last] = journal.sessions
  last.observations = [{ metric: '23', view: '', value: 1 }, { metric: '03', view: 'crown', value: 1 }, { metric: '06', view: 'front', value: 2 }]
  const find = query => filterCheckIns(journal.sessions, angleNames(journal), { query, includeNotes: false }).map(row => row.id)
  for (const query of ['flakes', 'Volume', 'thinning', 'Coverage', 'slight concern']) assert.deepEqual(find(query), [last.id], query)
  assert.deepEqual(find('redness'), [])
})
