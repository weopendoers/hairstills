import {emptyJournal,STANDARD_VIEWS} from './shared.mjs'

const sampleId = number => 'b8bb82e1-1e3b-4a7e-89d5-' + String(number).padStart(12, '0')
const dates = ['2026-01-08', '2026-04-09', '2026-07-08']
const observations = [
  [['02','top',1], ['04','part',1], ['10','crown',3], ['16','part',1], ['21','',3], ['23','',0], ['32','',52.4]],
  [['02','top',2], ['21','',2], ['32','',51.8]],
  [['02','top',1], ['04','part',1], ['10','crown',3], ['16','part',2], ['21','',1], ['23','',0], ['32','',53.1]],
]

// Only one fictional subject appears across dates. Earlier trend examples
// reuse the dry shots. The center part has its own close-up on each date.
async function samplePhotos() {
  const [guide, history] = await Promise.all(['./guide-long.jpg','./sample-history.jpg'].map(async path => {
    const image = new Image()
    image.src = new URL(path,import.meta.url).href
    await image.decode()
    return image
  }))
  const dry = { front:0, top:1, back:2, crown:6, part:7 }
  const damp = { front:3, top:4, back:5 }
  const recent = { front:0, top:1, crown:2, back:3 }
  const blobs = new Map()
  return async function samplePhoto(view,index,id) {
    const sheet = index===2 && view!=='part' ? guide : history
    const cell = sheet===guide ? recent[view] : index===2 ? 8 : (index===1 ? damp : dry)[view]
    if (cell===undefined) throw Error('Missing sample angle.')
    const grid = sheet===guide ? 2 : 3
    const key = grid + '-' + cell
    if (!blobs.has(key)) {
      const canvas = document.createElement('canvas')
      const w = sheet.naturalWidth / grid, h = sheet.naturalHeight / grid
      canvas.width = Math.round(w)-4
      canvas.height = Math.round(h)-4
      canvas.getContext('2d').drawImage(sheet, Math.round(cell%grid*w)+2,
        Math.round(Math.floor(cell/grid)*h)+2, canvas.width, canvas.height, 0,0,canvas.width,canvas.height)
      const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.92))
      if (!blob) throw Error('Could not render the sample photo.')
      blobs.set(key,blob)
    }
    return {id:sampleId(id),blob:blobs.get(key)}
  }
}

export async function sample(){
  const samplePhoto = await samplePhotos()
  const j = emptyJournal()
  for (const [index, date] of dates.entries()) {
    const session = { id: sampleId(index + 1), date, created: Date.parse(date + 'T12:00:00Z'), notes: [
      'First photos. Morning light by the window.',
      'Just washed my hair. I skipped the crown this time.',
      'Same window, dry hair. Comparing with January.',
    ][index], condition: index === 1 ? 'damp' : 'dry', photos: {} }
    const views = index === 1 ? STANDARD_VIEWS.filter(view => view !== 'crown') : [...STANDARD_VIEWS, 'part']
    for (const [angle, view] of views.entries()) {
      session.photos[view] = await samplePhoto(view, index, 10 + index * 10 + angle)
    }
    session.observations = observations[index].map(([metric, view, value]) => ({ metric, view, value }))
    j.sessions.push(session)
  }
  const [jan, apr, jul] = j.sessions
  // Earlier visits fill a year and leave intentional gaps between recorded angles.
  const earlier = []
  for (const [i, length] of [50.2,50.6,51.2,51.6,51.9,52.1].entries()) {
    const date = '2025-' + String(i+7).padStart(2,'0') + '-08'
    const base = 100 + i * 10
    const photos = { top: await samplePhoto('top', i+3, base+1) }
    const readings = [
      {metric:'32', view:'', value:length},
      {metric:'21', view:'', value:[2,2,1,2,3,2][i]},
      {metric:'02', view:'top', value:1, measure:{points:[2,7,12,17,22]}},
    ]
    if (i % 2 === 0) {
      photos.part = await samplePhoto('part', i+3, base+2)
      readings.push({metric:'16', view:'part', value:1})
    }
    earlier.push({id:sampleId(base), date, created:Date.parse(date+'T12:00:00Z'), photos,
      condition:'dry', notes:i === 0?'First check-in in daylight.':'', observations:readings})
  }
  j.sessions.unshift(...earlier)
  apr.events = [
    { type: 'cut', note: 'Trimmed the ends.' },
    { type: 'routine', note: 'Started a lighter styling routine.' },
  ]
  jan.history = [{ view: 'crown', photo: await samplePhoto('crown', 2, 50), date: jan.date, condition: jan.condition }]
  // The sample has pictures of all four, so it follows all four.
  j.prefs.views = [...STANDARD_VIEWS]
  j.prefs.baseline = jan.id
  j.prefs.favorites = ['32', '02', '04', '21', '16']
  // Fictional point counts use the same 25-cell tool as personal observations.
  for (const session of [jan, jul]) {
    session.observations.find(item => item.metric === '02').measure = { points: [2, 7, 12, 17, 22] }
  }
  const finding = (metric, view, value, photos, comparability = 'matched', uncertainty = 'low', issues = []) => ({
    metric, view, value, photoIds: photos.map(photo => photo.id), comparability, uncertainty, issues,
  })
  const addReview = (id, date, sessions, findings, text) => j.reports.push({
    id: sampleId(id), created: Date.parse(date + 'T13:00:00Z'), sessionIds: sessions.map(session => session.id),
    photoIds: [...new Set(findings.flatMap(item => item.photoIds))],
    text: 'Fictional sample review\n\n' + text, model: 'Sample estimate', findings,
  })

  addReview(60, jan.date, [jan],
    [finding('10', 'crown', 3, [jan.history[0].photo], 'single')],
    'The whorl is visible in the earlier January crown photo.')
  addReview(61, apr.date, [jan, apr], [
    finding('02', 'top', null, [jan.photos.top, apr.photos.top], 'unusable', 'high', ['condition']),
  ], 'January and April show the top with dry and with wet hair. The April crown photo is missing.')
  addReview(62, jul.date, [jan, jul], [
    finding('10', 'crown', 2, [jan.photos.crown, jul.photos.crown]),
    finding('07', 'front', 2, [jan.photos.front, jul.photos.front]),
    finding('16', 'part', 3, [jan.photos.part, jul.photos.part], 'matched', 'moderate'),
    finding('02', 'top', 1, [jul.photos.top], 'single'),
  ], 'January and July show similar crown coverage and frontal outlines. The center part may show slightly more gray.')
  return j
}
