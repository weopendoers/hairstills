import { reviewChoice } from '../src/ai-review.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { all, mountScreen, reviewStorage, tick, withText } from './ai-fixture.mjs'
import { emptyJournal } from '../src/shared.mjs'
import { mountChat } from '../src/chat.mjs'
import { sessionFor, clearAISession, mountAISettings } from '../src/ai-settings.mjs'
import { OPENAI_ENDPOINT } from '../src/ai-provider.mjs'
import { checkPhotos, photoChoices, prepareChat, readChat } from '../src/chat-request.mjs'

const key = 'sk-fictional-chat-key-000000'
const jpeg = marker => 'data:image/jpeg;base64,/9j/' + Buffer.from(marker).toString('base64')
const custom = 'custom-PRIVATE'
const photo = marker => ({ id: 'PRIVATE-' + marker, blob: Object.assign(
  new Blob(['SOURCE_PRIVATE_' + marker], { type: 'image/jpeg' }), { marker, name: 'PRIVATE_NAME.jpg' }) })

function fixture() {
  const journal = emptyJournal()
  journal.prefs.custom = [{ id: custom, label: 'PRIVATE_LABEL' }]
  journal.sessions = [
    { id: 'PRIVATE_1', date: '2026-03-12', created: 11, condition: 'wet', notes: 'PRIVATE_NOTE',
      photos: { crown: photo('NEW'), [custom]: photo('ZOOM') },
      history: [{ view: 'crown', date: '2026-01-05', photo: photo('OLD'), condition: 'dry' }] },
    { id: 'PRIVATE_2', date: '2026-03-12', created: 22, photos: { crown: photo('OTHER') } },
    { id: 'PRIVATE_3', date: '2026-01-04', created: 1, photos: { front: photo('BEFORE') } },
    { id: 'PRIVATE_4', date: '2026-01-06', created: 2, photos: { crown: photo('AFTER') } },
  ]
  journal.draft = { notes: 'PRIVATE_DRAFT' }
  journal.reports = [{ text: 'PRIVATE_REPORT' }]
  return journal
}
const envelope = text => ({
  status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
  usage: { input_tokens: 345, output_tokens: 22, total_tokens: 367 },
})
const reply = (fields = {}) => Response.json(envelope(JSON.stringify({ tips: ['framing'], ...fields })))
const mount = (t, options) => mountScreen(t, mountChat, { initial: fixture(), ...options })
const find = (root, tag) => all(root, node => node.tag === tag)[0]
const action = (root, name) => withText(root, 'button', name) ??
  all(root, item => item.tag === 'button' && item['aria-label'] === name)[0]
function mockDialogs(root) {
  for (const dialog of all(root, item => item.tag === 'dialog')) {
    dialog.showModal = () => { dialog.open = true }
    dialog.close = () => { dialog.open = false }
  }
}
const text = root => all(root, node => !!node.textContent).map(node => node.textContent).join('\n')
function type(node, value) {
  node.value = value
  node.dispatchEvent(new Event('input'))
}
function toggle(root, label, checked = true) {
  const option = all(root, node => node.tag === 'label' && node.children.some(child => child.textContent.includes(label)))[0]
  assert.ok(option, 'Missing option ' + label)
  const input = option.children[0]
  input.checked = checked
  input.dispatchEvent(new Event('change'))
}
function review(root, question = 'QUESTION_ONE') {
  type(find(root, 'textarea'), question)
  action(root, 'Review before sending').click()
}
function authorize(root) {
  type(all(root, node => node.type === 'password')[0], key)
  const send = action(root, 'Send to OpenAI')
  assert.equal(send.disabled, false)
  send.click()
  return send
}

