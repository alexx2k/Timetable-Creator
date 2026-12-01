import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { addDays, applyException, datedWeek, londonDate, londonWeek, programmeConflict, programmeOn, sessionKey, validDate } from '../beta/calendar.mjs'
import { localWorker } from '../beta/dev.mjs'

assert.equal(validDate('2026-02-30'), false)
assert.equal(validDate('2028-02-29'), true)
for (const [iso, day] of [
  ['2026-03-28T23:59:59Z', '2026-03-28'], ['2026-03-29T00:00:00Z', '2026-03-29'],
  ['2026-03-29T23:00:00Z', '2026-03-30'], ['2026-10-24T22:59:59Z', '2026-10-24'],
  ['2026-10-24T23:00:00Z', '2026-10-25'], ['2026-10-25T00:30:00Z', '2026-10-25'],
  ['2026-10-25T01:30:00Z', '2026-10-25'], ['2026-10-25T23:59:59Z', '2026-10-25'],
  ['2026-10-26T00:00:00Z', '2026-10-26'],
]) assert.equal(londonDate(Date.parse(iso)), day, iso)
const baseline = { title: 'Baseline', hours: Array.from({ length: 7 }, () => ({ open: '09:00', close: '18:00' })), sessions: [] }
const winter = { ...baseline, title: 'Winter', start: '2026-02-01' }
const easter = { ...baseline, title: 'Easter', start: '2026-03-29', end: '2026-04-02' }
assert.equal(programmeOn(baseline, [winter, easter], '2026-03-28'), winter)
assert.equal(programmeOn(baseline, [winter, easter], '2026-03-29'), easter)
assert.equal(programmeOn(baseline, [winter, easter], '2026-04-02'), easter)
assert.equal(programmeOn(baseline, [winter, easter], '2026-04-03'), winter)
assert.equal(programmeConflict({ start: '2026-04-02', end: '2026-04-04' }, [winter, easter]), easter)
assert.equal(programmeConflict({ start: '2026-04-03', end: '2026-04-04' }, [winter, easter]), undefined)
const closure = { kind: 'closure', name: 'Galaday closure', from: '2026-04-01', to: '2026-04-02' }
const week = datedWeek({ baseline, approved: [winter, easter], exceptions: [closure] }, londonWeek('2026-04-01'), '2026-04-01')
assert.equal(week.title, 'Easter')
assert.deepEqual(week.hours.map(hour => !!hour.closed), [false, false, true, true, false, false, false])
assert.deepEqual(week.notices.filter(Boolean), ['Galaday closure', 'Galaday closure'])
const swim = { start: '09:00', end: '10:00', activity: 'Public swim', area: '', day: 0 }
const normal = { date: '2026-03-30', hours: baseline.hours[0], sessions: [swim] }
assert.equal(applyException(normal, { kind: 'cancel', target: sessionKey(swim) }).sessions.length, 0)
assert.equal(applyException(normal, { kind: 'partial', start: '09:30', end: '11:00' }).sessions.length, 0)
assert.equal(applyException(normal, { kind: 'hours', start: '09:30', end: '11:00' }).hours.open, '09:30')
assert.equal(applyException(normal, { kind: 'event', start: '10:00', end: '11:00', activity: 'Gala' }).sessions.length, 2)
assert.equal(applyException(normal, { kind: 'replacement', target: sessionKey(swim), start: '10:00', end: '11:00', activity: 'Gala' }).sessions[0].activity, 'Gala')

const local = await localWorker()
const browser = await chromium.launch({
  ...(process.env.TIMETABLE_CHROMIUM ? { executablePath: process.env.TIMETABLE_CHROMIUM } : {}),
})
const button = (page, name) => page.getByRole('button', { name, exact: true })
const api = (context, path, body) => context.request.fetch(new URL('api/' + path, local.url).href, body && {
  method: 'POST', headers: { Origin: local.url.origin }, data: body,
})
async function expectStatus(response, expected = 200) {
  const data = await response.json()
  assert.equal(response.status(), expected, JSON.stringify(data))
  return data
}

