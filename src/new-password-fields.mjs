import { generatePassword, NEW_PASSWORD_MIN, newPasswordProblem } from './new-password.mjs'
import { bindReveal, revealStyle } from './password-reveal.mjs'

const GUIDE = `At least ${NEW_PASSWORD_MIN} characters. A few unrelated words work well.`

// The two fields and the optional suggestion, shared by every form that sets a
// password. The host places the nodes, owns submission and calls clear().
// restarted() runs when a button starts another attempt, so old errors can go.
export function newPasswordFields(document, { id, title, repeatId, repeatTitle, submit, restarted }) {
  function element(tag, text = '', style = '') {
    const node = document.createElement(tag)
    node.textContent = text
    node.className = style
    return node
  }
  function field(text, inputId) {
    const label = element('label', text)
    const input = element('input')
    input.type = 'password'
    input.value = ''
    input.id = inputId
    input.autocomplete = 'new-password'
    input.required = true
    input.minLength = NEW_PASSWORD_MIN
    input.autocapitalize = 'off'
    input.spellcheck = false
    label.append(input)
    return { label, input }
  }
  function button(text, action, style = '') {
    const node = element('button', text, style)
    node.type = 'button'
    node.onclick = action
    return node
  }

  const next = field(title, id)
  const repeat = field(repeatTitle, repeatId)
  const guide = element('p', GUIDE, 'hint')
  guide.id = id + '-guide'
  next.input.setAttribute('aria-describedby', guide.id)
  const visible = element('p')
  visible.id = id + '-visible'
  visible.tabIndex = -1
  visible.setAttribute('aria-describedby', guide.id)
  visible.setAttribute('translate', 'no')
  visible.setAttribute('style', revealStyle)
  const suggest = button('Suggest a password', () => {
    next.input.value = suggested = generatePassword()
    step('new')
    visible.focus()
  })
  const reveal = button('', () => {
    revealed = !revealed
    render()
  })
  const copy = button('Copy', async () => {
    const value = next.input.value
    let copied = true
    try { await navigator.clipboard.writeText(value) } catch {
      if (next.input.value !== value || stage !== 'new') return
      // Some browsers refuse the clipboard API. Leave the text selected either way.
      document.getSelection?.()?.selectAllChildren(visible)
      copied = document.execCommand?.('copy') === true
    }
    if (next.input.value !== value || stage !== 'new') return
    note.textContent = copied ? 'Copied. Now paste it somewhere safe.' : 'Couldn’t copy. Select the password above or write it down.'
  })
  const saved = button('I’ve saved it', () => {
    step('saved')
    repeat.input.focus()
  }, 'primary')
  const again = button('Show it again', () => {
    step('new')
    visible.focus()
  })
  const own = button('Choose my own', () => {
    next.input.value = ''
    step('own')
    next.input.focus()
  }, 'quiet')
  const tools = element('div', '', 'row')
  tools.append(copy, saved, again, suggest, reveal, own)
  // A long suggestion is hard to copy from paper without seeing it.
  const entered = element('p')
  entered.setAttribute('style', revealStyle)
  const inspect = button('')
  const typing = bindReveal(repeat.input, entered, inspect, 'what I typed')
  const note = element('p', '', 'hint')
  note.id = id + '-note'
  note.setAttribute('role', 'status')
  repeat.input.setAttribute('aria-describedby', note.id)
  const reason = element('p', 'Nobody can reset this password, including OpenDoers and Google. Anyone who gets a copy of your journal, such as a lost backup, can keep guessing on their own computer. A long password makes that far harder.', 'hint')

  // own: typed by the person. new: a suggestion on screen. saved: hidden again
  // so that entering it shows they have it somewhere else.
  let stage = 'own'
  let suggested = ''
  let revealed = false

  function render() {
    const value = next.input.value
    const typed = stage === 'own'
    const fresh = stage === 'new'
    visible.textContent = fresh || (typed && revealed) ? value : ''
    visible.hidden = !visible.textContent
    copy.hidden = saved.hidden = !fresh
    again.hidden = stage !== 'saved'
    own.hidden = typed
    suggest.hidden = stage === 'saved'
    suggest.textContent = fresh ? 'Suggest another' : 'Suggest a password'
    reveal.hidden = !typed || !value
    reveal.textContent = revealed ? 'Hide password' : 'Show password'
    // Saving the suggestion comes first. Enter still reaches check().
    repeat.label.hidden = submit.hidden = fresh
    typing.render()
    if (stage !== 'saved') inspect.hidden = true
    const problem = typed && value && newPasswordProblem(value)
    const length = [...value].length
    guide.textContent = fresh ? 'Save it now, including the dashes, in a password manager or on paper you keep safe. You’ll enter it once from there to check.' :
      !typed ? 'Your suggested password is hidden.' : !value ? GUIDE :
      length < NEW_PASSWORD_MIN ? `${length} of ${NEW_PASSWORD_MIN} characters` : problem || 'Long enough.'
  }
  function show(value) {
    stage = value
    revealed = false
    repeat.input.value = ''
    note.textContent = value === 'saved' ? 'Enter the password from where you saved it. This checks that you can open your journal later.' : ''
    render()
  }
  function step(value) {
    show(value)
    restarted?.()
  }
  function compare() {
    const [value, typed] = [next.input.value, repeat.input.value]
    note.textContent = !typed || typed.length < value.length ? '' : typed === value ?
      (stage === 'own' && newPasswordProblem(value) ? '' : 'Passwords match.') : 'Passwords don’t match yet.'
  }
  next.input.oninput = () => {
    // Editing a suggestion makes it the person's own password. A password
    // manager may fill in the same value again.
    if (stage !== 'own' && next.input.value !== suggested) show('own')
    render()
    compare()
  }
  repeat.input.oninput = () => {
    render()
    compare()
  }
  render()

  return {
    nodes: [next.label, visible, guide, tools, repeat.label, entered, note, inspect, reason],
    password: next.input,
    repeat: repeat.input,
    // Returns what to fix and where, or null if the password can be used.
    check() {
      if (stage === 'new') {
        show('saved')
        return { message: 'Enter the password you saved to continue.', input: repeat.input }
      }
      const message = newPasswordProblem(next.input.value)
      if (message) return { message, input: next.input }
      if (next.input.value === repeat.input.value) return null
      if (stage === 'saved') {
        return { message: 'That isn’t the suggested password. Check each letter and dash, or show it again.', input: repeat.input }
      }
      repeat.input.value = note.textContent = ''
      return { message: 'Passwords do not match. Confirm your password again.', input: repeat.input }
    },
    disable(disabled) {
      revealed = false
      typing.hide()
      render()
      for (const node of [next.input, repeat.input, suggest, reveal, copy, saved, again, own, inspect]) node.disabled = disabled
    },
    clear() {
      next.input.value = suggested = ''
      show('own')
    },
  }
}
