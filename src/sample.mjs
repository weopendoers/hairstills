import {emptyJournal,TEMPLATES} from './shared.mjs'

// Small hand-drawn studies for the fictional journal.
export function study(canvas,view,index=0){
  canvas.width=720
  canvas.height=540
  const c=canvas.getContext('2d')
  c.scale(3,3)
  let seed=74+index
  const random=()=>((seed=16807*seed%2147483647)/2147483647)
  const skin='#e3ad88', hair='#392a27', wet=index===1
  function oval(x,y,w,h,fill){
    c.fillStyle=fill;c.beginPath();c.ellipse(x,y,w,h,0,0,2*Math.PI);c.fill()
  }
  function shape(path,fill){
    const p=new Path2D(path)
    c.fillStyle=fill;c.fill(p)
    return p
  }
  function strand(x,y,cx,cy,ex,ey){
    c.lineWidth=.35+random()*.75
    c.strokeStyle=random()>.42?'#221815':'#c2875a'
    c.globalAlpha=.12+random()*.34
    c.beginPath();c.moveTo(x,y);c.quadraticCurveTo(cx,cy,ex,ey);c.stroke()
    c.globalAlpha=1
  }
  c.fillStyle=['#ece3d2','#e5e8dc','#f5dbc6'][index] ?? '#ebdfcc';c.fillRect(0,0,240,180)
  if(view==='front'||view==='back'){
    shape('M80 180 L86 140 L154 140 L160 180Z',skin)
    for(const x of [54,186]){
      oval(x,133,11,21,skin)
      oval(x,132,6,13,'#c18868')
    }
    oval(120,123,66,92,skin)
    const front=view==='front'
    const edge=front?'M51 127 Q42 92 49 66 C54 23 75 28 86 19 Q126 -1 154 23 C196 28 202 77 189 126 L180 135 L173 92 Q173 65 155 76 Q121 89 85 76 Q66 65 66 93 L59 135Z':
      'M51 110 C31 1 136 -7 170 33 Q206 58 187 122 L171 149 L165 164 Q125 183 76 164 L68 146Z'
    c.save();c.clip(shape(edge,hair))
    for(let i=0;i<730;i++){
      const x=38+random()*164,y=12+random()*44
      strand(x,front?144:182,100+(x-100)*1.58,front?32:64,80+(x-70)*.6,y-24)
    }
    c.restore()
    if(front){
      shape('M68 145 Q84 130 109 144 Q109 151 101 149 Q84 142 68 145 M172 145 Q156 130 131 144 Q131 151 139 149 Q156 142 172 145',hair)
      for(const x of [91,149]){
        oval(x,163,13,1.7,'#704634');oval(x,162,4,4,'#422925')
      }
    }
  }else{
    const center=view==='crown'?72:94
    for(const x of [38,202]) oval(x,105,8,21,skin)
    oval(120,106,84,97,hair);c.clip()
    const gap=wet?10:5
    if(view==='crown'){
      oval(117,center,wet?13:7,wet?10:5,skin)
      for(let i=0;i<830;i++){
        const a=random()*Math.PI*2
        const pt=(r,t)=>[117+Math.cos(t)*r,center+Math.sin(t)*r]
        strand(...pt((wet?8:3)+random()*12,a), ...pt(50,a+1.24), ...pt(172,a+1.72))
      }
    }else{
      shape('M120 20 Q'+(120-gap*2)+' 66 '+(120-gap)+' 180 H'+(120+gap)+' Q'+(120+gap*2)+' 66 120 20Z',skin)
      for(let i=0;i<610;i++){
        const side=i%2?1:-1,y=random()*220
        strand(120+side*(Math.min(1,y/80)*gap+random()*6-2),y,120+side*57,y-33,120+side*111,y+5+random()*30)
      }
    }
    if (view === 'part') {
      c.strokeStyle = '#d1c5b4'
      c.lineWidth = 0.8
      for (let i = 0; i < (index === 2 ? 9 : 2); i++) {
        const y = 42 + i * 13
        const side = i % 2 ? -1 : 1
        c.beginPath()
        c.moveTo(120 + side * (gap + 4), y)
        c.quadraticCurveTo(120 + side * 54, y - 17, 120 + side * 84, y + 4)
        c.stroke()
      }
    }
  }
  return canvas
}

const sampleId = number => 'b8bb82e1-1e3b-4a7e-89d5-' + String(number).padStart(12, '0')
const dates = ['2026-01-08', '2026-04-09', '2026-07-08']
const observations = [
  [['02','top',1], ['03','crown',3], ['07','front',1], ['12','',1], ['16','part',1], ['21','',3], ['23','',0], ['32','',12.4]],
  [['02','top',2], ['12','',1], ['21','',2], ['25','',1], ['32','',11.8]],
  [['02','top',1], ['03','crown',3], ['07','front',1], ['12','',1], ['16','part',2], ['21','',1], ['23','',0], ['32','',13.1]],
]

async function samplePhoto(view, index, id) {
  const canvas = study(document.createElement('canvas'), view, index)
  const blob = await new Promise((resolve, reject) => canvas.toBlob(value => {
    if (value) resolve(value)
    else reject(Error('Could not render the sample photo.'))
  }, 'image/jpeg', .92))
  return { id: sampleId(id), blob }
}

export async function sample(){
  const j = emptyJournal()
  for (const [index, date] of dates.entries()) {
    const session = { id: sampleId(index + 1), date, created: Date.parse(date + 'T12:00:00Z'), notes: [
      'New baseline. Morning light by the window.',
      'Just washed my hair. I skipped the crown this time.',
      'Same window, dry hair. Comparing with January.',
    ][index], condition: index === 1 ? 'damp' : 'dry', photos: {} }
    const views = index === 1 ? TEMPLATES.Standard.filter(view => view !== 'crown') : [...TEMPLATES.Standard, 'part']
    for (const [angle, view] of views.entries()) {
      session.photos[view] = await samplePhoto(view, index, 10 + index * 10 + angle)
    }
    session.observations = observations[index].map(([metric, view, value]) => ({ metric, view, value }))
    j.sessions.push(session)
  }
  const [jan, apr, jul] = j.sessions
  // Earlier visits fill a year and leave intentional gaps between recorded angles.
  const earlier = []
  for (const [i, length] of [10.2,10.6,11.2,11.6,11.9,12.1].entries()) {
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
  j.prefs.baseline = jan.id
  j.prefs.favorites = ['32', '02', '21', '16', '33']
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
    'The whorl is visible in the earlier January crown illustration.')
  addReview(61, apr.date, [jan, apr], [
    finding('02', 'top', null, [jan.photos.top, apr.photos.top], 'unusable', 'high', ['condition']),
  ], 'January and April show the top in different hair conditions. The April crown photo is missing.')
  addReview(62, jul.date, [jan, jul], [
    finding('03', 'crown', 2, [jan.photos.crown, jul.photos.crown]),
    finding('07', 'front', 2, [jan.photos.front, jul.photos.front]),
    finding('16', 'part', 3, [jan.photos.part, jul.photos.part], 'matched', 'moderate'),
    finding('02', 'top', 1, [jul.photos.top], 'single'),
  ], 'January and July show similar crown coverage and frontal outlines. July may show more gray strands along the illustrated part.')
  return j
}
