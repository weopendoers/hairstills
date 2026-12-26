import { cloneJournal } from '../src/shared.mjs'
import assert from 'node:assert/strict'

const jpeg = marker => 'data:image/jpeg;base64,/9j/' + Buffer.from(marker).toString('base64')
export { all, withText, tick }

class TestNode extends EventTarget {
  constructor(tag) {
    super()
    this.tag = tag
    this.children = []
    this.textContent = ''
    this.value = ''
    this.classList = { add() {}, toggle() {} }
    this.dataset = {}
    this.style = { setProperty() {}, removeProperty() {} }
  }

  append(...nodes) {
    for (const node of nodes) {
      node.parentNode = this
      this.children.push(node)
    }
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null
    this.children = []
    this.append(...nodes)
  }

  contains(node) {
    return this === node || this.children.some(child => child.contains(node))
  }

  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this)
    this.parentNode = null
  }

  setAttribute(name, value) { this[name] = value }
  removeAttribute(name) { delete this[name] }
  getAnimations() { return [] }
  focus() { document.activeElement = this }

  click() {
    if (!this.disabled) this.dispatchEvent(new Event('click'))
  }
}

const all = (node, predicate) => [...(predicate(node) ? [node] : []),
  ...node.children.flatMap(child => all(child, predicate))]
const withText = (node, tag, text) => all(node, item => item.tag === tag && item.textContent === text)[0]
const tick = () => new Promise(resolve => setImmediate(resolve))

export function mountScreen(t, mount, {
  demo = false, fetchMock, assertCurrent = async () => {}, options, go, initial, aiSession = {}, drive = {}, beforeUpdate, privateData, sessionNotice, vault,
} = {}) {
  let journal = initial
  let saves = 0
  const root = new TestNode('main')
  const controller = new AbortController()
  const drawing = []
  const document = Object.assign(new EventTarget(), {
    activeElement: null,
    createElement(tag) {
      const node = new TestNode(tag)
      if (tag === 'canvas') {
        let covered = false, marker
        node.getContext = () => ({
          drawImage(source, ...pixels) { marker = source.blob?.marker; drawing.push(pixels) },
          fillRect(...area) { covered = true; drawing.push(area) },
        })
        node.toDataURL = () => jpeg(covered ? 'COVERED_COPY' : marker || 'CLEAR_COPY')
      }
      return node
    },
  })
  const mocks = {
    document,
    createImageBitmap: async blob => ({ blob, width: 1000, height: 750, close() {} }),
  }
  let cleanup
  t.after(() => cleanup?.())
  for (const [name, mock] of Object.entries(mocks)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value: mock })
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    })
  }
  t.mock.method(globalThis, 'fetch', fetchMock ?? (() => assert.fail('External transport called')))
  cleanup = mount(root, {
    aiSession, drive, privateData, sessionNotice, vault,
    get: () => journal, demo, signal: controller.signal, assertCurrent,
    options, go,
    async update(mutator) {
      beforeUpdate?.()
      const next = cloneJournal(journal)
      mutator(next)
      journal = next
      saves++
    },
  })
  return { root, drawing, controller, cleanup, journal: () => journal, saves: () => saves }
}

export function reviewStorage(t) {
  const values = new Map()
  const storage = {
    getItem: id => values.get(id) ?? null,
    setItem: (id, value) => values.set(id, value),
    removeItem: id => values.delete(id),
  }
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior)
    else delete globalThis.localStorage
  })
  return { values, storage, vault: { storageId: 'fictional-browser-journal' } }
}
