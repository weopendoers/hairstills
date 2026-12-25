export function element(tag, text, className) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  return node
}

export function button(text, action, className) {
  const node = element('button', text, className)
  node.type = 'button'
  node.addEventListener('click', action)
  return node
}

export function panel(title, caption) {
  const node = element('section', '', 'panel ai-panel')
  node.append(element('h2', title))
  if (caption) node.append(element('p', caption, 'hint'))
  return node
}

export function checkbox(text, checked, onChange) {
  const label = element('label', '', 'ai-check')
  const input = element('input')
  input.type = 'checkbox'
  input.checked = checked
  input.addEventListener('change', () => onChange(input.checked))
  const caption = element('span', text)
  label.append(input, caption)
  return { label, input, caption }
}

export function selectField(text, values, selected, onChange) {
  const label = element('label', '', 'ai-field')
  const select = element('select')
  for (const [value, name] of values) {
    const option = element('option', name)
    option.value = value
    option.selected = value === selected
    select.append(option)
  }
  select.addEventListener('change', () => onChange(select.value))
  label.append(element('span', text), select)
  return { label, select }
}
