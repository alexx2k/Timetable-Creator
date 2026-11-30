import { createHmac, randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { Miniflare } from 'miniflare'
import { centres } from './model.mjs'

export function makeCredentials(passphrases, pepper = randomBytes(32).toString('hex')) {
  return {
    pepper,
    centres: Object.fromEntries(Object.entries(passphrases).map(([id, phrase]) => [
      id, createHmac('sha256', pepper).update(phrase).digest('hex'),
    ])),
  }
}

export async function localWorker({ port = 0, persist } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'timetable-beta-'))
  const passphrases = Object.fromEntries(Object.keys(centres).map(id => [id, randomBytes(24).toString('base64url')]))
  execFileSync(process.execPath, [resolve('beta/build.mjs'), directory])
  const options = {
    host: 'localhost', port,
    modules: true, modulesRoot: directory,
    scriptPath: join(directory, 'worker.mjs'),
    compatibilityDate: '2026-07-15',
    durableObjects: { WORKSPACES: { className: 'Workspace', useSQLite: true } },
    durableObjectsPersist: persist,
    bindings: { BETA_CREDENTIALS: JSON.stringify(makeCredentials(passphrases)), BETA_HOST: 'localhost' },
  }
  const runtime = new Miniflare(options)
  try {
    const url = new URL('/beta/', await runtime.ready)
    return {
      runtime, url, passphrases, options: { ...options, port: Number(url.port) },
      async dispose() {
        await runtime.dispose()
        await rm(directory, { recursive: true, force: true })
      },
    }
  } catch (error) {
    await runtime.dispose()
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const local = await localWorker({ port: 8787, persist: resolve('.beta-local') })
  await writeFile('.beta-local/passphrases.json', JSON.stringify(local.passphrases, null, 2), { mode: 0o600 })
  process.stdout.write(`Open ${local.url}. Temporary local passphrases are in .beta-local/passphrases.json.\n`)
  process.on('SIGINT', async () => { await local.dispose(); process.exit(0) })
}
