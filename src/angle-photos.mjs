import { VIEWS } from './shared.mjs'

// The same pair for every built-in angle: a woman on the left, a man on the right.
// Full names let the build add each content digest. It stops if a file is missing.
const PHOTOS = {
  'front': ['./angle-photos/front-woman.jpg', './angle-photos/front-man.jpg'],
  'top': ['./angle-photos/top-woman.jpg', './angle-photos/top-man.jpg'],
  'crown': ['./angle-photos/crown-woman.jpg', './angle-photos/crown-man.jpg'],
  'back': ['./angle-photos/back-woman.jpg', './angle-photos/back-man.jpg'],
  'left-side': ['./angle-photos/left-side-woman.jpg', './angle-photos/left-side-man.jpg'],
  'right-side': ['./angle-photos/right-side-woman.jpg', './angle-photos/right-side-man.jpg'],
  'left-temple': ['./angle-photos/left-temple-woman.jpg', './angle-photos/left-temple-man.jpg'],
  'right-temple': ['./angle-photos/right-temple-woman.jpg', './angle-photos/right-temple-man.jpg'],
  'part': ['./angle-photos/part-woman.jpg', './angle-photos/part-man.jpg'],
  'scalp': ['./angle-photos/scalp-woman.jpg', './angle-photos/scalp-man.jpg'],
  'ends': ['./angle-photos/ends-woman.jpg', './angle-photos/ends-man.jpg'],
}

// A custom angle has no example.
export const hasExamples = view => Object.hasOwn(PHOTOS, view)

// These fictional pictures must never pass for the person's own photos.
export function examplePair(view) {
  const photo = path => '<div class="capture-example"><img alt="" decoding="async" src="' + new URL(path, import.meta.url).href + '"><span>Example</span></div>'
  return '<div class="capture-examples" data-angle="' + view + '" role="img" aria-label="' + VIEWS[view] +
    ', example photos of a woman and a man">' + PHOTOS[view].map(photo).join('') + '</div>'
}

export function showExamples(node, view) {
  node.hidden = !hasExamples(view)
  // Capture refreshes often. Building the same pair again would make it flicker.
  if (node.dataset.angle === view) return
  node.dataset.angle = view
  node.innerHTML = node.hidden ? '' : examplePair(view)
}
