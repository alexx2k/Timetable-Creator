import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { localWorker } from '../beta/dev.mjs'

const local = await localWorker()
const dir = await mkdtemp(join(tmpdir(), 'timetable-beta-print-'))
const browser = await chromium.launch({
  ...(process.env.TIMETABLE_CHROMIUM ? { executablePath: process.env.TIMETABLE_CHROMIUM } : {}),
})
const ctxA = await browser.newContext()
const ctxB = await browser.newContext()
const a = await ctxA.newPage()
const b = await ctxB.newPage()
const errors = []
for (const page of [a, b]) {
  page.on('pageerror', error => errors.push(error.message))
  page.on('dialog', async dialog => await dialog.accept())
}
const btn = (page, name) => page.getByRole('button', { name, exact: true })
const enter = (field, value, commit = false) => field.evaluate((node, { value, commit }) => {
  node.value = value
  node.dispatchEvent(new Event(commit ? 'change' : 'input', { bubbles: true }))
}, { value, commit })
const status = (page, prefix = 'All changes saved') => page.waitForFunction(
  text => document.getElementById('beta-saving')?.textContent.startsWith(text), prefix)
const login = async (page, centre) => {
  await page.goto(local.url.href.slice(0, -1))
  await enter(page.getByLabel('Centre passphrase'), local.passphrases[centre])
  await btn(page, 'Sign in').click()
  await status(page)
}
const createPool = async (page, name) => {
  await btn(page, '+ New pool').click()
  await enter(page.getByRole('dialog').getByLabel('Timetable name'), name)
  await btn(page, 'Create timetable').click()
  await status(page)
}

async function dragBooking(page) {
  const track = page.locator('.day-track').first()
  const rect = await track.boundingBox()
  await page.mouse.move(rect.x + rect.width * 0.26, rect.y + 10)
  await page.mouse.down()
  await page.mouse.move(rect.x + rect.width * 0.35, rect.y + 19, { steps: 6 })
  await page.mouse.up()
  await page.locator('[data-quick-type="public-swimming"]').click()
  await status(page)
}

