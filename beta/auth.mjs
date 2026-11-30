export const cookieName = '__Secure-fslt_timetable_beta'
export const sessionSeconds = 8 * 60 * 60
const encoder = new TextEncoder()
const hex = bytes => Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('')

export function randomToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)))
}

export async function digest(value) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
}

export async function verifier(pepper, passphrase) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(passphrase)))
}

export function credentials(env) {
  try {
    const config = JSON.parse(env.BETA_CREDENTIALS)
    if (!/^[a-f0-9]{64}$/.test(config.pepper) || !config.centres) return null
    if (env.BETA_DEMO_CREDENTIALS) {
      try {
        const demo = JSON.parse(env.BETA_DEMO_CREDENTIALS)
        if (/^[a-f0-9]{64}$/.test(demo.pepper) && /^[a-f0-9]{64}$/.test(demo.verifier)) {
          config.demoPepper = demo.pepper
          config.centres.demo = demo.verifier
        }
      } catch {}
    }
    return config
  } catch {
    return null
  }
}

export async function matchCentre(config, centres, passphrase) {
  const candidate = await verifier(config.pepper, passphrase)
  const demoCandidate = config.demoPepper && await verifier(config.demoPepper, passphrase)
  let match = null
  for (const id of Object.keys(centres)) {
    const expected = config.centres[id] || ''
    const actual = id === 'demo' && demoCandidate ? demoCandidate : candidate
    let mismatch = expected.length ^ actual.length
    for (let index = 0; index < 64; index++) mismatch |= (expected.charCodeAt(index) || 0) ^ actual.charCodeAt(index)
    if (mismatch === 0) match = id
  }
  return match
}

export function getCookie(request) {
  const cookies = (request.headers.get('Cookie') || '').split(';').map(value => value.trim())
  return cookies.find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
}

export function sessionCookie(value = '', maxAge = 0) {
  return `${cookieName}=${value}; Max-Age=${maxAge}; Path=/beta; HttpOnly; Secure; SameSite=Strict`
}
