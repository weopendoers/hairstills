import {emptyJournal,TEMPLATES,uid} from './shared.mjs'

// Small hand-drawn studies. Only the combing pattern varies between the sample dates.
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
  c.fillStyle=['#ece3d2','#e5e8dc','#f5dbc6'][index];c.fillRect(0,0,240,180)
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
    if(view==='crown'){
      oval(117,center,wet?13:7,wet?10:5,skin)
      for(let i=0;i<830;i++){
        const a=random()*Math.PI*2
        const pt=(r,t)=>[117+Math.cos(t)*r,center+Math.sin(t)*r]
        strand(...pt((wet?8:3)+random()*12,a), ...pt(50,a+1.24), ...pt(172,a+1.72))
      }
    }else{
      const gap=wet?10:5
      shape('M120 20 Q'+(120-gap*2)+' 66 '+(120-gap)+' 180 H'+(120+gap)+' Q'+(120+gap*2)+' 66 120 20Z',skin)
      for(let i=0;i<610;i++){
        const side=i%2?1:-1,y=random()*220
        strand(120+side*(Math.min(1,y/80)*gap+random()*6-2),y,120+side*57,y-33,120+side*111,y+5+random()*30)
      }
    }
  }
  return canvas
}

export async function sample(){
  const j=emptyJournal()
  for(const [index,date] of ['2026-01-08','2026-04-09','2026-07-08'].entries()){
    const session={id:uid(),date,created:Date.parse(date+'T12:00:00Z'),notes:[
      'Starting point. Morning light by the window.',
      'Just washed my hair. I skipped the crown this time.',
      'Same window, dry hair. Comparing with January.'
    ][index],condition:index===1?'damp':'dry',photos:{}}
    for(const v of TEMPLATES.Standard){
      if(index===1 && v==='crown')continue
      const canvas=study(document.createElement('canvas'),v,index)
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.92))
      session.photos[v]={id:uid(),blob}
    }
    j.sessions.push(session)
  }
  j.prefs.baseline=j.sessions[0].id
  return j
}
