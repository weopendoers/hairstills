import {angleNames, esc, sorted, today} from './shared.mjs'
import {sessionLabels, selectionSource, openSelection} from './compare-selection.mjs'
import {trendSummaries} from './trends.mjs'
import {EVENT_NAMES} from './insights-data.mjs'
import {nextCheckIn} from './journal-home.mjs'

export function overviewPair(journal, selectedId, requested) {
  const sessions = sorted(journal)
  const index = selectedId === undefined ? 0 : sessions.findIndex(row => row.id === selectedId)
  const current = sessions[index]
  if (!current) return
  const baseline = sessions.find(row => row.id === journal.prefs.baseline)
  const reference = baseline && baseline !== current ? baseline : sessions[index + 1]
  const views = [...new Set([...Object.keys(current.photos), ...Object.keys(reference?.photos ?? {})])]
  if (requested && !views.includes(requested) && Object.hasOwn(angleNames(journal),requested)) views.push(requested)
  return {sessions, current, index, reference, pinned: !!reference && baseline === reference, views}
}

export function filterCheckIns(sessions, names, {query='', from='', to='', includeNotes=true} = {}) {
  const terms = query.toLowerCase().trim().split(/\s+/)
  const calendar = new Intl.DateTimeFormat('en-US',{dateStyle:'long',timeZone:'UTC'})
  return sessions.filter(s => {
    if (from && s.date < from || to && s.date > to) return false
    if (!query.trim()) return true
    const text = [s.date, calendar.format(Date.parse(s.date)), s.condition, includeNotes ? s.notes : '', ...Object.keys(s.photos).map(view => names[view]),
      ...(s.events || []).flatMap(event => [event.type, EVENT_NAMES[event.type], includeNotes ? event.note : ''])].join(' ').toLowerCase()
    return terms.every(term => text.includes(term))
  })
}

function sparkline(values) {
  if (!values || values.length < 2) return ''
  const data = values.slice(-16)
  const low = Math.min(...data), span = Math.max(...data) - low
  const y = n => span ? 31 - 26 * (n-low)/span : 18
  const points = data.map((n,i) => (4 + i*98/(data.length-1)) + ',' + y(n))
  return '<svg aria-hidden="true" viewBox="0 0 106 36"><polyline points="'+points.join(' ')+'"/><circle cx="102" cy="'+y(data.at(-1))+'" r="3"/></svg>'
}

function reminder(ctx, latest) {
  if (ctx.demo || !ctx.vault?.storageId) return ''
  try {
    const date = nextCheckIn(latest, Number(localStorage.getItem('hair-stills-reminder-'+ctx.vault.storageId)))
    return date ? (date <= today() ? 'Check-in due' : 'Next check-in · '+date) : ''
  } catch { return '' }
}

