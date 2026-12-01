import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const root = fileURLToPath(new URL('../', import.meta.url))
const out = resolve(process.argv[2] || 'beta-dist')
await mkdir(out, { recursive: true })
const assets = {}
const { version } = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
const label = version.replace(/^([0-9]+\.[0-9]+)\.0-beta\./, '$1 beta ')
const rawHtml = await readFile(resolve(root, 'index.html'), 'utf8')
const index = rawHtml
  .replace(/<script>\s*try\s*\{[\s\S]*?<\/script>/, '<script src="/beta/js/login.js"></script>')
  .replace('data-app-version="2.2"', `data-app-version="${version}"`)
  .replace('</head>', '<link rel="stylesheet" href="css/beta.css">\n<link rel="stylesheet" href="css/public-timetable.css">\n</head>')
  .replace('<script src="js/boot.js"></script>', '<script src="js/public-renderer.js"></script><script src="js/beta-client.js"></script><script src="js/qrcode.js"></script><script src="js/qr-client.js"></script><script src="js/management-client.js"></script><script src="js/publication-client.js"></script>')
  .replace('<body>', `<body class="beta-workspace">\n<header class="beta-bar"><strong id="beta-centre">Timetable Creator</strong><output id="beta-saving" aria-live="polite">Connecting…</output><span id="beta-presence"></span><small>${label}</small><button type="button" class="secondary" id="beta-logout">Sign out</button></header><nav id="beta-tabs" class="beta-tabs" aria-label="Pool timetables"></nav><div class="beta-alert" id="beta-alert" role="status"></div><dialog class="beta-dialog" id="beta-dialog"></dialog><div class="beta-print"></div>`)
const htmlType = 'text/html; charset=utf-8'
const jsType = 'application/javascript; charset=utf-8'
const cssType = 'text/css; charset=utf-8'
assets['/index.html'] = [htmlType, index]
assets['/login.html'] = [htmlType, (await readFile(resolve(root, 'beta/login.html'), 'utf8')).replaceAll('{{version}}', version).replaceAll('{{label}}', label)]
assets['/fslt-logo.png'] = ['image/png', (await readFile(resolve(root, 'fslt-logo.png'))).toString('base64'), true]
for (const [folder, type] of [['js', jsType], ['css', cssType]]) {
  for (const name of await readdir(resolve(root, folder))) {
    if (name === 'boot.js') continue
    let source = await readFile(resolve(root, folder, name), 'utf8')
    if (name === 'theme.js') source = source.replace("'timetableCreatorTheme'", "'fslt-timetable-beta-theme'")
    assets[`/${folder}/${name}`] = [type, source]
  }
}
assets['/css/beta.css'] = [cssType, await readFile(resolve(root, 'beta/beta.css'), 'utf8')]
assets['/public-timetable.html'] = [htmlType, await readFile(resolve(root, 'beta/public-timetable.html'), 'utf8')]
assets['/css/public-timetable.css'] = [cssType, await readFile(resolve(root, 'beta/public-timetable.css'), 'utf8')]
for (const name of ['beta-client.js', 'login.js', 'publication-client.js', 'public-renderer.js', 'public-page.js', 'management-client.js', 'qr-client.js']) {
  assets['/js/' + name] = [jsType, await readFile(resolve(root, 'beta', name), 'utf8')]
}
assets['/js/qrcode.js'] = [jsType, await readFile(resolve(root, 'beta/vendor/qrcode.js'), 'utf8')]
for (const [path, [, contents, encoded]] of Object.entries(assets)) {
  const target = resolve(out, 'site' + path)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, encoded ? Buffer.from(contents, 'base64') : contents)
}
const textAssets = Object.fromEntries(Object.entries(assets).filter(([, value]) => !value[2])
  .map(([path, [type, contents]]) => [path, [type, gzipSync(contents).toString('base64'), 'gzip']]))
await writeFile(resolve(out, 'assets.mjs'), `import { logo } from './logo.mjs'\nexport const assets = ${JSON.stringify(textAssets)}\nassets['/fslt-logo.png'] = ['image/png', logo, 'base64']\n`)
await writeFile(resolve(out, 'logo.mjs'), `export const logo = ${JSON.stringify(assets['/fslt-logo.png'][1])}\n`)
for (const name of ['worker', 'workspace', 'model', 'auth', 'presets', 'publication', 'calendar', 'management']) {
  await writeFile(resolve(out, name + '.mjs'), await readFile(resolve(root, 'beta', name + '.mjs')))
}
