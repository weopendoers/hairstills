// Each independent byte indexes 32 symbols uniformly. Eight groups give 160 bits.
// Hyphens and case are part of the password, including on older clients.
const SYMBOLS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function generateRecoveryKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const text = Array.from(bytes, byte => SYMBOLS[byte & 31]).join('')
  bytes.fill(0)
  return text.match(/.{4}/g).join('-')
}
