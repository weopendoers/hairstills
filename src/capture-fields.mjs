import { element } from "./ui.mjs"

export function field(text, input) {
  const label = element("label", "", "capture-field")
  label.append(element("span", text), input)
  return label
}

export function selectOptions(options) {
  const select = element("select")
  for (const [value, label] of options) {
    const option = element("option", label)
    option.value = value
    select.append(option)
  }
  return select
}
