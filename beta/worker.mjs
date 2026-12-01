import { assets } from './assets.mjs'
import { Workspace, readJson } from './workspace.mjs'
import { centres, centreDetails, entityId } from './model.mjs'
import { credentials, digest, getCookie, matchCentre, randomToken, sessionCookie, sessionSeconds } from './auth.mjs'

export { Workspace }
const json = (data, status = 200) => Response.json(data, { status })
const publicPaths = new Set(['/login.html', '/css/app.css', '/css/ui.css', '/css/beta.css', '/js/login.js', '/fslt-logo.png'])
const customerAssets = new Set(['/css/public-timetable.css', '/js/public-renderer.js', '/js/public-page.js'])
const methods = { management: 'GET', manage: 'POST', 'publication-preview': 'GET', publication: 'POST', login: 'POST', logout: 'POST', session: 'GET', state: 'GET', history: 'GET', live: 'GET', operation: 'POST' }

function secure(response, frameAncestors = "'none'") {
  if (response.status === 101) return response
  const headers = new Headers(response.headers)
  headers.set('Cache-Control', 'no-store')
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Referrer-Policy', 'same-origin')
  if (frameAncestors === "'none'") headers.set('X-Frame-Options', 'DENY')
  headers.set('X-Robots-Tag', 'noindex, nofollow')
  headers.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' wss://timetable.alexbalsillie.com; form-action 'self'; base-uri 'none'; frame-ancestors " + frameAncestors)
  return new Response(response.body, { status: response.status, headers })
}

function serve(path, method) {
  const asset = Object.hasOwn(assets, path) && assets[path]
  if (!asset) return new Response('Page not found', { status: 404 })
  const [type, data, encoded] = asset
  const bytes = method === 'HEAD' ? null : Uint8Array.from(atob(data), byte => byte.charCodeAt(0))
  const body = bytes && encoded === 'gzip'
    ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    : bytes
  return new Response(body, { headers: { 'Content-Type': type } })
}

function workspace(env, centre) {
  return env.WORKSPACES.getByName('centre:' + centre)
}

async function access(request, env) {
  const cookie = getCookie(request)
  const match = /^([a-z-]+)\.([a-f0-9]{64})$/.exec(cookie || '')
  if (!match || !centreDetails(match[1])) return null
  const centre = match[1]
  const hashed = await digest(match[2])
  return { centre, stub: workspace(env, centre), headers: { 'X-Beta-Centre': centre, 'X-Beta-Token': hashed } }
}

async function login(request, env) {
  const config = credentials(env)
  if (!config) return json({ error: 'Staff sign-in is unavailable.' }, 503)
  const ip = request.headers.get('CF-Connecting-IP') || 'local'
  const shard = await digest(config.pepper + ':' + ip)
  const allowed = await env.WORKSPACES.getByName('login:' + shard).fetch('https://internal/throttle')
  if (!allowed.ok) return allowed
  let passphrase
  try { ({ passphrase } = await readJson(request, 1024)) } catch {
    return json({ error: 'Enter your centre passphrase.' }, 400)
  }
  const centre = typeof passphrase === 'string' && passphrase.length <= 256 && await matchCentre(config, config.demoPepper ? { ...centres, demo: true } : centres, passphrase)
  if (!centre) return json({ error: 'That passphrase did not match a leisure centre.' }, 401)
  const existing = await access(request, env)
  if (existing) await existing.stub.fetch('https://internal/logout', { headers: existing.headers })
  const token = randomToken()
  const session = await workspace(env, centre).fetch('https://internal/start', {
    headers: {
      'X-Beta-Centre': centre,
      'X-Beta-Token': await digest(token),
      'X-Beta-Expiry': String(Date.now() + sessionSeconds * 1000),
    },
  })
  if (!session.ok) return session
  return Response.json({ centre }, { headers: { 'Set-Cookie': sessionCookie(centre + '.' + token, sessionSeconds) } })
}

async function api(request, env, url) {
  const action = url.pathname.slice('/beta/api/'.length)
  if (!Object.hasOwn(methods, action)) return json({ error: 'Page not found.' }, 404)
  if (request.method !== methods[action]) return json({ error: 'Method not allowed.' }, 405)
  if ((request.method === 'POST' || action === 'live') && request.headers.get('Origin') !== url.origin) {
    return json({ error: 'Open Timetable Creator directly to continue.' }, 403)
  }
  if (action === 'login') return login(request, env)
  const auth = await access(request, env)
  if (action === 'logout') {
    if (auth) await auth.stub.fetch('https://internal/logout', { headers: auth.headers })
    return Response.json({ ok: true }, { headers: { 'Set-Cookie': sessionCookie() } })
  }
  if (!auth) return json({ error: 'Sign in to continue.' }, 401)
  const headers = new Headers(auth.headers)
  for (const name of ['Upgrade', 'Content-Type']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  return auth.stub.fetch(new Request('https://internal/' + action + url.search, {
    method: request.method, headers, body: request.body,
  }))
}

async function publicTimetable(request, env, path) {
  const [, surface, centre, pool, extra] = path.split('/')
  if (!centreDetails(centre) || (pool !== undefined && !entityId.test(pool)) || extra !== undefined) {
    return secure(new Response('Timetable unavailable', { status: 404 }))
  }
  if (surface !== 'public-data') {
    const ancestors = env.BETA_HOST === 'localhost' ? 'https: http:' : 'https:'
    return secure(serve('/public-timetable.html', request.method), surface === 'embed' ? ancestors : undefined)
  }
  const internal = new URL('https://internal/published')
  if (pool) internal.searchParams.set('pool', pool)
  const response = await workspace(env, centre).fetch(internal, { headers: { 'X-Beta-Centre': centre } })
  return secure(request.method === 'HEAD' ? new Response(null, response) : response)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    try {
      if (url.hostname !== (env.BETA_HOST || 'timetable.alexbalsillie.com')) return secure(new Response('Page not found', { status: 404 }))
      if (url.pathname === '/beta') return new Response(null, { status: 302, headers: { 'Location': '/beta/', 'Cache-Control': 'no-store' } })
      if (!url.pathname.startsWith('/beta/')) return secure(new Response('Page not found', { status: 404 }))
      if (url.pathname.startsWith('/beta/api/')) return secure(await api(request, env, url))
      if (!['GET', 'HEAD'].includes(request.method)) return secure(new Response('Method not allowed', { status: 405 }))
      const path = url.pathname.slice('/beta'.length)
      if (/^\/(public|embed|public-data)\//.test(path)) return await publicTimetable(request, env, path)
      if (customerAssets.has(path)) return secure(serve(path, request.method))
      if (publicPaths.has(path) && path !== '/login.html') return secure(serve(path, request.method))
      const auth = await access(request, env)
      const authorised = auth && (await auth.stub.fetch('https://internal/session', { headers: auth.headers })).ok
      if (path === '/') return secure(serve(authorised ? '/index.html' : '/login.html', request.method))
      if (!authorised) return secure(new Response('Sign in to continue', { status: 401 }))
      return secure(serve(path, request.method))
    } catch {
      return secure(json({ error: 'Timetable Creator is temporarily unavailable. Please try again.' }, 503))
    }
  },
}
