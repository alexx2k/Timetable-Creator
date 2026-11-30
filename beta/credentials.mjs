import { createHmac, randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { centres } from './model.mjs'

const destination = resolve(process.argv[2] || '.beta-local/credentials')
await mkdir(destination, { recursive: true, mode: 0o700 })
const pepper = randomBytes(32).toString('hex')
const verifiers = {}
const lines = ['Timetable Creator 3.0 beta', 'Temporary staff passphrases', '', 'https://timetable.alexbalsillie.com/beta', '', 'Keep this file private. Share only the relevant centre passphrase with staff you authorise.', '']
for (const [id, { venueName }] of Object.entries(centres)) {
  const phrase = randomBytes(24).toString('base64url')
  lines.push(venueName, phrase, '')
  verifiers[id] = createHmac('sha256', pepper).update(phrase).digest('hex')
}
await writeFile(join(destination, 'verifiers.json'), JSON.stringify({ pepper, centres: verifiers }), { mode: 0o600, flag: 'wx' })
await writeFile(join(destination, 'Timetable-Creator-beta-passphrases.txt'), lines.join('\n'), { mode: 0o600, flag: 'wx' })
console.log('Wrote private credential files to the chosen directory.')