export function mountOverview(root, ctx, icon) {
  const journal = ctx.get()
  const pair = overviewPair(journal, ctx.options.sessionId, ctx.options.view)
  if (!pair || ctx.options.view && !pair.views.includes(ctx.options.view)) {
    root.innerHTML = '<p>This check-in or angle is no longer available.</p><button>View journal</button>'
    root.querySelector('button').onclick = () => ctx.go('journal')
    return
  }
  const {sessions, current, index, reference, pinned, views} = pair
  const names = angleNames(journal), labels = sessionLabels(journal)
  const source = selectionSource(journal)
  const trends = trendSummaries(journal).slice(0,6)
  const due = reminder(ctx, sessions[0].date)
  const go = (page, options) => () => ctx.go(page, options)
  const find = selector => root.querySelector(selector)
  const title = reference ? pinned ? 'Baseline comparison' : 'Previous check-in' : 'First check-in'
  root.className = 'stack overview'
  root.innerHTML = `
    <header class="hm-heading">
      <div class="day-title"><div class="row"><h1>${esc(labels.get(current.id))}</h1>
        <div class="day-switch">
          <button class="quiet" aria-label="Older check-in" ${index+1===sessions.length?'disabled':''}>‹</button>
          <select aria-label="Choose check-in">${sessions.map((s,i)=>'<option value="'+i+'" '+(i===index?'selected':'')+'>'+esc(labels.get(s.id))+'</option>').join('')}</select>
          <button class="quiet" aria-label="Newer check-in" ${index===0?'disabled':''}>›</button>
        </div>
      </div><p class="hint">${index===0?'Latest check-in':'Earlier check-in'} · ${Object.keys(current.photos).length} ${Object.keys(current.photos).length===1?'photo':'photos'}${current.condition!=='unknown'?' · '+esc(current.condition)+' hair':''}</p></div>
      <button class="primary" id="new">${icon('plus')}${journal.draft?'Resume draft':'New check-in'}</button>
    </header>
    <section class="overview-hero">
      <div class="stack overview-info">
        <h2>${title}</h2>
        <label>Angle<select id="angle">${views.map((v,i)=>'<option value="'+i+'">'+esc(names[v])+'</option>').join('')}</select></label>
        <p id="pair-note" class="hint"></p>
        <div class="row"><button class="primary" id="pair-open">${icon('compare')}${reference?'Compare':'View photo'}</button><button id="review">AI review</button></div>
      </div>
      <div class="overview-photos" id="photos"></div>
    </section>
    <div class="overview-columns">
      <section class="panel stack">
        <div class="hm-heading"><h2>${icon('insights')} Tracked trends</h2><button class="quiet" id="custom">Customize</button></div>
        <div class="reading-list"></div>
        <button class="quiet" id="all-trends">View Trends ›</button>
      </section>
      <section class="panel stack">
        <div class="hm-heading"><h2>${icon('journal')} Recent check-ins</h2><button class="quiet" id="all-dates">View journal ›</button></div>
        <div class="recent-list"></div>
        <button class="quiet" id="schedule">${esc(due || 'Set a reminder')}</button>
      </section>
    </div>`
  const select = find('.day-switch select')
  const step = i => ctx.go('overview',{sessionId:sessions[i].id,view:views[Number(find('#angle').value)]})
  select.onchange = () => step(Number(select.value))
  find('.day-switch button').onclick = () => step(index+1)
  find('.day-switch button:last-child').onclick = () => step(index-1)
  find('#new').onclick = go('capture')
  find('#custom').onclick = go('insights',{customize:true})
  find('#all-trends').onclick = go('insights')
  find('#all-dates').onclick = go('journal')
  find('#schedule').onclick = go('journal',{layout:true})
  if (ctx.demo) find('#schedule').hidden = true
  const urls = []
  function clear() { for (const url of urls.splice(0)) URL.revokeObjectURL(url) }
  const angle = find('#angle')
  const requested = ctx.options.view
  if (requested && views.includes(requested)) angle.value = String(views.indexOf(requested))
  function showPhotos() {
    clear()
    const view = views[Number(angle.value)]
    const rows = reference ? [reference, current] : [current]
    const open = () => openSelection(ctx,source,'compare',rows,[view])
    const missing = rows.every(row=>!row.photos[view])
    const photos = find('#photos')
    photos.replaceChildren()
    for (const row of rows) {
      const item = document.createElement('button')
      const photo = row.photos[view]
      const label = labels.get(row.id)
      item.innerHTML = '<span>'+esc(label)+(photo?.remote?.preview?' · Preview':'')+'</span>'
      if (photo) {
        const img = document.createElement('img')
        img.alt = names[view]
        img.src = URL.createObjectURL(photo.blob)
        urls.push(img.src)
        item.prepend(img)
      } else {
        const placeholder = document.createElement('strong')
        placeholder.textContent = 'No '+names[view]+' photo'
        item.prepend(placeholder)
      }
      item.disabled = !photo
      item.onclick = open
      photos.append(item)
    }
    find('#pair-open').disabled = missing
    find('#pair-open').onclick = open
    find('#review').disabled = !current.photos[view]
    find('#review').onclick = () => openSelection(ctx,source,'ai',[current],[view])
    find('#pair-note').textContent = missing ? 'No photos for this angle. Choose another angle or date.' :
      !reference ? 'Repeat this angle at your next check-in.' :
      rows.some(row=>!row.photos[view]) ? 'Only one date has this angle.' :
      rows.some(row=>row.condition==='unknown') ? 'Hair condition was not recorded.' :
      reference.condition !== current.condition ? 'Hair conditions differ. Compare with care.' : 'Both photos · '+current.condition+' hair'
  }
  angle.onchange = showPhotos
  showPhotos()
  for (const item of trends) {
    const button = document.createElement('button')
    const detail = [names[item.view],item.source,item.date].filter(Boolean).join(' · ')
    button.innerHTML = '<span>'+esc(item.name)+'<small>'+esc(detail || 'Add a reading')+'</small></span>'+
      sparkline(item.points)+'<span>'+esc(item.latest)+'<small>'+esc(item.change)+'</small></span>'
    button.onclick = go('insights',{metric:item.id,view:item.view})
    find('.reading-list').append(button)
  }
  if (!trends.length) find('.reading-list').textContent = 'Choose measurements to follow over time.'
  for (const row of sessions.slice(0,4)) {
    const button = document.createElement('button')
    button.innerHTML = '<span>'+esc(labels.get(row.id))+'<small>'+esc(Object.keys(row.photos).length===1?'1 photo':Object.keys(row.photos).length+' photos')+'</small></span>›'
    button.onclick = go('journal',{sessionId:row.id})
    find('.recent-list').append(button)
  }
  return clear
}
