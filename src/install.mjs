// The first installer stops checking as soon as *any* update is waiting.
// Ask the browser for the current worker independently of the cached app.
const status = document.querySelector('#status')
const button = document.querySelector('#install')
const retry = 'Could not verify the update. Reconnect and reload this page.'
function ask(worker, type) {
  const channel = new MessageChannel()
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { channel.port1.close(); reject() }, 15000)
    channel.port1.onmessage = event => {
      clearTimeout(timeout)
      channel.port1.close()
      resolve(event.data)
    }
    worker.postMessage({type}, [channel.port2])
  })
}

async function check() {
  const registration = await navigator.serviceWorker.getRegistration('./')
  if (!registration?.active) return 'Open Hair Stills to install the current version.'
  await registration.update()
  const worker = registration.installing || registration.waiting || registration.active
  if (worker.state === 'installing') await new Promise((resolve, reject) => {
    const timeout = setTimeout(reject, 30000)
    worker.addEventListener('statechange', () => { clearTimeout(timeout); resolve() }, {once:true})
  })
  if (worker.state === 'redundant') return retry
  const info = await ask(worker, 'hair-stills-install-info')
  if (info?.first === false) return 'Open Hair Stills to check for updates in Settings.'
  if (info?.first !== true) return retry
  if (info.visible) return 'Close other Hair Stills windows, then reload this page.'
  button.hidden = false
  button.onclick = async () => {
    button.disabled = true
    status.textContent = 'Verifying app files…'
    try {
      if (worker !== registration.waiting) throw Error()
      const result = await ask(worker, 'hair-stills-install')
      if (result === 'other-tabs') {
        status.textContent = 'Close other Hair Stills windows, then reload this page.'
        return
      }
      if (result !== 'activating') throw Error()
      const timeout = setTimeout(() => { status.textContent = retry }, 15000)
      const open = () => {
        if (worker.state === 'activated' || worker.state === 'redundant') clearTimeout(timeout)
        if (worker.state === 'activated') location.replace('./')
        if (worker.state === 'redundant') status.textContent = retry
      }
      worker.addEventListener('statechange', open)
      open()
    } catch { status.textContent = retry }
  }
  return 'Hair Stills ' + info.version + ' is ready. Only the app files will change.' +
    (info.hidden ? ' The browser still reports ' + info.hidden + (info.hidden === 1 ? ' background window. Reopen it before editing.' : ' background windows. Reopen them before editing.') : '')
}
check().then(message => { status.textContent = message }, () => { status.textContent = retry })
