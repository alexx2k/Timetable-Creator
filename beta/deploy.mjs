import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const account = process.env.CLOUDFLARE_ACCOUNT_ID
const token = process.env.CLOUDFLARE_API_TOKEN
if (!account || !token) throw new Error('Set CLOUDFLARE_ACCOUNT_ID and a Workers Scripts write API token.')
const directory = await mkdtemp(join(tmpdir(), 'timetable-beta-upload-'))
const names = ['worker', 'auth', 'model', 'presets', 'workspace', 'publication', 'calendar', 'management', 'assets', 'logo'].map(name => name + '.mjs')
const url = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/timetable-collaborative-beta`

try {
  execFileSync(process.execPath, ['beta/build.mjs', directory])
  const response = await fetch(url + '/settings', { headers: { Authorization: 'Bearer ' + token } })
  const bindings = [{ type: 'durable_object_namespace', name: 'WORKSPACES', class_name: 'Workspace' }]
  const metadata = { main_module: 'worker.mjs', compatibility_date: '2026-07-15', bindings, observability: { enabled: false } }
  if (response.ok) {
    const settings = await response.json()
    const hasSecret = settings.result?.bindings?.some(binding => binding.name === 'BETA_CREDENTIALS' && binding.type === 'secret_text')
    if (!hasSecret) throw new Error('Set the BETA_CREDENTIALS Worker secret before deploying.')
    metadata.keep_bindings = ['secret_text']
  } else if (response.status === 404 && process.argv[2]) {
    const text = await readFile(resolve(process.argv[2]), 'utf8')
    bindings.push({ type: 'secret_text', name: 'BETA_CREDENTIALS', text })
    metadata.migrations = { new_tag: 'sqlite-v1', new_sqlite_classes: ['Workspace'] }
  } else throw new Error('Could not inspect the beta Worker (HTTP ' + response.status + ').')

  const form = new FormData()
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
  for (const name of names) {
    form.append(name, new Blob([await readFile(join(directory, name))], { type: 'application/javascript+module' }), name)
  }
  const deployed = await fetch(url, { method: 'PUT', headers: { Authorization: 'Bearer ' + token }, body: form })
  const payload = await deployed.json()
  if (!deployed.ok || !payload.success) {
    const errors = payload.errors?.map(error => String(error.code)).join(', ')
    throw new Error(`Beta upload failed (HTTP ${deployed.status}${errors ? ', codes ' + errors : ''}).`)
  }
  console.log('Updated timetable-collaborative-beta. Deployment:', payload.result.deployment_id)
} finally {
  await rm(directory, { recursive: true, force: true })
}
