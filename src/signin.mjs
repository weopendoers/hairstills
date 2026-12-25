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
  let sent=false, started=false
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
    if(data?.type!=='start'||started)return
    started=true
    clearTimeout(timer)
    timer=setTimeout(()=>end(),150000)
    choose.disabled=false
    await choose.onclick()
  }
  choose.onclick=async()=>{
    if(choose.disabled)return
    choose.disabled=true
    choose.hidden=true
    status.textContent='Waiting for Google…'
    try{
      await loadGoogle(auth.signal,window)
      auth.signal.throwIfAborted()
      const grant=await signIn(GOOGLE_CLIENT_ID,auth.signal,window)
      auth.signal.throwIfAborted()
      sent=true
      channel.postMessage({type:'connected',...grant})
      status.textContent='Connected. Return to your journal.'
    }catch(e){
      if(auth.signal.aborted)return
      if(e?.canceled)return end()
      choose.hidden=false
      status.textContent=e instanceof ExportError?e.message:'Could not connect to Google.'
      choose.disabled=false
    }
  }
  channel.postMessage({type:'ready'})
}
