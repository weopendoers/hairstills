import { GOOGLE_CLIENT_ID } from './config.mjs'
import { loadGoogle, signIn, ExportError } from './google.mjs'

const nonce=location.hash.slice(1)
history.replaceState(null,'',location.pathname)
const status=document.getElementById('state')
const choose=document.getElementById('choose')
const cancel=document.getElementById('cancel')
cancel.onclick=()=>window.close()
if(window.opener || !GOOGLE_CLIENT_ID || !/^[a-f0-9-]{36}$/.test(nonce)){
  status.textContent='Start sign-in from your journal.'
}else{
  const auth=new AbortController()
  const channel=new BroadcastChannel('hair-stills-login-'+nonce)
  let sent=false
  // The journal may have canceled before this window finished loading.
  let timer=setTimeout(()=>end(),10000)
  function end(){
    if(auth.signal.aborted)return
    clearTimeout(timer)
    auth.abort()
    if(!sent)channel.postMessage({type:'cancel'})
    channel.close()
    choose.disabled=true
    status.textContent='Return to your journal.'
    window.close()
  }
  cancel.onclick=end
  window.addEventListener('pagehide',end,{once:true})
  channel.onmessage=async ({data})=>{
    if(data?.type==='close')return end()
    if(data?.type!=='start')return
    clearTimeout(timer)
    timer=setTimeout(()=>end(),150000)
    try{
      await loadGoogle(auth.signal,window)
      if(auth.signal.aborted)return
      status.textContent=''
      choose.disabled=false
    }catch{status.textContent='Google could not load. Check your connection and try again.'}
  }
  choose.onclick=async()=>{
    if(choose.disabled)return
    choose.disabled=true
    status.textContent='Waiting for Google…'
    try{
      const grant=await signIn(GOOGLE_CLIENT_ID,auth.signal,window)
      auth.signal.throwIfAborted()
      sent=true
      channel.postMessage({type:'connected',...grant})
      status.textContent='Connected. Return to your journal.'
    }catch(e){
      if(auth.signal.aborted)return
      status.textContent=e instanceof ExportError?e.message:'Could not connect to Google.'
      choose.disabled=false
    }
  }
  channel.postMessage({type:'ready'})
}