test('each reviewed send discloses exactly the selected versions, message and optional prior text', async t => {
  const requests = []
  const aiSession = {}
  const { root, drawing, saves } = mount(t, { aiSession, fetchMock: async (url, options) => {
    requests.push({ url, options })
    return requests.length === 1 ? reply({ p1: 'glare', p2: 'partial' }) : reply()
  } })
  toggle(root, 'Earlier 1')
  toggle(root, 'PRIVATE_LABEL')
  toggle(root, 'check-in 2')
  toggle(root, 'check-in 2', false)
  review(root)
  assert.ok(action(root, 'Send to OpenAI').disabled)
  await tick()
  assert.equal(requests.length, 0)
  assert.match(text(root), /Your question · No earlier messages · 2 JPEG crops with dates and angles/)
  assert.deepEqual(drawing.map(row => row.slice(0, 4)), [[0, 0, 1000, 563], [0, 0, 1000, 563]])
  const images = all(root, node => node.tag === 'img').map(node => node.src)
  assert.deepEqual(images, [jpeg('OLD'), jpeg('ZOOM')])
  const preview = JSON.parse(find(root, 'pre').textContent.slice(OPENAI_ENDPOINT.length))
  const send = authorize(root)
  send.click()
  await tick()
  assert.equal(requests.length, 1)
  const { url, options } = requests[0]
  assert.equal(url, OPENAI_ENDPOINT)
  assert.deepEqual(options.headers, { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' })
  assert.deepEqual([options.credentials, options.cache, options.referrerPolicy, options.redirect],
    ['omit', 'no-store', 'no-referrer', 'error'])
  const body = JSON.parse(options.body)
  assert.equal(body.store, false)
  assert.deepEqual(Object.keys(body).sort(), ['input', 'instructions', 'max_output_tokens', 'model', 'reasoning', 'store', 'text'])
  assert.equal(body.input.length, 1)
  const [context, ...parts] = body.input[0].content
  assert.deepEqual(JSON.parse(context.text), { question: 'QUESTION_ONE', photos: [
    { ref: 'p1', date: '2026-01-05', angle: 'crown' }, { ref: 'p2', date: '2026-03-12', angle: 'custom-1' },
  ] })
  assert.deepEqual(parts.filter(part => part.type === 'input_image').map(item => item.image_url), images)
  for (const part of parts) if (part.image_url) part.image_url = '[JPEG shown above]'
  assert.deepEqual(preview, body)
  for (const marker of [key, 'PRIVATE', '2026-01-04', '2026-01-06', jpeg('NEW'), jpeg('OTHER')])
    assert.equal(options.body.includes(marker), false)
  assert.match(text(root), /P1 · Glare/)
  assert.match(text(root), /345 input tokens/)
  assert.equal(JSON.stringify(aiSession), '{}')

  toggle(root, '1 · QUESTION_ONE')
  review(root, 'QUESTION_TWO')
  assert.match(text(root), /Your question · 1 earlier exchange \(text only\) · No photos/)
  authorize(root)
  await tick()
  const second = JSON.parse(requests[1].options.body).input[0].content
  assert.equal(second.length, 1)
  const followup = JSON.parse(second[0].text)
  assert.equal(followup.question, 'QUESTION_TWO')
  assert.deepEqual(followup.exchanges.map(turn => turn.question), ['QUESTION_ONE'])
  assert.match(followup.exchanges[0].answer, /Glare/)
  assert.equal(followup.photos, undefined)
  toggle(root, '1 · QUESTION_ONE')
  toggle(root, 'Earlier 1')
  action(root, 'Remove context').click()
  review(root, 'ALONE')
  authorize(root)
  await tick()
  assert.deepEqual(JSON.parse(requests[2].options.body).input,
    [{ role: 'user', content: [{ type: 'input_text', text: '{"question":"ALONE"}' }] }])
  assert.equal(saves(), 0)
  assert.equal(aiSession.readAI().usage.length, 3)
  mockDialogs(root)
  action(root, 'New chat').click()
  assert.match(text(root), /QUESTION_ONE/)
  action(root, 'Start new chat').click()
  assert.doesNotMatch(text(root), /QUESTION|Glare/)
})

test('cancel, Escape and hidden review keep draft and crop, release the key and never send', async t => {
  let calls = 0
  const { root } = mount(t, { fetchMock: () => { calls++ } })
  toggle(root, 'Earlier 1')
  for (const how of ['click', 'escape', 'hide']) {
    review(root)
    await tick()
    const trim = all(root, node => node['aria-label'] === 'Trim bottom')[0]
    const password = all(root, node => node.type === 'password')[0]
    type(password, key)
    if (how === 'click') {
      type(trim, '0')
      await tick()
      assert.equal(action(root, 'Send to OpenAI').disabled, true)
      type(trim, '12')
      assert.equal(action(root, 'Send to OpenAI').disabled, true)
      await tick()
      assert.equal(action(root, 'Send to OpenAI').disabled, false)
      action(root, 'Cancel').click()
    } else {
      assert.equal(Number(trim.value), 12)
      if (how === 'escape') document.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
      else {
        document.hidden = true
        document.dispatchEvent(new Event('visibilitychange'))
        assert.equal(password.value, '')
        assert.equal(action(root, 'Send to OpenAI').disabled, true)
        document.hidden = false
        document.dispatchEvent(new Event('visibilitychange'))
        assert.equal(action(root, 'Send to OpenAI').disabled, true)
        assert.equal(find(root, 'textarea'), undefined)
        assert.equal(all(root, node => node['aria-label'] === 'Trim bottom')[0], trim)
        assert.equal(Number(trim.value), 12)
        assert.match(text(root), /QUESTION_ONE/)
        action(root, 'Cancel').click()
      }
    }
    assert.equal(password.value, '')
    assert.equal(find(root, 'textarea').value, 'QUESTION_ONE')
    assert.match(text(root), /1 photo · 0 exchanges/)
  }
  assert.equal(calls, 0)
})

test('exact version guards reject edited, archived, relabeled, substituted and missing evidence', () => {
  for (const edit of [
    row => { row.history[0].date = '2026-01-15' },
    row => { row.history[0].photo = photo('OLD') },
    row => { row.history[0].view = 'front' },
    row => { row.history = [] },
    row => { row.photos.crown = row.history.pop().photo },
  ]) {
    const journal = fixture()
    const earlier = photoChoices(journal).find(item => item.id === 'PRIVATE-OLD')
    edit(journal.sessions[0])
    assert.throws(() => checkPhotos(journal, [earlier]), /changed/)
  }
})

test('preflight, lock, account change and stop prevent stale dispatch or late replies without retry', async t => {
  for (const actionName of ['stale', 'removed', 'switch', 'stop', 'lock', 'late-change', 'late-vault']) {
    await t.test(actionName, async t => {
      const drive = { connection: { accountId: 'one' } }
      const aiSession = {}
      const requests = []
      const initial = fixture()
      let checks = 0
      const { root, controller } = mount(t, { drive, initial, aiSession,
        assertCurrent: async () => {
          checks++
          if (actionName === 'stale' || actionName === 'late-vault' && checks === 2) throw Error('PRIVATE')
          if (actionName === 'removed') initial.sessions[0].history = []
          if (actionName === 'switch') drive.connection.accountId = 'two'
        },
        fetchMock: (_, options) => new Promise(resolve => requests.push({ resolve, options })),
      })
      toggle(root, 'Earlier 1')
      review(root)
      await tick()
      authorize(root)
      await tick()
      if (['stale', 'removed', 'switch'].includes(actionName)) assert.equal(requests.length, 0)
      else {
        assert.equal(requests.length, 1)
        if (actionName === 'stop') action(root, 'Stop waiting').click()
        if (actionName === 'lock') {
          controller.abort()
          clearAISession(aiSession)
          assert.equal(root.children.length, 0)
        }
        if (['lock', 'stop'].includes(actionName)) assert.equal(requests[0].options.signal.aborted, true)
        if (actionName === 'late-change') initial.sessions[0].history = []
        requests[0].resolve(reply({ p1: 'glare' }))
        await tick()
        assert.equal(requests.length, 1)
      }
      assert.doesNotMatch(text(root), /Glare|PRIVATE_ERROR/)
      if (!['lock', 'switch'].includes(actionName)) assert.equal(find(root, 'textarea').value, 'QUESTION_ONE')
    })
  }
})

test('temporary conversation and session key survive navigation only inside one unlocked journal', async t => {
  const aiSession = {}
  const drive = { connection: { accountId: 'demo-account-1' } }
  let calls = 0
  const options = { aiSession, drive, fetchMock: async (_, init) => {
    calls++
    assert.equal(init.headers.Authorization, 'Bearer ' + key)
    return calls === 1 ? Response.json(envelope('{"tips":["diagnosis"]}')) : reply()
  } }
  const settings = mountScreen(t, mountAISettings, options)
  type(all(settings.root, node => node.type === 'password')[0], key)
  action(settings.root, 'Use until lock').click()
  settings.cleanup()
  const chat = mount(t, options)
  review(chat.root)
  assert.equal(all(chat.root, node => node.type === 'password').length, 0)
  action(chat.root, 'Send to OpenAI').click()
  await tick()
  assert.equal(calls, 1)
  assert.match(text(chat.root), /No usable reply/)
  assert.equal(find(chat.root, 'textarea').value, 'QUESTION_ONE')
  action(chat.root, 'Review before sending').click()
  action(chat.root, 'Send to OpenAI').click()
  await tick()
  assert.equal(calls, 2)
  type(find(chat.root, 'textarea'), 'TEMPORARY')
  chat.cleanup()
  const reopened = mount(t, options)
  assert.match(text(reopened.root), /QUESTION_ONE/)
  assert.equal(find(reopened.root, 'textarea').value, 'TEMPORARY')
  reopened.cleanup()
  drive.connection.accountId = 'demo-account-2'
  const next = mount(t, options)
  assert.doesNotMatch(text(next.root), /QUESTION_ONE/)
  assert.equal(find(next.root, 'textarea').value, '')
  review(next.root)
  assert.equal(all(next.root, node => node.type === 'password').length, 1)
})

test('chat rejects unsupported prose, references, duplicate keys and malformed replies', () => {
  const photos = [{ ref: 'p1' }]
  for (const body of [
    '', 'null', '[]', '{"tips":[]}', '{"tips":["focus"]}', '{"tips":["focus"],"p1":"glare","p2":"clear"}',
    '{"tips":["focus"],"p1":"diagnosis"}', '{"tips":["focus","focus"],"p1":"glare"}',
    '{"tips":["__proto__"],"p1":"clear"}', '{"tips":["focus"],"p1":["clear"]}',
    '{"tips":["focus"],"p1":"glare","p1":"clear"}', '{"tips":["focus"],"p1":"glare","p\\u0031":"clear"}',
    '{"tips":["focus"],"p1":"glare","text":"PRIVATE"}',
  ]) assert.throws(() => readChat(envelope(body), photos), /unsupported/)
  assert.match(readChat(envelope('{"tips":["focus"],"p1":"clear"}'), photos), /P1/)
  assert.throws(() => prepareChat('Question', [], photos, new Map(), { model: 'unknown', effort: 'low' }))
})

test('offline demo handles fictional crops without credentials, provider calls or journal writes', async t => {
  let calls = 0
  const { root, saves } = mount(t, { demo: true, fetchMock: () => { calls++ } })
  toggle(root, 'Earlier 1')
  review(root)
  await tick()
  assert.equal(all(root, node => node.type === 'password').length, 0)
  assert.equal(action(root, 'Send to OpenAI'), undefined)
  action(root, 'View sample reply').click()
  assert.match(text(root), /Sample reply/)
  assert.equal(calls, 0)
  assert.equal(saves(), 0)
})

test('hiding the review during preflight cancels dispatch and retains the draft', async t => {
  let calls = 0
  const { root } = mount(t, {
    assertCurrent: async () => {
      document.hidden = true
      document.dispatchEvent(new Event('visibilitychange'))
    },
    fetchMock: () => { calls++ },
  })
  review(root)
  authorize(root)
  await tick()
  assert.equal(calls, 0)
  assert.equal(find(root, 'textarea').value, 'QUESTION_ONE')
  assert.match(text(root), /Nothing sent/)
})

test('clearing the shared session key invalidates an already open review', async t => {
  const aiSession = {}
  let calls = 0
  const options = { aiSession, fetchMock: () => { calls++ } }
  const settings = mountScreen(t, mountAISettings, options)
  type(all(settings.root, node => node.type === 'password')[0], key)
  action(settings.root, 'Use until lock').click()
  const { root } = mount(t, options)
  review(root)
  action(settings.root, 'Clear key').click()
  action(root, 'Send to OpenAI').click()
  await tick()
  assert.equal(calls, 0)
  assert.equal(find(root, 'textarea').value, 'QUESTION_ONE')
})

test('Compare and Insights handoffs select current versions by exact ID, preserve gaps and disclose each crop', async t => {
  const initial = fixture()
  initial.prefs.custom[0].label = 'Crown'
  const options = { sessionIds: ['PRIVATE_1', 'PRIVATE_2'], views: [custom, 'crown'] }
  const requests = []
  const { root } = mount(t, { initial, options, fetchMock: async (_, init) => {
    requests.push(JSON.parse(init.body))
    return reply({ p1: 'clear', p2: 'glare', p3: 'partial' })
  } })
  assert.deepEqual(all(root, node => node.tag === 'li').map(node => node.textContent), [
    'Mar 12, 2026 (check-in 1) · Crown · Custom 1 · Current',
    'Mar 12, 2026 (check-in 1) · Crown · Current',
    'Mar 12, 2026 (check-in 2) · Crown · Current',
    'Missing · Mar 12, 2026 (check-in 2) · Crown · Custom 1',
  ])
  assert.equal(all(root, node => node.checked).length, 3)
  review(root)
  await tick()
  assert.deepEqual(all(root, node => node.tag === 'img').map(node => node.src), ['ZOOM', 'NEW', 'OTHER'].map(jpeg))
  assert.equal(requests.length, 0)
  action(root, 'Cancel').click()
  assert.equal(all(root, node => node.checked).length, 3)
  action(root, 'Review before sending').click()
  await tick()
  authorize(root)
  await tick()
  assert.equal(requests.length, 1)
  const [context, ...images] = requests[0].input[0].content
  assert.deepEqual(JSON.parse(context.text).photos.map(item => item.angle), ['custom-1', 'crown', 'crown'])
  assert.deepEqual(images.filter(item => item.image_url).map(item => item.image_url), ['ZOOM', 'NEW', 'OTHER'].map(jpeg))
  assert.equal(all(root, node => node.checked).length, 0)
  assert.equal(all(mount(t, { initial, options }).root, node => node.checked).length, 0)
})

test('a nine-photo handoff and invalid selections add nothing and require an explicit reset', async t => {
  const initial = fixture()
  initial.sessions = Array.from({ length: 9 }, (_, index) => ({
    id: 'row' + index, date: '2026-01-01', created: index, photos: { crown: photo(String(index)) },
  }))
  const ids = initial.sessions.map(item => item.id)
  for (const options of [
    { sessionIds: ids, views: ['crown'] },
    { sessionIds: ['row0', 'removed'], views: ['crown'] },
    { sessionIds: ['row0'], views: ['crown', 'removed'] },
    { sessionIds: ['row0'], views: ['front'] },
    { sessionIds: ['row0'], views: ['crown'], photoIds: ['archived'] },
  ]) {
    const { root } = mount(t, { initial, options })
    assert.equal(all(root, node => node.checked).length, 0)
    assert.match(text(root), /No context added/)
    if (options.sessionIds.length === 9) assert.match(text(root), /9 photos. Choose up to 8/)
    review(root)
    assert.equal(action(root, 'Review before sending').disabled, true)
    action(root, 'Choose new context').click()
    assert.equal(find(root, 'textarea').value, 'QUESTION_ONE')
    assert.equal(action(root, 'Review before sending').disabled, false)
  }
  const { root } = mount(t, { initial, options: { sessionIds: ids.slice(0, 8), views: ['crown'] } })
  assert.equal(all(root, node => node.checked).length, 8)
  review(root)
  await tick()
  assert.equal(all(root, node => node.tag === 'img').length, 8)
})

test('an Insights handoff rejects retakes, changes of date or condition and newly filled angles', async t => {
  for (const edit of [
    row => { row.photos.crown = photo('RETAKE') },
    row => { row.condition = 'wet' },
    row => { row.date = '2026-02-14' },
    row => { row.photos[custom] = photo('GAP_FILLED') },
    row => { delete row.photos.crown },
  ]) {
    const initial = fixture()
    const options = { sessionIds: ['PRIVATE_1', 'PRIVATE_2'], views: ['crown', custom] }
    let calls = 0
    const { root } = mount(t, {
      initial, options, assertCurrent: async () => edit(initial.sessions[1]), fetchMock: () => { calls++ },
    })
    review(root)
    await tick()
    authorize(root)
    await tick()
    assert.equal(calls, 0)
    assert.equal(find(root, 'textarea').value, 'QUESTION_ONE')
    assert.match(text(root), /Nothing sent/)
  }
})

test('a pasted key is erased on input and cannot reopen as a temporary draft', t => {
  const aiSession = {}
  const chat = mount(t, { aiSession })
  const input = find(chat.root, 'textarea')
  type(input, 'Question with ' + key + ' pasted by mistake')
  assert.equal(input.value, '')
  assert.equal(aiSession.readAI().chat.draft, '')
  assert.equal(action(chat.root, 'Review before sending').disabled, true)
  assert.equal(text(chat.root).includes(key), false)
  chat.cleanup()
  const reopened = mount(t, { aiSession })
  assert.equal(find(reopened.root, 'textarea').value, '')
  assert.equal(text(reopened.root).includes(key), false)
})

test('a completed envelope cannot override a failed or incomplete message or append a chat turn', async t => {
  const aiSession = {}
  const { root } = mount(t, { aiSession, fetchMock: async () => {
    const result = envelope('{"tips":["focus"]}')
    result.output[0].status = 'incomplete'
    return Response.json(result)
  } })
  review(root)
  authorize(root)
  await tick()
  assert.equal(aiSession.readAI().chat.turns.length, 0)
  assert.equal(find(root, 'textarea').value, 'QUESTION_ONE')
  assert.match(text(root), /No usable reply/)
  const valid = envelope('{"tips":["focus"]}')
  Object.assign(valid.output[0], { role: 'assistant', status: 'completed' })
  for (const mutate of [
    result => { result.output[0].status = 'failed' },
    result => { result.output[0].role = 'user' },
    result => { result.output.push({ type: 'tool_call' }) },
    result => { result.output[0].content.push({ type: 'refusal' }) },
    result => { result.incomplete_details = { reason: 'max_output_tokens' } },
    result => { result.error = { message: 'PRIVATE_ERROR' } },
  ]) {
    const result = structuredClone(valid)
    mutate(result)
    assert.throws(() => readChat(result, []), /unsupported result/)
  }
  assert.match(readChat(valid, []), /Steady your phone/)
})

test('two selected versions can reference the same immutable photo bytes', async t => {
  const initial = fixture()
  initial.sessions[1].photos.crown.blob = initial.sessions[0].photos.crown.blob
  const options = { sessionIds: ['PRIVATE_1', 'PRIVATE_2'], views: ['crown'] }
  const { root } = mount(t, { initial, options })
  review(root)
  await tick()
  assert.deepEqual(all(root, node => node.tag === 'img').map(node => node.src), [jpeg('NEW'), jpeg('NEW')])
})

test('chat history choice freezes at send and completed answers survive navigation only within an unlock', async t=>{
  const preflight=Promise.withResolvers(), receipt=Promise.withResolvers(), rows=[], notices=[]
  let started=0
  const privateData={
    history:async()=>({limit:5}),
    beginChat:()=>{started++;return receipt.promise},
  }
  const {root,controller}=mount(t,{privateData,assertCurrent:()=>preflight.promise,fetchMock:async()=>reply(),sessionNotice:m=>notices.push(m)})
  review(root)
  await tick()
  toggle(root,'Save this question')
  authorize(root)
  assert.equal(started,1)
  const label=all(root,node=>node.tag==='label'&&node.children.some(child=>child.textContent.includes('Save this question')))[0]
  assert.equal(label.children[0].disabled,true)
  preflight.resolve()
  await tick()
  assert.match(text(root),/QUESTION_ONE/)
  controller.abort()
  receipt.resolve(async row=>{rows.push(row);return true})
  await tick()
  assert.equal(rows.length,1)
  assert.equal(rows[0].question,'QUESTION_ONE')
  assert.equal(notices.length,1)
})

test('Chat keeps the preview and offers specific, safe recovery without retrying', async t => {
  for (const [status, expected] of [
    [401, /key was rejected/], [403, /denied access/], [429, /rate or quota limit/],
    [503, /could not complete/], [0, /Check your connection/],
  ]) await t.test(String(status), async t => {
    let calls = 0
    const { root } = mount(t, { fetchMock: async () => {
      if (++calls > 1) return reply({ p1: 'clear' })
      if (!status) throw Error('PRIVATE_TRANSPORT_ERROR')
      return Response.json({ error: { message: 'PRIVATE_PROVIDER_ERROR' } }, { status })
    } })
    toggle(root, 'Earlier 1')
    review(root)
    await tick()
    const crop = find(root, 'img')
    const send = authorize(root)
    await tick()
    assert.equal(calls, 1)
    assert.equal(send.disabled, true)
    assert.equal(find(root, 'img'), crop)
    assert.match(text(root), expected)
    assert.doesNotMatch(text(root), /PRIVATE_.*ERROR/)
    assert.equal(all(root, node => node.type === 'password')[0].value, '')
    authorize(root)
    await tick()
    assert.equal(calls, 2)
    assert.equal(find(root, 'textarea').value, '')
  })
})

test('replacing a rejected session key in Chat only changes one request', async t => {
  const aiSession = {}
  const replacement = key + '-replacement'
  const sentWith = []
  const options = { aiSession, fetchMock: async (_, init) => {
    sentWith.push(init.headers.Authorization)
    return sentWith.length === 1 ? new Response(null, { status: 401 }) : reply()
  } }
  const settings = mountScreen(t, mountAISettings, options)
  type(all(settings.root, node => node.type === 'password')[0], key)
  action(settings.root, 'Use until lock').click()
  settings.cleanup()
  const { root } = mount(t, options)
  review(root)
  const send = action(root, 'Send to OpenAI')
  send.click()
  await tick()
  assert.equal(send.disabled, true)
  const field = all(root, node => node.type === 'password')[0]
  assert.equal(field.value, '')
  type(field, replacement)
  assert.equal(sentWith.length, 1)
  send.click()
  await tick()
  assert.equal(field.value, '')
  assert.deepEqual(sentWith, ['Bearer ' + key, 'Bearer ' + replacement])
  assert.equal(aiSession.readAI().key, key)
})

test('a revoked device key blocks Chat before dispatch and preserves the question', async t => {
  let calls = 0, checks = 0
  const aiSession = {}
  const privateData = {
    history: async () => ({ limit: 0 }),
    dispatchWithKey: async () => { checks++; throw Error('PRIVATE_TRANSACTION_ERROR') },
  }
  const { root } = mount(t, { aiSession, privateData, fetchMock: () => { calls++ } })
  Object.assign(aiSession.readAI(), { device: true, key, savedRevision: crypto.randomUUID() })
  review(root)
  action(root, 'Send to OpenAI').click()
  await tick()
  assert.equal(calls, 0)
  assert.equal(checks, 1)
  assert.equal(find(root, 'textarea').value, 'QUESTION_ONE')
  assert.match(text(root), /Nothing sent/)
  assert.doesNotMatch(text(root), /PRIVATE_TRANSACTION_ERROR/)
})

test('cancel after a lost connection still warns to check usage', async t => {
  const { root } = mount(t, { fetchMock: async () => { throw Error('OFFLINE') } })
  review(root)
  authorize(root)
  await tick()
  action(root, 'Cancel').click()
  assert.match(text(root), /Check your connection and API usage/)
  assert.doesNotMatch(text(root), /Nothing sent/)
  assert.equal(find(root, 'textarea').value, 'QUESTION_ONE')
})

test('a quick failed Chat request cannot be sent twice by tapping Send again', async t => {
  let attempts = 0
  const aiSession = {}
  const { root } = mount(t, { aiSession, fetchMock: async () => {
    if (++attempts === 1) throw Error('LOST_ACK')
    return reply()
  } })
  aiSession.readAI().key = key
  review(root)
  const send = action(root, 'Send to OpenAI')
  send.click()
  await tick()
  send.click()
  await tick()
  assert.equal(attempts, 1)
  assert.equal(aiSession.readAI().usage.length, 1)
  assert.equal(aiSession.readAI().chat.turns.length, 0)
  assert.equal(send.disabled, true)
  toggle(root, 'another request')
  assert.equal(send.disabled, false)
  const model = find(root, 'select')
  model.value = 'gpt-6-luna'
  model.dispatchEvent(new Event('change'))
  assert.equal(send.disabled, true)
  toggle(root, 'another request')
  send.click()
  await tick()
  assert.equal(attempts, 2)
  assert.equal(aiSession.readAI().usage.length, 2)
  assert.equal(aiSession.readAI().chat.turns.length, 1)
})

test('Chat timeout releases the draft even when the selection check or transport stalls', async t => {
  for (const phase of ['before', 'sent', 'after']) await t.test(phase, async t => {
    const timeout = new AbortController()
    t.mock.method(AbortSignal, 'timeout', () => timeout.signal)
    const pending = Promise.withResolvers()
    const aiSession = {}
    let requests = 0
    const { root } = mount(t, {
      aiSession,
      assertCurrent: async () => {
        if (phase === (requests ? 'after' : 'before')) await pending.promise
      },
      fetchMock: async () => {
        requests++
        if (phase === 'sent') await pending.promise
        return reply({ p1: 'clear' })
      },
    })
    toggle(root, 'Earlier 1')
    review(root)
    await tick()
    type(all(root, node => node['aria-label'] === 'Trim bottom')[0], '15')
    await tick()
    authorize(root)
    await tick()
    timeout.abort(new DOMException('Time limit', 'TimeoutError'))
    await tick()
    assert.equal(find(root, 'textarea')?.value, 'QUESTION_ONE')
    assert.match(text(root), phase === 'before' ? /Nothing sent/ : /Check OpenAI usage/)
    if (phase === 'after') assert.match(aiSession.readAI().usage[0].usage, /345 input tokens/)
    review(root, 'NEW_DRAFT')
    await tick()
    assert.equal(Number(all(root, node => node['aria-label'] === 'Trim bottom')[0].value), 15)
    pending.resolve()
    await tick()
    assert.equal(requests, phase === 'before' ? 0 : 1)
    assert.equal(aiSession.readAI().chat.turns.length, 0)
    assert.match(text(root), /NEW_DRAFT/)
  })
})

test('leaving a failed Chat review keeps the billing warning and draft without reattaching photos', async t => {
  const aiSession = {}
  const initial = fixture()
  const options = { sessionIds: ['PRIVATE_1'], views: ['crown'] }
  let attempts = 0
  const config = { aiSession, initial, options, fetchMock: async (_, init) => {
    if (++attempts === 1) throw Error('LOST_ACK')
    assert.deepEqual(JSON.parse(init.body).input[0].content, [{ type: 'input_text', text: '{"question":"QUESTION_ONE"}' }])
    return reply()
  } }
  const chat = mount(t, config)
  review(chat.root)
  await tick()
  authorize(chat.root)
  await tick()
  chat.controller.abort()
  const { root } = mount(t, config)
  assert.equal(find(root, 'textarea').value, 'QUESTION_ONE')
  assert.match(text(root), /Check your connection and API usage/)
  assert.equal(all(root, node => node.checked).length, 0)
  action(root, 'Review before sending').click()
  authorize(root)
  await tick()
  assert.equal(attempts, 2)
  assert.equal(aiSession.readAI().chat.turns.length, 1)
})

test('a removed manual Chat selection cannot survive as invisible context after cancel', async t => {
  const { root, journal } = mount(t)
  toggle(root, 'Earlier 1')
  review(root)
  await tick()
  journal().sessions[0].history = []
  action(root, 'Cancel').click()
  assert.equal(find(root, 'textarea').value, 'QUESTION_ONE')
  assert.equal(action(root, 'Review before sending').disabled, true)
  assert.match(text(root), /selection changed/)
  action(root, 'Choose new context').click()
  assert.equal(action(root, 'Review before sending').disabled, false)
})

test('Chat points to the exact invalid crop and requires a visible trim before sending', async t => {
  const { root } = mount(t)
  toggle(root, 'Earlier 1')
  toggle(root, 'PRIVATE_LABEL')
  review(root)
  await tick()
  type(all(root, node => node.type === 'password')[0], key)
  const trim = all(root, node => node['aria-label'] === 'Trim bottom')[1]
  type(trim, '0')
  await tick()
  const jump = action(root, 'Check photo P2')
  assert.equal(jump?.hidden, false)
  assert.equal(action(root, 'Send to OpenAI').disabled, true)
  jump.click()
  assert.equal(document.activeElement, all(root, node => node.tag === 'figure')[1])
  assert.match(text(root), /trim at least one edge/)
  assert.ok(all(root, node => node.textContent === 'Prepare again').every(node => node.hidden))
  type(trim, '20')
  await tick()
  assert.equal(jump.hidden, true)
  assert.equal(action(root, 'Send to OpenAI').disabled, false)
})

test('composer choices apply to the reviewed request only and New chat clears context after confirmation', async t => {
  const requests = []
  const aiSession = {}
  const { root } = mount(t, { aiSession, fetchMock: async (_, init) => {
    requests.push(JSON.parse(init.body))
    return requests.length === 1 ? reply({ p1: 'clear' }) : reply()
  } })
  const sheet = name => all(root, item => item.tag === 'dialog' && item['aria-label'] === name)[0]
  mockDialogs(root)
  assert.equal(action(root, 'Review before sending').disabled, true)
  assert.match(find(root, 'img').src, /chat-camera\.png$/)
  action(root, 'Choose journal photos').click()
  assert.equal(sheet('Context').open, true)
  assert.equal(document.activeElement.textContent, 'Journal photos')
  toggle(root, 'Earlier 1')
  toggle(root, 'PRIVATE_LABEL')
  toggle(root, 'Earlier 1', false)
  action(sheet('Context'), 'Done').click()
  action(root, 'GPT 6.2 Sol').click()
  const modelDialog = sheet('Chat model')
  assert.equal(modelDialog.open, true)
  const [model, effort] = all(modelDialog, item => item.tag === 'select')
  model.value = 'gpt-6-luna'
  model.dispatchEvent(new Event('change'))
  effort.value = 'low'
  effort.dispatchEvent(new Event('change'))
  action(modelDialog, 'Done').click()
  assert.ok(action(root, 'GPT 6 Luna'))
  review(root, 'First turn')
  await tick()
  assert.equal(requests.length, 0)
  authorize(root)
  await tick()
  assert.equal(requests[0].model, 'gpt-6-luna')
  assert.equal(requests[0].reasoning.effort, 'low')
  assert.equal(aiSession.readAI().model, 'gpt-6.2-sol')
  assert.equal(aiSession.readAI().effort, 'medium')
  assert.deepEqual(requests[0].input[0].content.filter(part => part.image_url).map(part => part.image_url), [jpeg('ZOOM')])

  mockDialogs(root)
  action(root, 'Chat history').click()
  assert.equal(sheet('Chat history').open, true)
  action(sheet('Chat history'), 'First turn').click()
  assert.equal(document.activeElement.tag, 'article')
  action(root, 'Context').click()
  toggle(root, '1 · First turn')
  toggle(root, 'Earlier 1')
  action(sheet('Context'), 'Done').click()
  type(find(root, 'textarea'), 'DRAFT_MARKER')
  action(root, 'New chat').click()
  const restart = sheet('Start a new chat?')
  assert.equal(restart.open, true)
  action(restart, 'Cancel').click()
  assert.equal(find(root, 'textarea').value, 'DRAFT_MARKER')
  assert.equal(all(root, item => item.checked).length, 2)
  action(root, 'New chat').click()
  action(restart, 'Start new chat').click()
  assert.equal(find(root, 'textarea').value, '')
  assert.equal(all(root, item => item.checked).length, 0)
  assert.equal(aiSession.readAI().chat.turns.length, 0)
  review(root, 'Clean turn')
  authorize(root)
  await tick()
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[1].input[0].content, [{ type: 'input_text', text: '{"question":"Clean turn"}' }])
})

test('Chat asks by default, remembers only at dispatch and offers a one-off preview without changing the shortcut', async t => {
  const { vault, values } = reviewStorage(t)
  const ctx = { vault, aiSession: {}, demo: false }
  sessionFor(ctx).key = key
  const requests = []
  const { root } = mount(t, { ...ctx, fetchMock: async (_, options) => {
    requests.push(options.body)
    return reply()
  } })
  review(root)
  toggle(root, 'Don’t ask again for text chat')
  action(root, 'Cancel').click()
  assert.equal(find(root, 'textarea').value, 'QUESTION_ONE')
  assert.equal(values.size, 0)
  review(root)
  action(root, 'Send to OpenAI').click()
  await tick()
  assert.equal(values.size, 0)
  review(root, 'SECOND')
  toggle(root, 'Don’t ask again')
  action(root, 'Send to OpenAI').click()
  await tick()
  assert.equal(values.size, 1)
  assert.doesNotMatch(JSON.stringify([...values]), /SECOND|QUESTION_ONE|sk-/)
  type(find(root, 'textarea'), 'THIRD')
  action(root, 'Preview').click()
  action(root, 'Cancel').click()
  assert.equal(requests.length, 2)
  toggle(root, 'Earlier 1')
  assert.ok(action(root, 'Review before sending'))
  toggle(root, 'Earlier 1', false)
  const direct = action(root, 'Send to OpenAI')
  direct.click()
  direct.click()
  await tick()
  assert.equal(requests.length, 3)
  assert.match(requests[2], /THIRD/)
  assert.doesNotMatch(requests[2], /QUESTION_ONE|SECOND|image_url/)
  assert.equal(reviewChoice(ctx, 'analysis').skip, false)
  assert.equal(reviewChoice({vault: { storageId: 'another' }}, 'text').skip, false)
  assert.equal(reviewChoice({vault, demo: true}, 'text').skip, false)
})

test('direct photo Chat crops the selected version and blocks a revoked send during preflight', async t => {
  const { vault } = reviewStorage(t)
  const ctx = { vault, aiSession: {}, demo: false }
  sessionFor(ctx).key = key
  reviewChoice(ctx, 'photos').remember()
  let calls = 0
  const check = Promise.withResolvers()
  const { root, drawing } = mount(t, { ...ctx, assertCurrent: () => check.promise, fetchMock: async (_, options) => {
    calls++
    assert.ok(options.body.includes(jpeg('OLD')))
    assert.doesNotMatch(options.body, /PRIVATE|SOURCE/)
    return reply({p1: 'glare'})
  } })
  toggle(root, 'Earlier 1')
  type(find(root, 'textarea'), 'Selected only')
  action(root, 'Send to OpenAI').click()
  await tick()
  assert.deepEqual(drawing[0].slice(0, 4), [0, 0, 1000, 563])
  reviewChoice(ctx, 'photos').restore()
  check.resolve()
  await tick()
  assert.equal(calls, 0)
  assert.match(text(root), /Nothing sent. Review settings changed/)
  action(root, 'Send to OpenAI').click()
  await tick()
  assert.equal(calls, 1)
  assert.ok(action(root, 'Review before sending'))
})

test('a failed preference write preserves the reviewed Chat question and allows sending once', async t => {
  const { vault, storage } = reviewStorage(t)
  storage.setItem = () => { throw Error('PRIVATE_STORAGE_ERROR') }
  let calls = 0
  const { root } = mount(t, { vault, fetchMock: async () => { calls++; return reply() } })
  review(root)
  toggle(root, 'Don’t ask again')
  authorize(root)
  await tick()
  assert.equal(calls, 0)
  assert.match(text(root), /Could not save your choice/)
  assert.doesNotMatch(text(root), /PRIVATE_STORAGE_ERROR/)
  authorize(root)
  await tick()
  assert.equal(calls, 1)
  assert.ok(action(root, 'Review before sending'))
})
