import { loadReports } from './ai-kept.mjs'
import { copyLabel, copyNote } from './photo-copies.mjs'
import { showPhoto } from './photo-loader.mjs'
import {AREAS, angleNames, checkInPair, esc, newestFirst, today, VIEWS} from './shared.mjs'
import {selectionSource, openSelection} from './compare-selection.mjs'
import {changeLabel, dateText, readingLabel, trendSummaries} from './trends.mjs'
import {showGallery} from './journal-gallery.mjs'
import {EVENT_NAMES, recordedReadings} from './insights-data.mjs'
import {eventDate,eventNote} from './event-date.mjs'
import {nextCheckIn,reminderDays} from './journal-home.mjs'

export function overviewPair(journal, selectedId, requested) {
  const sessions = newestFirst(journal)
  const index = selectedId === undefined ? 0 : sessions.findIndex(row => row.id === selectedId)
  const pair = checkInPair(sessions,index,sessions.find(row => row.id === journal.prefs.baseline))
  if (!pair) return
  const {current,reference,pinned} = pair
  const views = [...new Set([...Object.keys(current.photos), ...Object.keys(reference?.photos ?? {})])]
  if (requested && !views.includes(requested) && Object.hasOwn(angleNames(journal),requested)) views.push(requested)
  return {sessions, current, index, reference, pinned, views}
}

export function filterCheckIns(sessions, names, {query='', from='', to='', includeNotes=true, titles} = {}) {
  const normalized = query.toLowerCase().trim()
  const ordinal = titles && normalized.match(/\bcheck[- ]in\s+(\d+)\b/)
  const queryText = (ordinal ? normalized.replace(ordinal[0], '').replace(/·\s*$/, '') : normalized).trim()
  const date = queryText.match(/^([a-z]+)\s+(\d{1,2})(?:,?\s+(\d{4}))?$/)
  const months = ['january','february','march','april','may','june','july','august','september','october','november','december']
  const month = date ? months.findIndex(name => name === date[1] || name.slice(0,3) === date[1]) + 1 : 0
  const terms = queryText.split(/\s+/)
  const calendar = new Intl.DateTimeFormat('en-US',{dateStyle:'long',timeZone:'UTC'})
  return sessions.filter(s => {
    const days = [s.date, ...(s.events || []).map(event => eventDate(event, s))]
    if (!days.some(day => (!from || day >= from) && (!to || day <= to))) return false
    if (!normalized) return true
    const title = titles?.get(s.id)
    if (ordinal && !title?.endsWith(' · Check-in '+ordinal[1])) return false
    if (month) {
      return days.some(day => {
        const [year,m,d] = day.split('-')
        return Number(m) === month && Number(d) === Number(date[2]) && (!date[3] || year === date[3])
      })
    }
    const text = [s.date, title, calendar.format(Date.parse(s.date)), s.condition, includeNotes ? s.notes : '', ...Object.keys(s.photos).flatMap(view => [names[view], AREAS[view]]), ...recordedReadings(s).map(({words}) => words),
      ...(s.events || []).flatMap(event => [event.type, EVENT_NAMES[event.type], eventDate(event, s), calendar.format(Date.parse(eventDate(event, s))), includeNotes ? eventNote(event) : ''])].join(' ').toLowerCase()
    return terms.every(term => text.includes(term))
  })
}

export function overviewTrends(journal) {
  // A recorded value may lack a drawable series, e.g. a category or same-day repeats.
  return trendSummaries(journal).filter(item => item.date).slice(0, 6)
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
  const date = nextCheckIn(latest, reminderDays(ctx))
  return date ? (date <= today() ? 'Check-in due now' : 'Next check-in · '+dateText(date)) : ''
}

