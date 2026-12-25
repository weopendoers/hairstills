import test from 'node:test'
import assert from 'node:assert/strict'
import {showGallery} from '../src/journal-gallery.mjs'

function fixture(t,photos,start){
  const prior=globalThis.document
  t.after(()=>{if(prior)globalThis.document=prior;else delete globalThis.document})
  const entries=new Map(), calls=[], life=new AbortController()
  const find=key=>{
    if(!entries.has(key))entries.set(key,{replaceChildren(child){this.image=child;child.parentNode=this}})
    return entries.get(key)
  }
  const modal={querySelector:find,setAttribute(){},showModal(){this.open=true},close(){this.open=false;this.onclose()},remove(){this.removed=true}}
  globalThis.document={createElement:tag=>tag==='dialog'?modal:{}}
  showGallery({append(){}},{signal:life.signal,go:(...args)=>calls.push(args)},'Jul 8 · Check-in 2',photos,start)
  return {modal,find,life,calls}
}
const photos=[
  {name:'Top',url:'blob:top',remote:{preview:true,fileId:'first'}},
  {name:'Crown',url:'blob:crown'},
  {name:'Side',url:'blob:side',remote:{preview:true,fileId:'last'}},
]
test('gallery opens the exact angle, keeps navigation within one check-in and follows the selected HD target',t=>{
  const {modal,find,calls}=fixture(t,photos,1)
  const stage=find('.gallery-stage'),hd=find('.gallery-preview button')
  assert.equal(stage.image.src,'blob:crown')
  assert.equal(hd.onclick,null)
  assert.equal(find('h2').textContent,'Jul 8 · Check-in 2')
  const key=key=>modal.onkeydown({key,preventDefault(){}})
  key('ArrowLeft')
  key('ArrowLeft')
  assert.equal(stage.image.src,'blob:top')
  assert.equal(find('.gallery-nav button').disabled,true)
  key('ArrowRight')
  assert.equal(hd.onclick,null)
  find('.gallery-nav button:last-child').onclick()
  assert.equal(stage.image.src,'blob:side')
  assert.equal(find('[role=status]').textContent,'Side · 3 of 3')
  hd.onclick()
  assert.deepEqual(calls,[['sync',{fileId:'last'}]])
  assert.ok(modal.removed)
})
test('vertical, canceled and multi-touch gestures do not advance. A lock closes the gallery',t=>{
  const {modal,find,life}=fixture(t,photos,1)
  const stage=find('.gallery-stage'), touch={clientX:100,clientY:100}
  const end=(clientX,clientY)=>stage.ontouchend({changedTouches:[{clientX,clientY}]})
  stage.ontouchstart({touches:[touch]})
  end(0,250)
  stage.ontouchstart({touches:[touch]})
  stage.ontouchcancel()
  end(0,100)
  stage.ontouchstart({touches:[touch,touch]})
  end(0,100)
  assert.equal(stage.image.src,'blob:crown')
  stage.ontouchstart({touches:[touch]})
  end(0,100)
  assert.equal(stage.image.src,'blob:side')
  life.abort()
  assert.ok(modal.removed)
  find('.gallery-nav button').onclick()
  assert.equal(stage.image.src,'blob:side')
})
test('one image needs no navigation and decode failure leaves close available',t=>{
  const {modal,find}=fixture(t,[photos[1]],0)
  assert.equal(find('.gallery-nav button').hidden,true)
  const stage=find('.gallery-stage')
  stage.image.onerror()
  assert.match(stage.textContent,/Could not display/)
  find('button').onclick()
  assert.ok(modal.removed)
})
