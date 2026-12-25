// Rules for a password chosen now. Existing passwords open under the older
// limits in vault.mjs. See docs/access.md for the reasoning behind the numbers.
export const NEW_PASSWORD_MIN = 15
const MAX = 256

const RUNS = ['abcdefghijklmnopqrstuvwxyz', '01234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm',
  '1qaz2wsx3edc4rfv5tgb', '1q2w3e4r5t6y7u8i9o0p', '147258369']
const COMMON = /p[a@][s$]{2}w[o0]rd|letmein|iloveyou|welcome|admin|login|secret|changeme|trustno1|dragon|monkey|football|baseball|sunshine|princess|superman|hair ?stills|opendoers/g

const neighbors = (a, b) => RUNS.some(run => run.includes(a + b) || run.includes(b + a))

// Count only characters a guesser could not predict from the ones before:
// a common word counts once, and repeats, sequences and keyboard runs are free.
function easyToGuess(password) {
  // Typing a short password or a year twice adds length but hardly any work.
  const plain = password.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const once = plain.replace(/(.{3,}?)\1+/gu, '$1')
  if (plain.length * 2 > password.length &&
    (/^(.+?)\1+$/u.test(plain) || (once !== plain && [...once].length < 10))) return true
  const text = [...password.toLowerCase().replace(COMMON, '\0')]
  const pairs = new Set()
  let count = 0
  text.forEach((char, i) => {
    const pair = text[i - 1] + char
    if (char !== text[i - 1] && !neighbors(text[i - 1], char) && !pairs.has(pair)) count++
    pairs.add(pair)
  })
  return count < 8
}

// One message for forms and the vault, or an empty string if the password is fine.
export function newPasswordProblem(password) {
  if (typeof password !== 'string' || [...password].length < NEW_PASSWORD_MIN) {
    return `Use at least ${NEW_PASSWORD_MIN} characters.`
  }
  if (password.length > MAX) return `Use ${MAX} characters or fewer.`
  // TextEncoder would silently replace an unpaired UTF-16 surrogate.
  if (/[\uD800-\uDFFF]/u.test(password)) return 'Remove the character that can’t be used in a password.'
  return easyToGuess(password) ? 'That’s easy to guess. Try a few unrelated words.' : ''
}

const CONSONANTS = 'bdfghjklmnprstvz'
const VOWELS = 'aiou'

// Five made-up words of 16 random bits each: 80 bits in total. Both alphabets
// are powers of two, so every password is equally likely. All lowercase, with
// no digits, so nothing looks like something else on paper.
export function generatePassword() {
  return Array.from(crypto.getRandomValues(new Uint16Array(5)), bits =>
    CONSONANTS[bits >> 12] + VOWELS[bits >> 10 & 3] + CONSONANTS[bits >> 6 & 15] +
    VOWELS[bits >> 4 & 3] + CONSONANTS[bits & 15]).join('-')
}
