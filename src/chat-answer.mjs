import { element } from './ai-ui.mjs'

// A small subset of Markdown. Every element is created here and filled with
// text, so links, images and HTML in a reply stay visible as characters.
const INLINE = /(\*\*|__)(?=\S)([^\n]*?\S)\1|`([^`\n]+)`|(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/g

function inline(node, text) {
  let end = 0
  for (const match of text.matchAll(INLINE)) {
    if (match.index > end) node.append(element('span', text.slice(end, match.index)))
    const [source, , bold, code, italic] = match
    node.append(element(bold ? 'strong' : code ? 'code' : 'em', bold ?? code ?? italic))
    end = match.index + source.length
  }
  if (!end) node.textContent = text
  else if (end < text.length) node.append(element('span', text.slice(end)))
  return node
}

const BULLET = /^\s{0,9}(?:[-*+•]|(\d{1,3})[.)])\s+(.*)$/

export function answerNodes(text) {
  const nodes = []
  let lines = [], list = null, fence = null
  function paragraph() {
    if (lines.length) nodes.push(inline(element('p'), lines.join('\n')))
    lines = []
  }
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      paragraph()
      list = null
      if (fence) fence = null
      else nodes.push(fence = element('pre'))
      continue
    }
    if (fence) {
      fence.textContent += (fence.textContent ? '\n' : '') + line
      continue
    }
    const item = BULLET.exec(line)
    const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(line)
    if (item) {
      paragraph()
      const tag = item[1] ? 'ol' : 'ul'
      if (list?.tag !== tag) {
        list = { tag, node: element(tag) }
        if (item[1]) list.node.start = Number(item[1])
        nodes.push(list.node)
      }
      list.node.append(inline(element('li'), item[2]))
    } else if (heading) {
      paragraph()
      list = null
      nodes.push(inline(element('h4'), heading[1]))
    } else if (!line.trim()) paragraph()
    else {
      list = null
      lines.push(line)
    }
  }
  paragraph()
  return nodes
}

// These checks run on this device, whatever the model wrote. They recognize
// common English wording only and add a note. They never hide a reply.
const URGENT = /\b(?:sudden(?:ly)?|overnight|clumps?|handfuls?|bald (?:patch|spot)(?:es|s)?|patchy|pain(?:ful|s)?|hurts?|sores?|burn(?:s|ing)?|swell(?:s|ing)?|swollen|inflam\w*|pus|oozing|bleed(?:s|ing)?|scabs?|blisters?|infect\w*)\b/i
const MEDICAL = /\balopecia\b|\bandrogen\w*|\b(?:male|female)[- ]pattern\b|\beffluvium\b|\btrichotillomania\b|\bfolliculitis\b|\bpsoriasis\b|\bdermatitis\b|\bringworm\b|\btinea\b|\blichen\b|\bminoxidil\b|\brogaine\b|\b(?:fin|dut)asteride\b|\bpropecia\b|\bspironolactone\b|\bketoconazole\b|\bcorticosteroids?\b|\bbiotin\b|\bhair transplants?\b|\b\d+(?:\.\d+)?\s?(?:mg|mcg|ml)\b|\byou(?: are|['’]re) (?:balding|going bald|losing (?:your )?hair)\b|\byou have (?:a |an )?(?:\w+ ){0,3}(?:condition|disease|disorder|infection|hair loss)\b|\b(?:is|are|was|were) (?:\w+ ){0,2}(?:caused by|due to)\b/i

export const urgentNote = 'Sudden or patchy hair loss, pain, burning, swelling or sores need a clinician’s assessment soon. Don’t wait for more photos or an AI reply.'
export const medicalNote = 'This reply mentions a condition, cause or treatment. A photo can’t confirm any of those. Check with a clinician before acting on it.'

export function safetyNotes(question, answer) {
  return [URGENT.test(question) && urgentNote, MEDICAL.test(answer) && medicalNote].filter(Boolean)
}
