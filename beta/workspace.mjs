import { DurableObject } from 'cloudflare:workers'
import { bookingDuringClosure, centreDetails, defaultPool, entityId, validChange, validOp, validRoster } from './model.mjs'
import { customerSnapshot, customerView, publicationChanges, publicationFormat, publicationLimit } from './publication.mjs'
import { Management, Rejected } from './management.mjs'
import { credentials, verifier } from './auth.mjs'

const HISTORY_LIMIT = 120
const PREVIEW_MINUTES = 15
const BODY_LIMIT = 3_000_000
const result = (value, status = 200) => Response.json(value, { status })

export async function readJson(request, maxLength = BODY_LIMIT) {
  if (!request.body || !request.headers.get('content-type')?.startsWith('application/json')) throw new Error('Invalid body')
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let content = ''
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > maxLength) {
        await reader.cancel()
        throw new Error('Request too large')
      }
      content += decoder.decode(chunk.value, { stream: true })
    }
    return JSON.parse(content + decoder.decode())
  } finally {
    reader.releaseLock()
  }
}

export class Workspace extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS entity (key TEXT PRIMARY KEY, value TEXT, rev INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS session (token TEXT PRIMARY KEY, expires INTEGER NOT NULL, generation TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS work (id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL, saved INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS history (rev INTEGER PRIMARY KEY, saved INTEGER NOT NULL, pool TEXT, description TEXT NOT NULL, changes TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receipt (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, ts INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS receipt_ts ON receipt (ts);
      CREATE INDEX IF NOT EXISTS session_expires ON session (expires);
      CREATE TABLE IF NOT EXISTS publication (
        id INTEGER PRIMARY KEY, pool TEXT NOT NULL, saved INTEGER NOT NULL, source INTEGER NOT NULL,
        restored_from INTEGER, snapshot TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS publication_pool ON publication (pool, id DESC);
      CREATE TABLE IF NOT EXISTS login_limit (id INTEGER PRIMARY KEY CHECK (id = 1), expires INTEGER NOT NULL, attempts INTEGER NOT NULL);
    `)
    this.management = new Management(this)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  row(query, ...bindings) {
    return this.sql.exec(query, ...bindings).toArray()[0]
  }

  work() {
    return this.row('SELECT revision, saved FROM work WHERE id = 1')
  }

  entity(key) {
    const row = this.row('SELECT value, rev FROM entity WHERE key = ?', key)
    return row ? { value: JSON.parse(row.value), rev: row.rev } : { value: null, rev: 0 }
  }

  entries(pool) {
    return this.sql.exec('SELECT key, value, rev FROM entity WHERE key >= ? AND key < ? ORDER BY rowid', pool + '/', pool + '0')
      .toArray().map(row => [row.key, JSON.parse(row.value), row.rev])
  }

  initialise(centre) {
    if (this.work()) return
    this.ctx.storage.transactionSync(() => {
      const id = crypto.randomUUID()
      this.sql.exec('INSERT INTO work VALUES (1, 1, ?)', Date.now())
      const entities = [['roster', [{ id, name: 'Main Pool', archived: false }]], ...defaultPool(centre, id, 'Main Pool')]
      for (const [key, value] of entities) this.write(key, value, 1)
    })
  }

  write(key, value, rev) {
    this.sql.exec('INSERT INTO entity VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, rev = excluded.rev',
      key, JSON.stringify(value), rev)
  }

  snapshot(centre) {
    const roster = this.entity('roster')
    const programmes = this.management.records()
    return {
      type: 'snapshot', centre, centreName: centreDetails(centre).venueName, ...this.work(),
      publications: this.publicationStatuses(),
      entries: [['roster', roster.value, roster.rev], ...roster.value.flatMap(pool => this.entries(pool.id)), ...programmes,
        ...programmes.flatMap(([, item]) => item ? this.entries(item.id) : [])],
    }
  }

  allowLogin() {
    const now = Date.now()
    const row = this.row('SELECT expires, attempts FROM login_limit WHERE id = 1')
    if (row?.expires > now && row.attempts >= 12) return result({ error: 'Too many attempts. Try again in ten minutes.' }, 429)
    if (row?.expires > now) this.sql.exec('UPDATE login_limit SET attempts = attempts + 1 WHERE id = 1')
    else this.sql.exec('INSERT OR REPLACE INTO login_limit VALUES (1, ?, 1)', now + 600_000)
    return result({ ok: true })
  }

  validSession(centre, token) {
    const generation = credentials(this.env)?.centres[centre]
    if (!generation || !token) return null
    return this.row('SELECT expires FROM session WHERE token = ? AND expires > ? AND generation = ?', token, Date.now(), generation)
  }

  async scheduleExpiry() {
    const next = this.row('SELECT MIN(expires) AS expiry FROM session').expiry
    if (next !== null) {
      const alarm = await this.ctx.storage.getAlarm()
      if (alarm === null || next < alarm) await this.ctx.storage.setAlarm(next)
    }
  }

  async alarm() {
    this.sql.exec('DELETE FROM session WHERE expires <= ?', Date.now())
    this.presence()
    const next = this.row('SELECT MIN(expires) AS expiry FROM session').expiry
    if (next !== null) await this.ctx.storage.setAlarm(next)
  }

  async fetch(request) {
    const url = new URL(request.url)
    const action = url.pathname.slice(1)
    if (action === 'throttle') return this.allowLogin()
    const centre = request.headers.get('X-Beta-Centre')
    if (action === 'published' && request.method === 'GET' && centreDetails(centre)) {
      return this.management.publicViews(centreDetails(centre).venueName, url.searchParams.get('pool'))
    }
    const token = request.headers.get('X-Beta-Token')
    if (!centreDetails(centre) || !/^[a-f0-9]{64}$/.test(token || '')) return result({ error: 'Sign in to continue.' }, 401)
    if (action === 'start') {
      const generation = credentials(this.env)?.centres[centre]
      const expires = Number(request.headers.get('X-Beta-Expiry'))
      if (!generation || !Number.isSafeInteger(expires) || expires <= Date.now()) return result({ error: 'Sign-in unavailable.' }, 503)
      this.initialise(centre)
      this.sql.exec('INSERT INTO session VALUES (?, ?, ?)', token, expires, generation)
      await this.scheduleExpiry()
      return result({ centre })
    }
    if (!this.validSession(centre, token)) return result({ error: 'Sign in to continue.' }, 401)
    if (action === 'logout') {
      this.sql.exec('DELETE FROM session WHERE token = ?', token)
      this.presence()
      return result({ ok: true })
    }
    if (action === 'session') return result({ centre })
    if (action === 'state') return result(this.snapshot(centre))
    if (action === 'history') return result(this.history(url.searchParams.get('pool')))
    if (action === 'live' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const [client, server] = Object.values(new WebSocketPair())
      this.ctx.acceptWebSocket(server)
      server.serializeAttachment({ centre, token })
      this.send(server, this.snapshot(centre))
      this.presence()
      return new Response(null, { status: 101, webSocket: client })
    }
    if (action === 'management' || action === 'manage') {
      try {
        if (action === 'management') return result(this.management.read(url.searchParams.get('pool'), url))
        let body
        try { body = await readJson(request, 8192) } catch { throw new Rejected('Invalid timetable request.') }
        if (!this.validSession(centre, token)) throw new Rejected('Sign in to continue.', 401)
        const message = this.ctx.storage.transactionSync(() => this.management.mutate(centre, body))
        if (message.type === 'change') for (const socket of this.liveSockets()) this.send(socket, message)
        return result(message)
      } catch (error) {
        if (error instanceof Rejected) return result({ error: error.message }, error.status)
        throw error
      }
    }
    if (action === 'publication-preview' || action === 'publication') {
      try {
        if (action === 'publication-preview') return result(await this.preview(url.searchParams.get('pool'), token))
        let body
        try { body = await readJson(request, 2048) } catch { throw new Rejected('Invalid publication request.') }
        return result(await this.changePublication(centre, token, body))
      } catch (error) {
        if (error instanceof Rejected) return result({ error: error.message }, error.status)
        throw error
      }
    }
    if (action === 'operation') {
      let op
      try {
        op = await readJson(request)
        if (!this.validSession(centre, token)) return result({ error: 'Sign in to continue.' }, 401)
        return result(this.commit(centre, op))
      } catch (error) {
        if (error instanceof Rejected) return result({ error: error.message }, error.status)
        if (!op) return result({ error: 'Invalid operation.' }, 400)
        throw error
      }
    }
    return result({ error: 'Page not found.' }, 404)
  }

  publicDraft(poolId) {
    if (!entityId.test(poolId || '')) throw new Rejected('Invalid timetable.')
    const pool = this.entity('roster').value.find(item => item.id === poolId && !item.archived)
    if (!pool) throw new Rejected('This draft is archived or unavailable.', 409)
    const entries = this.entries(poolId)
    return { revision: entries.reduce((latest, [, , rev]) => Math.max(latest, rev), 0), snapshot: customerSnapshot(pool, entries) }
  }

  publicationStatuses() {
    return this.sql.exec(`
      SELECT pool, id, saved, source FROM publication
      WHERE id IN (SELECT MAX(id) FROM publication GROUP BY pool)
    `).toArray()
  }

  publicationHistory(pool) {
    return this.sql.exec(
      'SELECT id, saved, source, restored_from AS restoredFrom FROM publication WHERE pool = ? ORDER BY id DESC', pool,
    ).toArray()
  }

  previewProof(token, claims) {
    return verifier(credentials(this.env).pepper, JSON.stringify([token, publicationFormat, ...claims]))
  }

  async preview(pool, token) {
    const draft = this.publicDraft(pool)
    const current = this.row('SELECT id, snapshot FROM publication WHERE pool = ? ORDER BY id DESC LIMIT 1', pool)
    const expires = Date.now() + PREVIEW_MINUTES * 60_000
    const claims = [pool, draft.revision, current?.id || 0, expires]
    const history = this.publicationHistory(pool)
    const changes = publicationChanges(current && JSON.parse(current.snapshot), draft.snapshot)
    const proof = await this.previewProof(token, claims)
    return {
      pool: customerView(pool, draft.snapshot), history, changes,
      preview: { revision: draft.revision, current: current?.id || 0, expires, proof },
    }
  }

  async changePublication(centre, token, body) {
    if (!body || typeof body.pool !== 'string' || !entityId.test(body.pool) ||
        !Number.isSafeInteger(body.current) || body.current < 0) throw new Rejected('Invalid publication request.')
    const { pool, command, current, revision, expires, proof } = body
    const stale = 'The draft or current publication changed, or the preview expired. Refresh the preview to continue.'
    if (command === 'publish') {
      if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(expires) || expires < Date.now() ||
          await this.previewProof(token, [pool, revision, current, expires]) !== proof) throw new Rejected(stale, 409)
    } else {
      throw new Rejected('Invalid publication request.')
    }
    if (!this.validSession(centre, token)) throw new Rejected('Sign in to continue.', 401)
    const status = this.ctx.storage.transactionSync(() => {
      const latest = this.sql.exec('SELECT id, source, snapshot FROM publication WHERE pool = ? ORDER BY id DESC LIMIT 2', pool).toArray()
      if ((latest[0]?.id || 0) !== current) throw new Rejected(stale, 409)
      const draft = this.publicDraft(pool)
      if (draft.revision !== revision) throw new Rejected(stale, 409)
      const source = revision
      const snapshot = JSON.stringify(draft.snapshot)
      const saved = Date.now()
      const { id } = this.row(
        'INSERT INTO publication (pool, saved, source, restored_from, snapshot) VALUES (?, ?, ?, ?, ?) RETURNING id',
        pool, saved, source, null, snapshot,
      )
      this.sql.exec(
        'DELETE FROM publication WHERE pool = ? AND id NOT IN (SELECT id FROM publication WHERE pool = ? ORDER BY id DESC LIMIT ?)',
        pool, pool, publicationLimit,
      )
      this.management.validatePublishedExceptions(pool)
      this.management.saveVersion(pool, pool, 'published', this.entries(pool), draft.snapshot, saved)
      return { pool, id, saved, source }
    })
    for (const socket of this.liveSockets()) this.send(socket, { type: 'publication', status })
    return status
  }

  send(socket, info) {
    try { socket.send(typeof info === 'string' ? info : JSON.stringify(info)) } catch {}
  }

  liveSockets(except) {
    return this.ctx.getWebSockets().filter(socket => {
      if (socket === except || socket.readyState !== WebSocket.OPEN) return false
      const { centre, token } = socket.deserializeAttachment()
      if (this.validSession(centre, token)) return true
      socket.close(4001, 'Sign in again')
      return false
    })
  }

  presence(except) {
    const sockets = this.liveSockets(except)
    const message = JSON.stringify({ type: 'presence', editors: sockets.length })
    for (const socket of sockets) this.send(socket, message)
  }

  webSocketClose(socket, code) {
    try { socket.close(code === 1006 ? 1000 : code, '') } catch {}
    this.presence(socket)
  }

  webSocketError(socket) {
    this.presence(socket)
  }

  webSocketMessage(socket) {
    const { centre, token } = socket.deserializeAttachment()
    if (!this.validSession(centre, token)) socket.close(4001, 'Sign in again')
    else socket.close(1008, 'Unexpected message')
  }

  history(pool) {
    if (!pool || !entityId.test(pool)) return []
    return this.sql.exec('SELECT rev, saved, description FROM history WHERE pool = ? ORDER BY rev DESC LIMIT ?', pool, HISTORY_LIMIT).toArray()
  }

  poolChanges(centre, op, roster) {
    const command = op.command
    const creating = command === 'create' || command === 'duplicate' || command === 'import'
    const pool = roster.find(item => item.id === op.pool)
    const next = roster.map(item => ({ ...item }))
    const target = next.find(item => item.id === op.pool)
    let entries = []
    if (creating) {
      if (pool || this.management.meta(op.pool) || this.entries(op.pool).length || roster.length >= 12) throw new Rejected('This workspace can hold up to 12 timetables, including archived timetables.')
      next.push({ id: op.pool, name: op.name, archived: false })
      if (command === 'duplicate') {
        if (!roster.some(item => item.id === op.from && !item.archived)) throw new Rejected('The source timetable is unavailable.')
        const prefix = op.from + '/'
        entries = this.entries(op.from).filter(([, value]) => value !== null)
          .map(([key, value]) => [op.pool + '/' + key.slice(prefix.length), value])
        const title = entries.find(([key]) => key === op.pool + '/setting/title')
        title[1] = op.name
      } else {
        entries = defaultPool(centre, op.pool, op.name)
        if (command === 'import') entries = [...new Map([...entries, ...this.cleanChanges(op, op.pool).map(([key, value]) => [key, value])])]
      }
    } else {
      if (!pool) throw new Rejected('The timetable is unavailable.', 409)
      if (command === 'rename') {
        if (this.entity(op.pool + '/setting/title').rev !== op.titleExpected) {
          throw new Rejected('The printed title changed. Review it before renaming the timetable.', 409)
        }
        target.name = op.name
        entries.push([op.pool + '/setting/title', op.name])
      } else if (command === 'archive' || command === 'unarchive') {
        target.archived = command === 'archive'
      } else if (command === 'move') {
        const index = next.indexOf(target)
        const step = op.direction === -1 ? -1 : 1
        let destination = index + step
        while (next[destination]?.archived) destination += step
        if (target.archived || !next[destination]) throw new Rejected('The timetable cannot move further.')
        ;[next[index], next[destination]] = [next[destination], next[index]]
      } else throw new Rejected('Unknown timetable action.')
    }
    if (!validRoster(next)) throw new Rejected('Enter a valid name and keep at least one active timetable.')
    return [['roster', next], ...entries]
  }

  cleanChanges(op, pool) {
    if (!Array.isArray(op.changes) || op.changes.length > 1000) throw new Rejected('The edit contains too many changes.')
    const seen = new Set()
    for (const change of op.changes) {
      if (!Array.isArray(change) || change.length !== 3) throw new Rejected('Invalid edit.')
      const [key, value, expected] = change
      if (!validChange(key, value) || !key.startsWith(pool + '/') || seen.has(key) ||
          !Number.isSafeInteger(expected) || expected < 0) throw new Rejected('Invalid timetable data.')
      seen.add(key)
      if (this.entity(key).rev !== expected) throw new Rejected('Someone else changed the same item. Review their changes before trying again.', 409)
    }
    return op.changes
  }

  restore(op, revision) {
    if (op.expected !== revision) throw new Rejected('The workspace changed. Reopen history and try again.', 409)
    if (!Number.isSafeInteger(op.target) || op.target < 1 || op.target >= revision ||
        op.target < (this.row('SELECT MIN(rev) AS rev FROM history').rev ?? revision) - 1) throw new Rejected('This version is no longer available.')
    const values = new Map()
    const prefix = op.pool + '/'
    const rows = this.sql.exec('SELECT changes FROM history WHERE rev > ? AND pool = ? ORDER BY rev DESC', op.target, op.pool)
    for (const row of rows) {
      for (const [key, previous] of JSON.parse(row.changes)) {
        if (!key.startsWith(prefix)) continue
        if (previous === null && (key.includes('/setting/') || key.includes('/day/'))) {
          throw new Rejected('This timetable did not exist in the selected version.')
        }
        values.set(key, previous)
      }
    }
    return [...values.entries()]
  }

  validatePool(pool, changes) {
    const prefix = pool + '/'
    const edits = changes.filter(([key]) => key.startsWith(prefix))
    if (!edits.length) return
    const values = new Map(this.entries(pool).map(([key, value]) => [key, value]))
    for (const [key, value] of edits) {
      if (!validChange(key, value)) throw new Rejected('Invalid timetable data.')
      values.set(key, value)
    }
    let bookings = 0
    let types = 0
    const modified = new Set(edits.map(([key]) => key))
    for (const [key, value] of values) {
      if (!value) continue
      if (key.startsWith(prefix + 'type/')) types++
      if (!key.startsWith(prefix + 'booking/')) continue
      bookings++
      const dayKey = prefix + 'day/' + value.day
      if (modified.has(key) || modified.has(dayKey)) {
        if (bookingDuringClosure(value, values.get(dayKey))) throw new Rejected('A booking overlaps the midday closure.')
      }
    }
    if (bookings > 512 || types > 64) throw new Rejected('This timetable has reached its booking or booking type limit.')
  }

  commit(centre, op) {
    if (!validOp(op) || typeof op.pool !== 'string' || !entityId.test(op.pool)) throw new Rejected('This edit is invalid or expired.')
    const receipt = this.row('SELECT rev FROM receipt WHERE id = ?', op.id)
    if (receipt) return { id: op.id, revision: receipt.rev, duplicate: true }
    const transaction = this.ctx.storage.transactionSync(() => {
      const work = this.work()
      const roster = this.entity('roster')
      const programme = this.management.meta(op.pool)
      const parent = programme && roster.value.find(item => item.id === programme.pool)
      const existing = programme ? parent : roster.value.find(item => item.id === op.pool)
      let changes
      let description
      if (op.command === 'edit' || op.command === 'restore') {
        if (!existing || existing.archived) throw new Rejected('This timetable is archived or unavailable.', 409)
        changes = op.command === 'restore' ? this.restore(op, work.revision) : this.cleanChanges(op, op.pool)
        description = op.command === 'restore' ? 'Restored an earlier timetable version' : this.describe(changes)
      } else {
        if (programme) throw new Rejected('Use Manage timetables to edit this programme.')
        if (op.expected !== roster.rev) throw new Rejected('The list of timetables changed. Review it and try again.', 409)
        changes = this.poolChanges(centre, op, roster.value)
        description = {
          create: 'Created timetable', duplicate: 'Duplicated timetable', rename: 'Renamed timetable',
          archive: 'Archived timetable', unarchive: 'Restored archived timetable', move: 'Reordered timetable',
          import: 'Imported timetable',
        }[op.command]
      }
      this.validatePool(op.pool, changes)
      const saved = Date.now()
      const revision = work.revision + 1
      if ((op.command === 'edit' && changes.length) || op.command === 'restore') {
        this.management.recover(op.pool, saved, op.command === 'restore')
      }
      const before = changes.map(([key, value]) => [key, this.entity(key).value, value])
      for (const [key, value] of changes) this.write(key, value, revision)
      this.sql.exec('UPDATE work SET revision = ?, saved = ? WHERE id = 1', revision, saved)
      this.sql.exec('INSERT INTO receipt VALUES (?, ?, ?)', op.id, revision, saved)
      this.sql.exec('DELETE FROM receipt WHERE ts < ?', saved - 172_800_000)
      this.sql.exec('INSERT INTO history VALUES (?, ?, ?, ?, ?)', revision, saved, op.pool, description, JSON.stringify(before))
      this.sql.exec('DELETE FROM history WHERE rev <= ?', revision - HISTORY_LIMIT)
      return { type: 'change', id: op.id, revision, saved, entries: changes.map(([key, value]) => [key, value, revision]) }
    })
    const message = JSON.stringify(transaction)
    for (const socket of this.liveSockets()) this.send(socket, message)
    return transaction
  }

  describe(changes) {
    const bookings = changes.filter(([key]) => key.includes('/booking/'))
    if (bookings.length === changes.length && bookings.length === 1) {
      const [key, value] = bookings[0]
      if (value === null) return 'Deleted a booking'
      return this.entity(key).value ? 'Edited a booking' : 'Added a booking'
    }
    if (bookings.length) return 'Updated timetable and bookings'
    return 'Updated timetable settings or booking types'
  }
}
