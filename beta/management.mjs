import { defaultPool, entityId } from './model.mjs'
import { customerSnapshot, customerView } from './publication.mjs'
import { activeOn, addDays, datedDay, datedWeek, describeVersion, londonDate, londonWeek,
  programmeConflict, programmeOn, sessionKey, validDate, validException } from './calendar.mjs'

export class Rejected extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

const RECOVERY_INTERVAL = 30 * 60_000
const LIMITS = { recovery: 12, published: 24 }
const title = item => item.trim().slice(0, 100)
const parse = value => value && JSON.parse(value)
const keyFor = id => '~programme/' + id

export class Management {
  constructor(workspace) {
    this.ws = workspace
    this.sql = workspace.sql
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS timetable_version (
        id INTEGER PRIMARY KEY AUTOINCREMENT, pool TEXT NOT NULL, subject TEXT NOT NULL,
        kind TEXT NOT NULL, saved INTEGER NOT NULL, summary TEXT NOT NULL, draft TEXT, snapshot TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS timetable_version_lookup ON timetable_version (pool, kind, subject, id DESC);
      CREATE TABLE IF NOT EXISTS timetable_approval (
        id TEXT PRIMARY KEY, pool TEXT NOT NULL, start TEXT NOT NULL, end TEXT,
        name TEXT NOT NULL, snapshot TEXT NOT NULL, saved INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS timetable_approval_pool ON timetable_approval (pool, start);
      CREATE TABLE IF NOT EXISTS timetable_exception (
        id TEXT PRIMARY KEY, pool TEXT NOT NULL, saved INTEGER NOT NULL,
        draft TEXT NOT NULL, published TEXT, start TEXT, end TEXT
      );
      CREATE INDEX IF NOT EXISTS timetable_exception_pool ON timetable_exception (pool, start);
    `)
  }

  one(query, ...args) { return this.ws.row(query, ...args) }
  all(query, ...args) { return this.sql.exec(query, ...args).toArray() }
  meta(id) { return this.ws.entity(keyFor(id)).value }
  pool(id, { archived = false } = {}) {
    const pool = typeof id === 'string' && entityId.test(id) && this.ws.entity('roster').value?.find(item => item.id === id)
    if (!pool || (!archived && pool.archived)) throw new Rejected('This pool timetable is unavailable.', 404)
    return pool
  }

  records() {
    return this.all("SELECT key, value, rev FROM entity WHERE key >= '~programme/' AND key < '~programme0'")
      .map(row => [row.key, parse(row.value), row.rev])
  }

  draft(id) {
    const programme = this.meta(id)
    const item = programme || this.pool(id)
    if (programme) this.pool(programme.pool)
    return { item, pool: programme?.pool || id, entries: this.ws.entries(id) }
  }

  saveVersion(pool, subject, kind, entries, snapshot, now, summary) {
    const before = this.one('SELECT snapshot FROM timetable_version WHERE pool = ? AND subject = ? AND kind = ? ORDER BY id DESC LIMIT 1',
      pool, subject, kind)
    const serial = JSON.stringify(snapshot)
    const draft = JSON.stringify(entries.filter(([, value]) => value !== null).map(([key, value]) => [key, value]))
    this.sql.exec('INSERT INTO timetable_version (pool, subject, kind, saved, summary, draft, snapshot) VALUES (?, ?, ?, ?, ?, ?, ?)',
      pool, subject, kind, now, summary || describeVersion(parse(before?.snapshot), snapshot), draft, serial)
    if (kind === 'recovery') {
      this.sql.exec(`DELETE FROM timetable_version WHERE pool = ? AND kind = 'recovery' AND subject = ?
        AND id NOT IN (SELECT id FROM timetable_version WHERE pool = ? AND kind = 'recovery' AND subject = ? ORDER BY id DESC LIMIT ?)`,
      pool, subject, pool, subject, LIMITS.recovery)
    } else {
      this.sql.exec(`DELETE FROM timetable_version WHERE pool = ? AND kind = 'published'
        AND id NOT IN (SELECT id FROM timetable_version WHERE pool = ? AND kind = 'published' ORDER BY id DESC LIMIT ?)`,
      pool, pool, LIMITS.published)
    }
  }

  recover(id, now, force = false, summary) {
    const { item, pool, entries } = this.draft(id)
    if (!entries.length) return
    const last = this.one("SELECT saved FROM timetable_version WHERE pool = ? AND subject = ? AND kind = 'recovery' ORDER BY id DESC LIMIT 1", pool, id)
    if (!force && last && now - last.saved < RECOVERY_INTERVAL) return
    this.saveVersion(pool, id, 'recovery', entries, customerSnapshot(item, entries), now, summary)
  }

  approvals(pool) {
    return this.all('SELECT id, pool, start, end, name, snapshot, saved FROM timetable_approval WHERE pool = ? ORDER BY start', pool)
  }

  calendar(pool) {
    const baselineRow = this.one('SELECT pool, saved, snapshot FROM publication WHERE pool = ? ORDER BY id DESC LIMIT 1', pool)
    const baseline = baselineRow && customerView(pool, parse(baselineRow.snapshot))
    const baselineDate = baselineRow && londonDate(baselineRow.saved)
    const approved = this.approvals(pool).filter(item => item.end || !baselineDate || item.start >= baselineDate)
      .map(({ id, start, end, name, snapshot }) => ({ ...customerView(pool, parse(snapshot)), programme: name, approvalId: id, start, end }))
    const exceptions = this.all('SELECT published FROM timetable_exception WHERE pool = ? AND published IS NOT NULL ORDER BY start', pool)
      .map(row => parse(row.published))
    return { baseline, approved, exceptions }
  }

  currentWeek(calendar, today) {
    const approved = calendar.approved.filter(item => item.start <= today)
    const exceptions = calendar.exceptions.filter(item => item.to >= today)
    if (!calendar.baseline && !approved.some(item => activeOn(item, today))) return null
    return datedWeek({ ...calendar, approved, exceptions }, londonWeek(today), today)
  }

  publicViews(centre, requestedPool, today = londonDate()) {
    const ids = requestedPool ? [requestedPool] : this.all(`SELECT pool FROM publication
      UNION SELECT pool FROM timetable_approval WHERE start <= ? AND (end IS NULL OR end >= ?)`, today, today).map(row => row.pool)
    const pools = ids.map(pool => {
      const current = this.currentWeek(this.calendar(pool), today)
      if (!current) return null
      const { approvalId, start, end, ...view } = current
      return view
    }).filter(Boolean)
    if (!pools.length) return Response.json({ error: 'No published timetable is available.' }, { status: 404 })
    return Response.json({ centreName: centre, pools: pools.sort((a, b) => a.name.localeCompare(b.name)) })
  }

  versions(pool) {
    const stored = this.all('SELECT id, subject, kind, saved, summary FROM timetable_version WHERE pool = ? ORDER BY id DESC', pool)
    const legacy = this.all('SELECT id, saved, snapshot FROM publication WHERE pool = ? ORDER BY id DESC', pool)
      .filter(row => !stored.some(version => version.subject === pool && version.kind === 'published' && version.saved === row.saved))
      .map(row => ({ id: row.id, subject: pool, kind: 'legacy', saved: row.saved,
        summary: 'Published timetable · ' + Object.keys(parse(row.snapshot).sessions).length + ' sessions' }))
    return stored.concat(legacy).sort((a, b) => b.saved - a.saved || b.id - a.id)
  }

  version(pool, kind, id) {
    const row = kind === 'legacy'
      ? this.one('SELECT id, snapshot FROM publication WHERE pool = ? AND id = ?', pool, id)
      : this.one('SELECT id, draft, snapshot FROM timetable_version WHERE pool = ? AND kind = ? AND id = ?', pool, kind, id)
    if (!row) throw new Rejected('This version is no longer available.', 404)
    return row
  }

  list(pool) {
    const programmes = this.records().map(([, item]) => item).filter(item => item?.pool === pool)
    const today = londonDate()
    const calendar = this.calendar(pool)
    const active = this.currentWeek(calendar, today)
    const current = programmeOn(calendar.baseline, calendar.approved, today)
    const fallback = programmeOn(calendar.baseline, calendar.approved.filter(row => !row.end), today)
    const approved = this.approvals(pool).map(({ snapshot, ...row }) => ({ ...row,
      status: row.start > today ? 'Scheduled' : current?.approvalId === row.id ? 'Live' :
        fallback?.approvalId === row.id ? 'Standard programme' : 'Expired',
    }))
    const exceptions = this.all('SELECT id, saved, draft, published FROM timetable_exception WHERE pool = ? ORDER BY saved DESC', pool)
      .map(row => ({ id: row.id, saved: row.saved, draft: parse(row.draft), published: parse(row.published) }))
    return { programmes, today, active, approved, exceptions, versions: this.versions(pool), baseline: !!calendar.baseline }
  }

  range(pool, start, end) {
    if (!validDate(start) || !validDate(end) || end < start || end > addDays(start, 30)) {
      throw new Rejected('Choose a date range of up to 31 days.')
    }
    return { start, end, calendar: this.calendar(pool) }
  }

  exceptionPreview(pool, rule) {
    this.checkDates(rule, false)
    if (!validException(rule)) throw new Rejected('Complete the temporary change details.')
    const { start, end, calendar } = this.range(pool, rule.from, rule.to)
    const days = []
    for (let date = start; date <= end; date = addDays(date, 1)) {
      const before = datedDay(calendar.baseline, calendar.approved, [], date)
      if (before.hours.closed) throw new Rejected('There is no published programme for ' + date + '.')
      if (['cancel', 'replacement'].includes(rule.kind)) {
        const matches = before.sessions.filter(session => sessionKey(session) === rule.target)
        if (matches.length !== 1) throw new Rejected(matches.length
          ? 'More than one session matches on ' + date + '. Check the published bookings first.'
          : 'The selected session does not run on ' + date + '. Choose a shorter date range.')
      }
      days.push(datedDay(calendar.baseline, calendar.approved, [], date, rule))
    }
    if (['event', 'replacement'].includes(rule.kind) && days.some(day => !day.sessions.some(session =>
      session.start === rule.start && session.end === rule.end && session.activity === rule.activity && !session.area))) {
      throw new Rejected('The session must fit within pool opening hours on each selected date.')
    }
    return days
  }

  validatePublishedExceptions(pool) {
    const today = londonDate()
    for (const { published } of this.all(`SELECT published FROM timetable_exception
      WHERE pool = ? AND end >= ? AND published IS NOT NULL`, pool, today)) {
      const rule = parse(published)
      if (!['cancel', 'replacement', 'event'].includes(rule.kind)) continue
      try {
        this.exceptionPreview(pool, { ...rule, from: rule.from < today ? today : rule.from })
      } catch (error) {
        if (!(error instanceof Rejected)) throw error
        throw new Rejected('Review the published temporary change “' + rule.name + '” first. ' + error.message, 409)
      }
    }
  }

  checkDates(rule, upcoming) {
    if (!validDate(rule?.from) || !validDate(rule.to) || rule.from > rule.to ||
        (upcoming && rule.from < londonDate())) throw new Rejected('Choose a valid start and end date.')
  }

  read(pool, url) {
    this.pool(pool)
    const view = url.searchParams.get('view')
    const day = url.searchParams.get('date')
    if (view === 'version') {
      const row = this.version(pool, url.searchParams.get('kind'), Number(url.searchParams.get('id')))
      return { pool: customerView(pool, parse(row.snapshot)) }
    }
    if (view === 'programme') {
      const id = url.searchParams.get('id')
      const draft = this.draft(id)
      if (draft.pool !== pool || !this.meta(id)) throw new Rejected('This programme is unavailable.', 404)
      return { pool: { ...customerView(pool, customerSnapshot(draft.item, draft.entries)), name: this.pool(pool).name },
        revision: this.revision(draft.entries) }
    }
    if (view === 'day') {
      if (!validDate(day)) throw new Rejected('Choose a valid date.')
      const cal = this.calendar(pool)
      return datedDay(cal.baseline, cal.approved, [], day)
    }
    if (view === 'print') {
      const { start, end, calendar } = this.range(pool, day, url.searchParams.get('end'))
      const pages = []
      for (let date = start; date <= end; date = addDays(date, 7)) {
        const first = Array.from({ length: 7 }, (_, index) => addDays(date, index)).find(value =>
          value <= end && (calendar.baseline || calendar.approved.some(item => activeOn(item, value))))
        if (!first) continue
        const page = datedWeek(calendar, date, first)
        pages.push({ ...page, rangeStart: date, rangeEnd: end < addDays(date, 6) ? end : addDays(date, 6) })
      }
      if (!pages.length) throw new Rejected('There is no published timetable in that date range.', 404)
      return { pages }
    }
    return this.list(pool)
  }

  revision(entries) { return Math.max(0, ...entries.map(([, , rev]) => rev)) }

  create(centre, pool, body, now, version) {
    const item = this.pool(pool)
    if (typeof body.name !== 'string' || !title(body.name) || body.name.length > 100) throw new Rejected('Enter a programme name.')
    if (typeof body.id !== 'string' || !entityId.test(body.id) || this.ws.entity(keyFor(body.id)).rev || this.ws.entries(body.id).length) {
      throw new Rejected('This programme already exists.', 409)
    }
    const records = this.records().filter(([, programme]) => programme)
    if (records.length >= 36 || records.filter(([, programme]) => programme.pool === pool).length >= 12) {
      throw new Rejected('This pool or centre has reached its programme limit. Remove an unused draft first.')
    }
    const id = body.id
    const name = title(body.name)
    let source = []
    if (version?.draft) source = parse(version.draft)
    else if (version) source = this.legacyDraft(centre, id, name, parse(version.snapshot))
    else if (body.from) {
      const draft = this.draft(body.from)
      if (draft.pool !== pool) throw new Rejected('Choose a timetable from this pool.')
      source = draft.entries.filter(([, value]) => value !== null)
    }
    const values = new Map(source.length && (!version || version.draft) ? [] : defaultPool(centre, id, name))
    for (const [key, value] of source) values.set(id + key.slice(key.indexOf('/')), value)
    if (!version) values.set(id + '/setting/title', name)
    const entries = [...values]
    this.ws.validatePool(id, entries)
    return [[keyFor(id), { id, pool: item.id, name, created: now }], ...entries]
  }

  legacyDraft(centre, id, name, snapshot) {
    const view = customerView(id, snapshot)
    const rows = []
    const setting = (key, value) => rows.push([`${id}/setting/${key}`, value])
    for (const key of ['title', 'subtitle', 'venueAddress', 'admissionsPolicy', 'laneCount', 'interval']) {
      if (view[key] !== undefined) setting(key, view[key])
    }
    setting('footerPolicyMarkdown', view.admissionsPolicy || '')
    if (view.venueAddress) setting('footerContactMarkdown', [defaultPool(centre, id, name)
      .find(([key]) => key.endsWith('/venueName'))[1], view.venueAddress].join('\n'))
    view.hours.forEach((hours, day) => rows.push([`${id}/day/${day}`, hours]))
    for (const session of view.sessions) {
      const bookingId = crypto.randomUUID()
      const lanes = session.area.startsWith('Lanes ') ? session.area.slice(6).split(', ').map(Number) : []
      const coverageMode = { 'First half of pool': 'half-first', 'Second half of pool': 'half-second' }[session.area] ||
        (lanes.length ? 'lanes' : 'all')
      rows.push([`${id}/booking/${bookingId}`, {
        id: bookingId, day: session.day, start: session.start, end: session.end, activity: session.activity,
        lanes, coverageMode, colourHex: session.colour, sessionTypeId: '', sessionTypeName: 'Custom',
      }])
    }
    return rows
  }

  schedule(pool, body, now) {
    const draft = this.draft(body.id)
    if (draft.pool !== pool || !this.meta(body.id)) throw new Rejected('This programme is unavailable.', 404)
    const previous = this.one('SELECT start, saved FROM timetable_approval WHERE id = ? AND pool = ?', body.id, pool)
    if ((previous?.saved || 0) !== body.expected) throw new Rejected('This schedule changed. Reopen it and try again.', 409)
    const today = londonDate(now)
    if (previous?.start <= today) throw new Rejected('This programme has already started. Duplicate it to schedule another publication.', 409)
    if (body.command === 'cancel-schedule') {
      this.sql.exec('DELETE FROM timetable_approval WHERE id = ? AND pool = ?', body.id, pool)
      this.validatePublishedExceptions(pool)
      return
    }
    const { start, end, revision } = body
    if (!validDate(start) || start < today || (end && (!validDate(end) || end < start))) {
      throw new Rejected('Choose a start date today or later and an end date on or after it.')
    }
    if (revision !== this.revision(draft.entries)) throw new Rejected('The draft changed. Preview the latest version before approving.', 409)
    const cutoff = addDays(today, -366)
    this.sql.exec('DELETE FROM timetable_approval WHERE pool = ? AND end < ?', pool, cutoff)
    this.sql.exec(`DELETE FROM timetable_approval WHERE pool = ? AND end IS NULL AND start < ?
      AND start < (SELECT COALESCE(MAX(start), '') FROM timetable_approval WHERE pool = ? AND end IS NULL AND start <= ?)`,
    pool, cutoff, pool, cutoff)
    if (!previous && this.one('SELECT COUNT(*) AS count FROM timetable_approval WHERE pool = ?', pool).count >= 96) {
      throw new Rejected('This pool has reached the limit of 96 scheduled and recent programmes.')
    }
    const conflict = programmeConflict({ start, end }, this.approvals(pool).filter(row => row.id !== body.id))
    if (conflict) throw new Rejected('These dates conflict with ' + conflict.name + '. Choose dates that do not overlap.', 409)
    const snapshot = customerSnapshot({ ...draft.item, name: this.pool(pool).name }, draft.entries)
    this.sql.exec(`INSERT INTO timetable_approval VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET start=excluded.start, end=excluded.end, snapshot=excluded.snapshot, saved=excluded.saved`,
    body.id, pool, start, end || null, draft.item.name, JSON.stringify(snapshot), now)
    this.validatePublishedExceptions(pool)
    this.saveVersion(pool, body.id, 'published', draft.entries, snapshot, now,
      'Approved ' + draft.item.name + ' from ' + start + (end ? ' to ' + end : ''))
  }

  exception(pool, body, now) {
    const id = body.id
    if (typeof id !== 'string' || !entityId.test(id)) throw new Rejected('Invalid temporary change.')
    const previous = this.one('SELECT * FROM timetable_exception WHERE id = ? AND pool = ?', id, pool)
    if ((previous?.saved || 0) !== body.expected) throw new Rejected('This temporary change was updated. Reopen it and try again.', 409)
    if (body.command === 'delete-exception') {
      if (!previous) throw new Rejected('This temporary change is unavailable.', 404)
      this.sql.exec('DELETE FROM timetable_exception WHERE id = ? AND pool = ?', id, pool)
      return
    }
    const rule = body.rule
    this.checkDates(rule, body.command === 'publish-exception')
    if (typeof rule.name !== 'string' || !rule.name.trim() || rule.name.length > 120 || !validException(rule) ||
        rule.to > addDays(rule.from, 30)) throw new Rejected('Enter a notice and a date range of up to 31 days.')
    if (!previous && this.one('SELECT COUNT(*) AS count FROM timetable_exception WHERE pool = ?', pool).count >= 48) {
      throw new Rejected('Remove an old temporary change before adding another.')
    }
    const normalized = Object.fromEntries(['kind', 'name', 'from', 'to', 'start', 'end', 'target', 'activity']
      .filter(key => typeof rule[key] === 'string').map(key => [key, rule[key]]))
    let published = previous?.published || null
    let first = previous?.start || null
    let last = previous?.end || null
    if (body.command === 'publish-exception') {
      const conflict = this.one(`SELECT draft, published FROM timetable_exception WHERE pool = ? AND id != ?
        AND published IS NOT NULL AND start <= ? AND end >= ? LIMIT 1`, pool, id, rule.to, rule.from)
      if (conflict) throw new Rejected('These dates already have a published temporary change: ' + parse(conflict.published).name + '.', 409)
      this.exceptionPreview(pool, normalized)
      published = JSON.stringify(normalized)
      first = rule.from
      last = rule.to
    }
    this.sql.exec(`INSERT INTO timetable_exception VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET saved=excluded.saved, draft=excluded.draft,
        published=excluded.published, start=excluded.start, end=excluded.end`, id, pool, now, JSON.stringify(normalized), published, first, last)
  }

  mutate(centre, body) {
    const pool = body?.pool
    this.pool(pool)
    const now = Date.now()
    const { command } = body
    let entries = []
    if (command === 'create' || command === 'restore-version') {
      const version = command === 'restore-version' ? this.version(pool, body.kind, body.version) : undefined
      entries = this.create(centre, pool, body, now, version)
    } else if (command === 'approve' || command === 'cancel-schedule') {
      this.schedule(pool, body, now)
    } else if (command === 'preview-exception') {
      return { days: this.exceptionPreview(pool, body.rule) }
    } else if (['save-exception', 'publish-exception', 'delete-exception'].includes(command)) {
      this.exception(pool, body, now)
    } else if (command === 'discard') {
      const approved = this.list(pool).approved.find(item => item.id === body.id)
      if (this.meta(body.id)?.pool !== pool || (approved && approved.status !== 'Expired')) {
        throw new Rejected('This programme is scheduled or unavailable.', 409)
      }
      this.sql.exec("DELETE FROM timetable_version WHERE pool = ? AND subject = ? AND kind = 'recovery'", pool, body.id)
      this.sql.exec('DELETE FROM entity WHERE key >= ? AND key < ?', body.id + '/', body.id + '0')
      entries = [[keyFor(body.id), null]]
    } else throw new Rejected('Unknown timetable action.')
    const revision = this.ws.work().revision + 1
    for (const [key, value] of entries) this.ws.write(key, value, revision)
    this.sql.exec('UPDATE work SET revision = ?, saved = ? WHERE id = 1', revision, now)
    if (command === 'restore-version') this.recover(body.id, now, true, 'Restored as a new draft')
    return { type: 'change', revision, saved: now, entries: entries.map(([key, value]) => [key, value, revision]),
      ...(command === 'discard' ? { removedProgramme: body.id } : {}) }
  }
}
