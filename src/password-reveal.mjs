// Show a masked password as page text. The input keeps its type, because a
// browser may save the contents of a text input with its session.
export const revealStyle = 'font:1.1rem/1.6 ui-monospace,Menlo,Consolas,monospace;color:var(--ink);' +
  'background:var(--mint);border-radius:12px;padding:10px 12px;white-space:pre-wrap;user-select:all;-webkit-user-select:all'

// The host calls render() on input and hide() before it submits or clears.
export function bindReveal(input, text, button, what = 'password') {
  let shown = false
  function render() {
    shown &&= !!input.value
    text.textContent = shown ? input.value : ''
    text.hidden = !shown
    button.hidden = !input.value
    button.textContent = (shown ? 'Hide ' : 'Show ') + what
  }
  function hide() {
    shown = false
    render()
  }
  button.onclick = () => {
    shown = !shown
    render()
  }
  hide()
  return { render, hide }
}