export function mountOverview(root, ctx, icon) {
  const journal = ctx.get()
  // Coming back to the latest check-in shows whichever is latest now, even without the earlier angle.
  if (ctx.options.latest && !overviewPair(journal, undefined, ctx.options.view)?.views.includes(ctx.options.view)) delete ctx.options.view
  const pair = overviewPair(journal, ctx.options.sessionId, ctx.options.view)
  if (!pair || ctx.options.view && !pair.views.includes(ctx.options.view)) {
    root.innerHTML = '<p>This check-in or angle is no longer available.</p><button>View journal</button>'
    root.querySelector('button').onclick = () => ctx.go('journal')
    return
  }
  const {sessions, current, index, reference, pinned, views} = pair
  const source = selectionSource(journal)
  const {viewNames:names, sessionNames:labels} = source
  const trends = overviewTrends(journal)
  const due = reminder(ctx, sessions[0].date)
  const go = (page, options) => () => ctx.go(page, options)
  const find = selector => root.querySelector(selector)
  const title = reference ? pinned ? 'Since your starting photo' : 'Since the check-in before' : 'First check-in'
  root.className = 'stack overview'
  root.innerHTML = `
    <header class="hm-heading">
      <div class="day-title"><div class="row"><h1>${esc(labels.get(current.id))}</h1>
        <div class="day-switch">
          <button class="quiet" aria-label="Older check-in" ${index+1===sessions.length?'disabled':''}>‹</button>
          <select aria-label="Choose check-in">${sessions.map((s,i)=>'<option value="'+i+'" '+(i===index?'selected':'')+'>'+esc(labels.get(s.id))+'</option>').join('')}</select>
          <button class="quiet" aria-label="Newer check-in" ${index===0?'disabled':''}>›</button>
        </div>
      </div><p class="hint">${index===0?'Latest check-in':'Earlier check-in'} · ${Object.keys(current.photos).length} ${Object.keys(current.photos).length===1?'photo':'photos'}</p></div>
      <button class="primary" id="new">${icon('capture')}${journal.draft?'Resume draft':'New check-in'}</button>
    </header>
    <section class="hm-overview" id="unsaved-report" hidden><span>Your AI report is not saved yet. Open it to save or discard it.</span><button class="primary">Open report</button></section>
    <section class="overview-hero">
      <div class="stack overview-info">
        <h2>${title}</h2>
        <label><span>Angle</span><select id="angle">${views.map((v,i)=>'<option value="'+i+'">'+esc(names[v])+'</option>').join('')}</select></label>
        <p id="pair-note" class="hint"></p>
        <div class="row"><button class="primary" id="pair-open"></button><button class="quiet" id="review">AI review</button></div>
      </div>
      <div class="overview-photos" id="photos"></div>
    </section>
    <div class="overview-columns">
      <section class="stack">
        <div class="hm-heading"><h2>Recent check-ins</h2><button class="quiet" id="all-dates">View journal ›</button></div>
        <div class="recent-list"></div>
        <button class="quiet" id="schedule">${esc(due || 'Set a reminder')}</button>
      </section>
      <section class="stack">
        <div class="hm-heading"><h2>Tracked trends</h2><button class="quiet" id="custom">Customize</button></div>
        <div class="reading-list">${trends.length?'':'<p>Add a measurement or rating in Trends to see it here.</p>'}</div>
        <button class="quiet" id="all-trends">View Trends ›</button>
      </section>
    </div>`
  const latest = () => ctx.aiSession?.readAI?.()?.unsaved.at(-1)
  const offer = () => { if (!ctx.signal?.aborted) find('#unsaved-report').hidden = !latest() }
  offer()
  find('#unsaved-report button').onclick = () => ctx.go('ai', { report: latest() })
  void loadReports(ctx).then(offer)
  const select = find('.day-switch select')
  function step(i) {
    // Keep the angle while stepping through dates, unless that date lacks it.
    const view = views[Number(find('#angle').value)]
    ctx.go('overview',{sessionId:sessions[i].id,...(sessions[i].photos[view]?{view}:{}),focusDate:true})
  }
  if (ctx.options.focusDate) {
    delete ctx.options.focusDate
    queueMicrotask(() => { if (!ctx.signal.aborted) select.focus({preventScroll:true}) })
  }
  select.onchange = () => step(Number(select.value))
  find('.day-switch button').onclick = () => step(index+1)
  find('.day-switch button:last-child').onclick = () => step(index-1)
  find('#new').onclick = go('capture')
  find('#custom').onclick = go('insights',{customize:true})
  find('#all-trends').onclick = go('insights')
  find('#all-dates').onclick = go('journal')
  find('#schedule').onclick = go('settings',{section:'reminders'})
  if (ctx.demo) find('#schedule').hidden = true
  const urls = new Map()
  function clear() {
    for (const url of urls.values()) URL.revokeObjectURL(url)
    urls.clear()
  }
  function image(photo, view) {
    const img = document.createElement('img')
    img.alt = names[view]
    if (!urls.has(photo.blob)) urls.set(photo.blob, URL.createObjectURL(photo.blob))
    img.src = urls.get(photo.blob)
    showPhoto(img, photo, ctx.signal)
    return img
  }
  const angle = find('#angle')
  ctx.snapshot = () => ({ ...(index ? { sessionId: current.id } : { latest: true }), view: views[Number(angle.value)] })
  const requested = ctx.options.view
  if (requested && views.includes(requested)) angle.value = String(views.indexOf(requested))
  function showPhotos() {
    clear()
    const view = views[Number(angle.value)]
    ctx.options.view = view
    const rows = reference ? [reference, current] : [current]
    const open = () => openSelection(ctx,source,'compare',rows,[view])
    const missing = rows.every(row=>!row.photos[view])
    const photos = find('#photos')
    photos.replaceChildren()
    const gallery = rows.filter(row => row.photos[view]).map(row => ({
      row, name:labels.get(row.id), photo:row.photos[view],
    }))
    const enlarge = row => {
      for (const item of gallery) item.url = urls.get(item.row.photos[view].blob)
      showGallery(root, ctx, names[view], gallery, gallery.findIndex(item => item.row === row))
    }
    for (const row of rows) {
      const item = document.createElement('button')
      const photo = row.photos[view]
      const label = labels.get(row.id)
      item.innerHTML = '<span>'+esc(label)+(copyLabel(photo)&&' · '+copyLabel(photo))+'</span>'
      if (photo) {
        item.prepend(image(photo, view))
      } else {
        const placeholder = document.createElement('strong')
        placeholder.textContent = 'No '+names[view]+' photo'
        item.prepend(placeholder)
      }
      item.disabled = !photo
      item.title = 'Enlarge photo'
      item.onclick = () => enlarge(row)
      photos.append(item)
    }
    const recent = find('.recent-list')
    recent.replaceChildren()
    for (const row of sessions.slice(0, 4)) {
      const button = document.createElement('button')
      const photo = row.photos[view]
      const count = Object.keys(row.photos).length
      const detail = count + (count === 1 ? ' photo' : ' photos') +
        (photo ? copyLabel(photo) && ' · ' + copyLabel(photo) : ' · No ' + names[view] + ' photo')
      button.innerHTML = '<span>'+esc(labels.get(row.id))+'<small>'+esc(detail)+'</small></span>›'
      if (photo) {
        const thumb = image(photo, view)
        thumb.alt = ''
        button.prepend(thumb)
      }
      button.onclick = go('journal',{sessionId:row.id})
      recent.append(button)
    }
    const complete = reference && rows.every(row => row.photos[view])
    const main = find('#pair-open')
    main.disabled = missing
    main.innerHTML = icon('compare')+(complete ? 'Compare' : 'View photo')
    main.onclick = complete ? open : () => enlarge(gallery[0].row)
    const review = find('#review')
    // Review exactly the photos shown beside the button.
    const shown = rows.filter(row => row.photos[view])
    review.setAttribute('aria-label','AI review · '+names[view]+' · '+shown.map(row => labels.get(row.id)).join(' and '))
    review.disabled = missing
    review.onclick = () => openSelection(ctx,source,'ai',shown,[view],
      shown.length > 1 ? {baselineId:reference.id} : {})
    const note = missing ? 'No photos for this angle. Choose another angle or date.' :
      !reference ? 'Repeat this angle at your next check-in.' :
      rows.some(row=>!row.photos[view]) ? 'Only one date has this angle.' :
      rows.some(row=>row.condition==='unknown') ? 'It was not noted if hair was dry or wet on '+rows.filter(row=>row.condition==='unknown').map(row=>labels.get(row.id)).join(' or ')+'.' :
      reference.condition !== current.condition ? 'Hair was not equally dry. Compare with care.' : 'Both photos · '+current.condition+' hair'
    // A smaller photo with its full version in Drive is normal. Explain only the others.
    const copies = [...new Set(shown.map(row => copyLabel(row.photos[view]) && copyNote(row.photos[view])).filter(Boolean))]
    // Long or duplicate custom names can lose their identifying suffix in a native picker.
    find('#pair-note').textContent = [(Object.hasOwn(VIEWS, view) ? '' : names[view]+' · ')+note, ...copies].join(' ')
  }
  angle.onchange = showPhotos
  showPhotos()
  for (const item of trends) {
    const button = document.createElement('button')
    const detail = readingLabel(item,names), change = changeLabel(item)
    button.innerHTML = '<span>'+esc(item.name)+'<small>'+esc(detail)+'</small></span>'+
      sparkline(item.points)+'<span>'+esc(item.latest)+(change?'<small>'+esc(change)+'</small>':'')+'</span>'
    button.onclick = go('insights',{metric:item.id,view:item.view})
    find('.reading-list').append(button)
  }
  return clear
}