try {
  const staff = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'], viewport: { width: 390, height: 850 } })
  const colleague = await browser.newContext()
  const other = await browser.newContext()
  const guest = await browser.newContext()
  for (const [context, centre] of [[staff, 'east-sands'], [colleague, 'east-sands'], [other, 'cupar']]) {
    await expectStatus(await api(context, 'login', { passphrase: local.passphrases[centre] }))
  }
  const state = await expectStatus(await api(staff, 'state'))
  const pool = state.entries.find(([key]) => key === 'roster')[1][0].id
  const management = (context, fields = {}) => api(context, 'management?' + new URLSearchParams({ pool, ...fields }))
  const manage = (context, command, fields) => api(context, 'manage', { pool, command, ...fields })
  const publicPath = new URL('public-data/east-sands/' + pool, local.url).href
  const publication = await expectStatus(await api(staff, 'publication-preview?pool=' + pool))
  await expectStatus(await api(staff, 'publication', { pool, command: 'publish', ...publication.preview }))
  const { today, versions } = await expectStatus(await management(staff))
  assert.ok(versions.some(row => row.kind === 'published'))
  const season = randomUUID()
  await expectStatus(await manage(staff, 'create', { id: season, name: 'Summer programme', from: pool }))
  const preview = await expectStatus(await management(colleague, { view: 'programme', id: season }))
  let proposal = { id: season, start: addDays(today, 1), end: addDays(today, 2), revision: preview.revision, expected: 0 }
  const change = await expectStatus(await api(colleague, 'operation', {
    id: randomUUID(), createdAt: Date.now(), command: 'edit', pool: season,
    changes: [[season + '/setting/title', 'Summer holidays', preview.revision]],
  }))
  await expectStatus(await manage(staff, 'approve', proposal), 409)
  proposal = { ...proposal, revision: change.revision }
  await expectStatus(await manage(staff, 'approve', proposal))
  assert.ok((await expectStatus(await management(staff))).versions.some(row => row.kind === 'recovery'))
  assert.equal((await expectStatus(await guest.request.get(publicPath))).pools[0].title, 'Main Pool Timetable')
  assert.equal((await expectStatus(await management(staff))).approved[0].status, 'Scheduled')
  await expectStatus(await management(other), 404)
  await expectStatus(await management(guest), 401)
  await expectStatus(await manage(other, 'approve', proposal), 404)

  const conflict = randomUUID()
  await expectStatus(await manage(staff, 'create', { id: conflict, name: 'Conflicting programme' }))
  const otherPreview = await expectStatus(await management(staff, { view: 'programme', id: conflict }))
  const err = await expectStatus(await manage(staff, 'approve', { ...proposal, id: conflict, revision: otherPreview.revision }), 409)
  assert.match(err.error, /Summer programme/)
  const temporary = randomUUID()
  const rule = { kind: 'closure', name: 'Pool maintenance', from: today, to: proposal.start }
  await expectStatus(await manage(staff, 'save-exception', { id: temporary, rule, expected: 0 }))
  const stored = (await expectStatus(await management(colleague))).exceptions[0]
  assert.equal(stored.published, null)
  assert.ok(!(await expectStatus(await guest.request.get(publicPath))).pools[0].notices.includes(rule.name))
  const { days } = await expectStatus(await manage(colleague, 'preview-exception', { id: temporary, rule, expected: stored.saved }))
  assert.equal(days.length, 2)
  assert.ok(days.every(day => day.hours.closed))
  await expectStatus(await manage(colleague, 'publish-exception', { id: temporary, rule, expected: stored.saved }))
  const publicView = (await expectStatus(await guest.request.get(publicPath))).pools[0]
  assert.ok(publicView.notices.includes(rule.name))
  assert.equal(publicView.hours[publicView.dates.indexOf(today)].closed, true)
  assert.doesNotMatch(JSON.stringify(publicView), new RegExp(season))

  const page = await staff.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(local.url.href)
  await page.locator('#beta-saving').filter({ hasText: /^All changes saved/ }).waitFor()
  await button(page, 'Manage timetables').click()
  await page.getByText('Pool maintenance', { exact: true }).waitFor()
  await button(page, 'QR code').click()
  const publicLink = new URL('public/east-sands/' + pool, local.url).href
  await page.getByRole('link', { name: publicLink, exact: true }).waitFor()
  const qrData = await page.evaluate(id => qrArtwork(id), pool)
  assert.equal(qrData.link, publicLink)
  assert.match(qrData.png, /^data:image\/png;base64,/)
  assert.match(qrData.svg, /<svg/)
  for (const format of ['PNG', 'SVG']) {
    const downloadEvent = page.waitForEvent('download')
    await button(page, 'Download ' + format).click()
    assert.equal((await downloadEvent).suggestedFilename(), 'pool-timetable-qr.' + format.toLowerCase())
  }
  await button(page, 'Close').click()
  await page.evaluate(() => { window.print = () => { window.datedPrintReady = true } })
  await button(page, 'Print / PDF').click()
  await page.getByLabel('Include QR code for published pools').check()
  await page.locator('.beta-dialog').getByLabel('First day').fill(today)
  await page.locator('.beta-dialog').getByLabel('Last day').fill(proposal.start)
  await button(page, 'Print date range').click()
  await page.waitForFunction(() => window.datedPrintReady === true)
  assert.equal(await page.locator('.beta-dated-sheet .beta-qr img').count(), 1)
  assert.ok((await page.pdf({ preferCSSPageSize: true })).length > 1000)

  const publicPage = await guest.newPage()
  await publicPage.setViewportSize({ width: 390, height: 850 })
  await publicPage.goto(publicLink)
  await publicPage.locator('.customer-grid-day').getByText(rule.name).waitFor()
  await button(publicPage, 'List view').click()
  await publicPage.locator('.customer-day').getByText(rule.name).waitFor()
  await page.reload()
  await page.locator('#beta-saving').filter({ hasText: /^All changes saved/ }).waitFor()
  await button(page, 'Manage timetables').click()
  await button(page, 'Upcoming programmes').click()
  await page.getByText('Summer programme', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Management passed: London midnight and DST, programme precedence, expiry, exception rules, approval conflicts, draft isolation, QR downloads, dated A4 PDF, public Grid and List views, permissions and refresh.')
} finally {
  await browser.close()
  await local.dispose()
}
