import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { chromium } from 'playwright'
import { customerView } from '../beta/publication.mjs'
import { localWorker } from '../beta/dev.mjs'

const legacy = customerView('legacy', { sessions: {
  lane: { day: 0, start: '10:00', end: '11:00', activity: 'Lane swim', area: 'Lanes 5, 6' },
  half: { day: 0, start: '11:00', end: '12:00', activity: 'Half pool', area: 'Second half of pool' },
} })
assert.equal(legacy.interval, 15)
assert.equal(legacy.laneCount, 6)
assert.deepEqual(legacy.sessions[0].bounds, [4 / 6 * 100, 100])
assert.deepEqual(legacy.sessions[1].bounds, [50, 100])
const local = await localWorker()
const browser = await chromium.launch({
  ...(process.env.TIMETABLE_CHROMIUM ? { executablePath: process.env.TIMETABLE_CHROMIUM } : {}),
})
const centre = 'east-sands'
const base = new URL('public/' + centre, local.url).href
let embedCode = ''
const testHost = createServer((request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end('<!doctype html><html lang="en"><title>Separate embed test</title><body>' + embedCode + '</body></html>')
})
const button = (page, name) => page.getByRole('button', { name, exact: true })
const login = async () => {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await context.newPage()
  await page.goto(local.url.href)
  await page.getByLabel('Centre passphrase').evaluate((input, value) => {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, local.passphrases[centre])
  await button(page, 'Sign in').click()
  await page.locator('#beta-saving').filter({ hasText: /^All changes saved/ }).waitFor()
  return page
}
function api(page, path, body) {
  return page.evaluate(async ({ path, body }) => {
    const response = await fetch('api/' + path, body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }, { path, body })
}

try {
  const [a, b] = await Promise.all([login(), login()])
  const errors = []
  for (const page of [a, b]) page.on('pageerror', error => errors.push(error.message))
  await a.locator('#beta-presence').filter({ hasText: '2 connected' }).waitFor()
  const initial = (await api(a, 'state')).data
  const pool = initial.entries.find(([key]) => key === 'roster')[1][0].id
  const publicLink = base + '/' + pool
  const publicData = publicLink.replace('/public/', '/public-data/')
  const embed = publicLink.replace('/public/', '/embed/')
  const operation = async (page, command, id, fields) => {
    const response = await api(page, 'operation', { id: randomUUID(), createdAt: Date.now(), command, pool: id, ...fields })
    assert.equal(response.status, 200, JSON.stringify(response.data))
    return response.data.revision
  }
  const bookingId = 'staff-booking-id'
  const key = pool + '/booking/' + bookingId
  const draft = (activity, start = '10:00') => ({
    id: bookingId, day: dayNames.indexOf(today), start, end: '11:00', activity, coverageMode: 'lanes',
    lanes: [2, 3], sessionTypeId: '', sessionTypeName: 'INTERNAL TYPE LABEL', colourHex: '#b6defb',
  })
  const guest = await browser.newContext({ viewport: { width: 430, height: 850 }, timezoneId: 'America/Los_Angeles' })
  const publicPage = await guest.newPage()
  const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
  const today = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'Europe/London' }).format()
  const tomorrow = dayNames[(dayNames.indexOf(today) + 1) % 7]
  await publicPage.goto(publicLink)
  await publicPage.getByText('No published timetable is available.').waitFor()
  assert.equal((await guest.request.get(publicData)).status(), 404)
  assert.equal((await guest.request.get(new URL('api/state', local.url).href)).status(), 401)
  assert.equal((await guest.request.get(new URL('api/publication-preview?pool=' + pool, local.url).href)).status(), 401)
  assert.equal((await guest.request.get(publicLink)).headers()['x-frame-options'], 'DENY')
  assert.equal((await guest.request.get(local.url.href)).headers()['x-frame-options'], 'DENY')
  assert.match((await guest.request.get(embed)).headers()['content-security-policy'], /frame-ancestors https: http:$/)
  assert.equal((await guest.request.post(embed)).status(), 405)
  const revision = await operation(b, 'edit', pool, { changes: [[key, draft('Synthetic first session'), 0]] })
  await a.locator('#bookingsList').getByText('Synthetic first session').waitFor({ state: 'attached' })

  const openPreview = async () => {
    const waiting = a.waitForResponse(response => response.url().includes('/api/publication-preview'))
    await button(a, 'Preview & publish').click()
    return (await waiting).json()
  }
  const first = await openPreview()
  assert.equal(first.changes.added, 1)
  const staffPreview = a.locator('.beta-customer-preview')
  await staffPreview.locator('.customer-grid-session').getByText('Synthetic first session').waitFor()
  assert.equal(await button(staffPreview, 'Grid view').getAttribute('aria-pressed'), 'true')
  await button(staffPreview, 'List view').click()
  await staffPreview.locator('.customer-sessions').getByText('Synthetic first session').waitFor()
  await button(staffPreview, 'Grid view').click()
  assert.equal((await guest.request.get(publicData)).status(), 404)

  const moved = await operation(b, 'edit', pool, { changes: [[key, draft('Synthetic second session', '10:15'), revision]] })
  await a.getByText('The draft or current publication changed. Refresh the preview to continue.').waitFor()
  assert.ok(await button(a, 'Confirm publication').isDisabled())
  const stale = await api(a, 'publication', { ...first.preview, pool, command: 'publish' })
  assert.equal(stale.status, 409)
  assert.equal((await guest.request.get(publicData)).status(), 404)

  await button(a, 'Refresh preview').click()
  await a.locator('.beta-customer-preview').getByText('Synthetic second session').waitFor()
  await button(a, 'Confirm publication').click()
  await a.getByText('Timetable published.').waitFor()
  const block = publicPage.locator('.customer-grid-session').filter({ hasText: 'Synthetic second session' })
  await block.waitFor({ timeout: 60_000 })
  assert.equal(await block.evaluate(node => node.style.top), '25%')
  assert.equal(await block.evaluate(node => node.style.height), '50%')
  assert.equal(await button(publicPage, 'Grid view').getAttribute('aria-pressed'), 'true')
  assert.equal(await publicPage.locator('.customer-grid-scroll').evaluate(node => node.scrollWidth > node.clientWidth), true)
  await button(publicPage, 'List view').click()
  await publicPage.locator('.customer-sessions').getByText('Synthetic second session').waitFor()
  await button(publicPage, 'Grid view').click()
  assert.equal(await button(publicPage, 'Today').getAttribute('aria-pressed'), 'true')
  assert.equal(await publicPage.getByRole('heading', { name: new RegExp(today + '.*Today') }).count(), 1)
  assert.equal(await publicPage.getByRole('heading', { name: new RegExp(tomorrow) }).count(), 0)
  await button(publicPage, 'Full week').click()
  await publicPage.getByRole('heading', { name: new RegExp(tomorrow) }).waitFor()

  await button(a, 'Copy link').click()
  await a.getByText('Public link copied.').waitFor()
  assert.equal(await a.evaluate(() => navigator.clipboard.readText()), publicLink)
  await button(a, 'Copy embed code').click()
  await a.getByText('Embed code copied.').waitFor()
  embedCode = await a.evaluate(() => navigator.clipboard.readText())
  assert.ok(embedCode.includes('src="' + embed + '"'))
  await new Promise(resolve => testHost.listen(0, '127.0.0.1', resolve))
  const separate = await guest.newPage()
  await separate.goto('http://127.0.0.1:' + testHost.address().port)
  const frame = separate.frameLocator('iframe[title="Pool timetable"]')
  await button(frame, 'Grid view').waitFor()
  assert.equal(await button(frame, 'Grid view').getAttribute('aria-pressed'), 'true')
  await button(frame, 'List view').click()
  await button(frame, 'Full week').click()
  await frame.getByText('Synthetic second session').waitFor()

  const publicBody = await (await guest.request.get(publicData)).json()
  assert.deepEqual(Object.keys(publicBody.pools[0]).sort(),
    ['admissionsPolicy', 'dates', 'hours', 'id', 'interval', 'laneCount', 'name', 'notices', 'programme', 'sessions', 'subtitle', 'title', 'today', 'venueAddress'])
  assert.deepEqual(Object.keys(publicBody.pools[0].sessions[0]).sort(), ['activity', 'area', 'bounds', 'colour', 'day', 'end', 'start'])
  assert.doesNotMatch(JSON.stringify(publicBody), /INTERNAL TYPE LABEL|staff-booking-id/)
  await button(a, 'Close').click()

  const next = await operation(b, 'edit', pool, { changes: [[key, draft('Synthetic live update', '10:30'), moved]] })
  await a.locator('#bookingsList').getByText('Synthetic live update').waitFor({ state: 'attached' })
  assert.deepEqual(await (await guest.request.get(publicData)).json(), publicBody)
  const state = (await api(b, 'state')).data
  const roster = state.entries.find(([entry]) => entry === 'roster')
  const title = state.entries.find(([entry]) => entry === pool + '/setting/title')
  await operation(b, 'rename', pool, { name: 'Synthetic renamed pool', expected: roster[2], titleExpected: title[2] })
  await button(a, 'Synthetic renamed pool').waitFor()
  assert.deepEqual(await (await guest.request.get(publicData)).json(), publicBody)
  const updated = await openPreview()
  assert.equal(updated.changes.moved, 1)
  assert.equal(updated.changes.details, true)
  const start = Date.now()
  await button(a, 'Confirm publication').click()
  await frame.getByText('Synthetic live update').waitFor({ timeout: 60_000 })
  assert.equal(await button(frame, 'List view').getAttribute('aria-pressed'), 'true')
  assert.ok(Date.now() - start < 60_000)
  await frame.getByRole('heading', { name: 'Synthetic renamed pool' }).waitFor()
  assert.equal(((await (await guest.request.get(publicData)).json()).pools[0]).id, pool)

  await operation(b, 'edit', pool, { changes: [[key, draft('Synthetic private draft'), next]] })
  const beforeRestore = (await api(b, 'state')).data.entries
  const liveBeforeRestore = await (await guest.request.get(publicData)).json()
  await a.getByText('The draft or current publication changed. Refresh the preview to continue.').waitFor()
  await a.getByText('Publication history', { exact: true }).click()
  await button(a, 'Open version history').click()
  await a.locator('.beta-manage-row').filter({ hasText: 'First version' }).getByRole('button', { name: 'Preview version' }).first().click()
  await a.getByRole('button', { name: 'Restore as new draft' }).waitFor()
  a.once('dialog', dialog => dialog.accept())
  await button(a, 'Restore as new draft').click()
  await a.locator('#beta-tabs').getByText('Editing programme').waitFor()
  await button(a, 'Back to standard draft').click()
  const afterRestore = (await api(b, 'state')).data.entries
  assert.deepEqual(afterRestore.filter(([key]) => key === 'roster' || key.startsWith(pool + '/')), beforeRestore.filter(([key]) => key === 'roster' || key.startsWith(pool + '/')))
  assert.deepEqual(await (await guest.request.get(publicData)).json(), liveBeforeRestore)
  assert.equal(await frame.getByText('Synthetic private draft').count(), 0)
  await a.getByText('newer draft changes', { exact: false }).waitFor()

  const other = randomUUID()
  const latestRoster = beforeRestore.find(([entry]) => entry === 'roster')
  await operation(b, 'create', other, { name: 'Unpublished training pool', expected: latestRoster[2] })
  await publicPage.goto(base)
  await button(publicPage, 'Synthetic renamed pool').waitFor()
  assert.equal(await publicPage.getByText('Unpublished training pool').count(), 0)
  const otherPreview = await api(b, 'publication-preview?pool=' + other)
  assert.equal((await api(b, 'publication', { ...otherPreview.data.preview, pool: other, command: 'publish' })).status, 200)
  await publicPage.reload()
  await button(publicPage, 'Unpublished training pool').click()
  await publicPage.getByRole('heading', { name: 'Unpublished training pool' }).waitFor()
  assert.equal((await guest.request.get(base.replace('/east-sands', '/cupar').replace('/public/', '/public-data/'))).status(), 404)
  assert.deepEqual(errors, [])
  console.log('Publication browser tests passed: two staff sessions, private drafts, stale previews, safe public fields, London day, copied URL and iframe, live cross-origin updates, renames, restoration and centre tabs.')
} finally {
  await browser.close()
  if (testHost.listening) await new Promise(resolve => testHost.close(resolve))
  await local.dispose()
}
