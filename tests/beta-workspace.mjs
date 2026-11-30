import assert from 'node:assert/strict'
import { randomUUID, createHash, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localWorker, makeCredentials } from '../beta/dev.mjs'

const dataDir = await mkdtemp(join(tmpdir(), 'timetable-beta-data-'))
const local = await localWorker({ persist: dataDir })
const origin = local.url.origin
const east = 'east-sands'
const api = (path, { cookie, body, method, from = origin } = {}) => fetch(new URL('api/' + path, local.url), {
  method: method || (body ? 'POST' : 'GET'),
  headers: {
    ...(cookie ? { Cookie: cookie } : {}),
    ...(body ? { 'Content-Type': 'application/json' } : {}),
    Origin: from,
  },
  body: body && JSON.stringify(body),
})
const login = async centre => {
  const response = await api('login', { body: { passphrase: local.passphrases[centre] } })
  assert.equal(response.status, 200, await response.clone().text())
  assert.equal((await response.json()).centre, centre)
  const cookie = response.headers.get('Set-Cookie')
  for (const attr of ['Path=/beta', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=28800']) assert.ok(cookie.includes(attr))
  return cookie.split(';')[0]
}
const snapshot = async cookie => {
  const response = await api('state', { cookie })
  assert.equal(response.status, 200, await response.clone().text())
  return response.json()
}
const operation = (command, pool, fields) => ({ command, pool, id: randomUUID(), createdAt: Date.now(), ...fields })
const send = (cookie, body) => api('operation', { cookie, body })
const getRoster = state => state.entries.find(([key]) => key === 'roster')
const booking = (key, activity, day = 0) => ({
  id: key.split('/').at(-1), day, start: '10:00', end: '10:30', activity,
  coverageMode: 'all', lanes: [1, 2, 3, 4], sessionTypeId: '', sessionTypeName: 'Custom', colourHex: '#b4c4d2',
})

try {
  assert.equal((await api('state')).status, 401)
  assert.equal((await send(undefined, {})).status, 401)
  assert.equal((await api('login', { body: { passphrase: 'invalid' } })).status, 401)
  assert.equal((await api('login', { body: { passphrase: local.passphrases[east] }, from: 'https://elsewhere.example' })).status, 403)
  const unauthorizedSocket = await local.runtime.dispatchFetch(new URL('api/live', local.url), { headers: { Upgrade: 'websocket', Origin: origin } })
  assert.equal(unauthorizedSocket.status, 401)

  const a = await login(east)
  const b = await login(east)
  const cupar = await login('cupar')
  const initial = await snapshot(a)
  const [, onePool, rosterRev] = getRoster(initial)
  const pool = onePool[0].id
  assert.equal(onePool.length, 1)
  assert.equal(onePool[0].name, 'Main Pool')
  assert.deepEqual((await snapshot(b)).entries, initial.entries)
  const cuparState = await snapshot(cupar)
  const cuparPool = getRoster(cuparState)[1][0].id
  assert.notEqual(cuparPool, pool)
  assert.deepEqual(cuparState.entries.find(([key]) => key.endsWith('/day/1'))[1],
    { open: '07:00', close: '22:00', gapStart: '11:00', gapEnd: '14:30' })
  assert.equal((await send(cupar, operation('edit', pool, { changes: [] }))).status, 409)

  const connected = await local.runtime.dispatchFetch(new URL('api/live', local.url), { headers: { Upgrade: 'websocket', Cookie: a, Origin: origin } })
  assert.equal(connected.status, 101)
  const ws = connected.webSocket
  const messages = []
  ws.addEventListener('message', event => messages.push(JSON.parse(event.data)))
  ws.accept()
  const keyA = pool + '/booking/' + randomUUID()
  const keyB = pool + '/booking/' + randomUUID()
  const addA = operation('edit', pool, { changes: [[keyA, booking(keyA, 'Demo A'), 0]] })
  const addB = operation('edit', pool, { changes: [[keyB, booking(keyB, 'Demo B'), 0]] })
  const [savedA, savedB] = await Promise.all([send(a, addA), send(b, addB)])
  assert.equal(savedA.status, 200, await savedA.clone().text())
  assert.equal(savedB.status, 200, await savedB.clone().text())
  const ackA = await savedA.json()
  const ackB = await savedB.json()
  assert.notEqual(ackA.revision, ackB.revision)
  for (let i = 0; i < 60 && !messages.some(item => item.id === addB.id); i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(messages.some(item => item.type === 'snapshot'))
  assert.ok(messages.some(item => item.id === addB.id))
  assert.equal((await (await send(b, addB)).json()).duplicate, true)
  assert.equal((await send(a, operation('edit', pool, { changes: [[keyA, booking(keyA, 'Stale'), 0]] }))).status, 409)
  const invalid = booking(keyB, 'Invalid')
  invalid.start = 'bad" onmouseover="alert(1)'
  assert.equal((await send(a, operation('edit', pool, { changes: [[keyB, invalid, ackB.revision]] }))).status, 400)

  const second = randomUUID()
  assert.equal((await send(a, operation('archive', pool, { expected: rosterRev }))).status, 400)
  assert.equal((await send(a, operation('duplicate', second, { expected: rosterRev, name: 'Demo Copy', from: pool }))).status, 200)
  let secondState = await snapshot(a)
  assert.equal(secondState.entries.filter(([key]) => key.startsWith(second + '/booking/')).length, 2)
  assert.equal((await send(a, operation('move', second, { expected: getRoster(secondState)[2], direction: -1 }))).status, 200)
  secondState = await snapshot(a)
  assert.equal(getRoster(secondState)[1][0].id, second)
  assert.equal((await send(a, operation('archive', second, { expected: getRoster(secondState)[2] }))).status, 200)
  secondState = await snapshot(a)
  assert.equal((await send(a, operation('unarchive', second, { expected: getRoster(secondState)[2] }))).status, 200)
  secondState = await snapshot(a)
  const prior = secondState.revision
  assert.equal((await send(a, operation('edit', pool, { changes: [[keyB, booking(keyB, 'Changed'), ackB.revision]] }))).status, 200)
  assert.equal((await send(a, operation('restore', pool, { target: prior, expected: prior + 1 }))).status, 200)
  const restored = await snapshot(a)
  assert.equal(restored.entries.find(([key]) => key === keyB)[1].activity, 'Demo B')
  const history = await (await api('history?pool=' + pool, { cookie: a })).json()
  assert.equal(history[0].description, 'Restored an earlier timetable version')

  assert.equal((await api('logout', { cookie: a, method: 'POST' })).status, 200)
  assert.equal((await api('session', { cookie: a })).status, 401)
  const revokedSocket = await local.runtime.dispatchFetch(new URL('api/live', local.url), { headers: { Upgrade: 'websocket', Cookie: a, Origin: origin } })
  assert.equal(revokedSocket.status, 401)
  ws.close()
  const namespace = await local.runtime.getDurableObjectNamespace('WORKSPACES')
  const expiryToken = randomBytes(32).toString('hex')
  const expiryCookie = '__Secure-fslt_timetable_beta=' + east + '.' + expiryToken
  const direct = await namespace.getByName('centre:' + east).fetch('https://internal/start', {
    headers: { 'X-Beta-Centre': east, 'X-Beta-Token': createHash('sha256').update(expiryToken).digest('hex'), 'X-Beta-Expiry': String(Date.now() + 500) },
  })
  assert.equal(direct.status, 200)
  assert.equal((await api('session', { cookie: expiryCookie })).status, 200)
  await new Promise(resolve => setTimeout(resolve, 600))
  assert.equal((await api('session', { cookie: expiryCookie })).status, 401)

  const rotated = { ...local.passphrases, [east]: randomBytes(24).toString('base64url') }
  await local.runtime.setOptions({ ...local.options, bindings: { ...local.options.bindings, BETA_CREDENTIALS: JSON.stringify(makeCredentials(rotated)) } })
  assert.equal((await api('session', { cookie: b })).status, 401)
  local.passphrases[east] = rotated[east]
  const replacement = await login(east)
  assert.equal((await snapshot(replacement)).entries.find(([key]) => key === keyB)[1].activity, 'Demo B')

  let last
  for (let i = 0; i < 13; i++) last = await api('login', { body: { passphrase: 'wrong' } })
  assert.equal(last.status, 429)
  console.log('Worker integration passed: auth, CSRF, unauthorised upgrade, centre isolation, SQLite persistence across runtime reload, initialisation, concurrent changes, conflict, validation, deduplication, live broadcast, pools, history, expiry, revocation and throttling.')
} finally {
  await local.dispose()
  await rm(dataDir, { recursive: true, force: true })
}