try {
  await Promise.all([login(a, 'east-sands'), login(b, 'east-sands')])
  await a.waitForFunction(() => document.getElementById('beta-presence').textContent.includes('2 connected'))
  await dragBooking(a)
  await b.locator('#sheet [data-booking-id]').first().waitFor()
  assert.match(await b.locator('#bookingsList').innerText(), /Public Swimming/)
  const peerSetting = b.locator('#settingsPanel')
  await peerSetting.locator('summary').click()
  await enter(b.locator('#subtitleInput'), 'Synthetic demo subtitle', true)
  await status(b)
  await a.getByText('Synthetic demo subtitle', { exact: true }).waitFor({ state: 'attached' })
  await btn(a, 'Undo').click()
  await status(a)
  assert.match(await b.locator('#bookingsList').innerText(), /New booking/)
  assert.equal(await a.locator('#sheet .subtitle').textContent(), 'Synthetic demo subtitle')
  await btn(a, 'Undo').click()
  await status(a)
  await b.waitForFunction(() => !document.querySelector('#sheet [data-booking-id]'))
  await btn(a, 'Redo').click()
  await status(a)
  await btn(a, 'Redo').click()
  await status(a)
  await b.waitForFunction(() => document.getElementById('bookingsList').textContent.includes('Public Swimming'))

  await createPool(a, 'Toddler Pool')
  await createPool(a, 'Training Pool')
  await btn(b, 'Training Pool').click()
  assert.equal(await b.locator('#sheet h2').textContent(), 'Training Pool')
  assert.equal(await b.locator('#sheet [data-booking-id]').count(), 0)
  const data = {
    format: 'fslt-pool-timetable', formatVersion: 2,
    project: { name: 'Imported demo' },
    timetable: { title: 'Imported demo', laneCount: 4 },
    bookings: [{ id: 'legacy-demo', day: 0, start: '10:00', end: '10:30', activity: 'Synthetic session', lanes: [1, 2], colourHex: '#b6defb' }],
  }
  await b.locator('#uploadInput').setInputFiles({ name: 'demo.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
  await btn(b, 'Replace current timetable').click()
  await status(b)
  assert.match(await b.locator('#bookingsList').textContent(), /Synthetic session/)
  await btn(a, 'Version history').click()
  await a.getByRole('dialog').getByRole('heading', { name: 'Version history' }).waitFor()
  await btn(a, 'Close').click()

  await a.evaluate(() => {
    window.pdfReady = 0
    window.print = () => { window.pdfReady++ }
  })
  const printReady = count => a.waitForFunction(expected => window.pdfReady === expected, count)
  await btn(a, 'Print / PDF').click()
  await btn(a, 'Print all').click()
  await printReady(1)
  const pdf = join(dir, 'staff-demo.pdf')
  await a.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true })
  if (process.env.TIMETABLE_PDF_OUTPUT) await copyFile(pdf, process.env.TIMETABLE_PDF_OUTPUT)
  if (process.env.TIMETABLE_SKIP_PDF_TOOLS !== '1') {
    const details = execFileSync('pdfinfo', [pdf], { encoding: 'utf8' })
    assert.match(details, /^Pages:\s+3$/m)
    assert.match(details, /Page size:.*\(A4\)/)
    const printable = execFileSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8' })
    for (const title of ['Main Pool Timetable', 'Toddler Pool', 'Imported demo']) assert.ok(printable.toLowerCase().includes(title.toLowerCase()), title)
    assert.match(printable, /Admission policy/i)
    const images = execFileSync('pdfimages', ['-list', pdf], { encoding: 'utf8' })
    for (const page of [1, 2, 3]) assert.match(images, new RegExp('^\\s*' + page + '\\s+\\d+ image', 'm'))
    assert.doesNotMatch(printable, /All changes saved|Version history|Sign out|Timetable actions/)

    await btn(a, 'Print / PDF').click()
    await a.getByLabel('Toddler Pool', { exact: true }).check()
    await btn(a, 'Print selected').click()
    await printReady(2)
    const selected = join(dir, 'selected.pdf')
    await a.pdf({ path: selected, preferCSSPageSize: true, printBackground: true })
    assert.match(execFileSync('pdfinfo', [selected], { encoding: 'utf8' }), /^Pages:\s+2$/m)
    await btn(a, 'Print / PDF').click()
    await btn(a, 'Print current').click()
    await printReady(3)
    const current = join(dir, 'current.pdf')
    await a.pdf({ path: current, preferCSSPageSize: true, printBackground: true })
    assert.match(execFileSync('pdfinfo', [current], { encoding: 'utf8' }), /^Pages:\s+1$/m)
  }

  await ctxA.setOffline(true)
  await a.evaluate(() => beta.socket.close())
  await status(a, 'Reconnecting')
  assert.equal(await a.locator('main').evaluate(node => node.inert), true)
  await ctxA.setOffline(false)
  await status(a)
  await btn(b, 'Sign out').click()
  await b.getByLabel('Centre passphrase').waitFor()
  await login(b, 'cupar')
  assert.equal(await b.locator('#sheet [data-booking-id]').count(), 0)
  assert.equal(await b.locator('#sheet .beta-closure').count(), 2)
  const signInRequests = []
  await b.route('**/beta/api/login', async route => {
    signInRequests.push({ url: route.request().url(), pageURL: b.url() })
    await route.continue()
  })
  const link = (centre, root = local.url.href) => root + '#' + encodeURIComponent(local.passphrases[centre])
  await b.goto(link('east-sands'))
  await b.locator('#beta-centre').filter({ hasText: 'East Sands' }).waitFor()
  await status(b)
  assert.equal(b.url(), local.url.href)
  assert.equal(signInRequests.length, 1)
  assert.equal(signInRequests[0].pageURL, local.url.href)
  assert.equal(signInRequests[0].url, new URL('api/login', local.url).href)
  await b.goto(local.url.href + '#invalid-demo-passphrase')
  await b.locator('#beta-alert').getByText('That passphrase did not match a leisure centre.').waitFor()
  assert.equal(b.url(), local.url.href)
  assert.match(await b.locator('#beta-centre').textContent(), /East Sands/)
  await btn(b, 'Sign out').click()
  await b.getByLabel('Centre passphrase').waitFor()
  await b.goto(local.url.href + '#%ZZ')
  await b.locator('#login-message').getByText('This sign-in link is invalid.').waitFor()
  assert.equal(b.url(), local.url.href)
  assert.equal(signInRequests.length, 2)
  await b.goto(link('cupar', local.url.href.slice(0, -1)))
  await b.locator('#beta-centre').filter({ hasText: 'Cupar' }).waitFor()
  await status(b)
  assert.equal(b.url(), local.url.href)
  assert.equal(signInRequests.length, 3)
  assert.deepEqual(errors, [])
  console.log('Chromium passed: sign-in, two independent sessions, live drag edit, separate peer change preserved through undo/redo, pool creation, V2 replacement, history, 1-, 2- and 3-page A4 PDFs, offline controls, reconnect, logout, Cupar split hours, and direct sign-in links with fragment removal and invalid-link handling.')
} finally {
  await browser.close()
  await local.dispose()
  await rm(dir, { recursive: true, force: true })
}
