import { publicationChanges } from './publication.mjs'

const london = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
})
const ISO_DAY = /^20\d\d-\d\d-\d\d$/
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export function londonDate(instant = Date.now()) {
  const parts = Object.fromEntries(london.formatToParts(instant).map(({ type, value }) => [type, value]))
  return [parts.year, parts.month, parts.day].join('-')
}

function utcDay(date) {
  return new Date(date + 'T00:00:00Z')
}

export function validDate(value) {
  if (typeof value !== 'string' || !ISO_DAY.test(value)) return false
  const date = utcDay(value)
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value
}

export function addDays(date, count) {
  const day = utcDay(date)
  day.setUTCDate(day.getUTCDate() + count)
  return day.toISOString().slice(0, 10)
}

export function weekday(date) {
  return (utcDay(date).getUTCDay() + 6) % 7
}

export function londonWeek(date) {
  return addDays(date, -weekday(date))
}

export function activeOn(item, date) {
  return item.start <= date && (!item.end || item.end >= date)
}

export function overlaps(a, b) {
  return (!a.end || a.end >= b.start) && (!b.end || b.end >= a.start)
}

export function programmeOn(baseline, approved, date) {
  const candidates = approved.filter(item => activeOn(item, date))
  return candidates.find(item => item.end) ||
    candidates.sort((a, b) => b.start.localeCompare(a.start))[0] || baseline
}

export function programmeConflict(candidate, approved) {
  return approved.find(item => item.start === candidate.start ||
    (item.end && candidate.end && overlaps(item, candidate)))
}

export function sessionKey(session) {
  return JSON.stringify([session.start, session.end, session.activity, session.area || ''])
}

export function validException(rule) {
  if (!rule || typeof rule !== 'object') return false
  if (rule.kind === 'closure') return true
  const times = TIME.test(rule.start) && TIME.test(rule.end) && rule.start < rule.end
  const target = typeof rule.target === 'string' && rule.target.length <= 500 && rule.target !== ''
  const name = typeof rule.activity === 'string' && rule.activity.trim().length > 0 && rule.activity.length <= 120
  if (rule.kind === 'cancel') return target
  if (rule.kind === 'replacement') return target && times && name
  if (rule.kind === 'event') return times && name
  return ['partial', 'hours'].includes(rule.kind) && times
}

const intersects = (session, start, end) => session.start < end && session.end > start
const inside = (session, hours) => session.start >= hours.open && session.end <= hours.close &&
  (!hours.gapStart || !intersects(session, hours.gapStart, hours.gapEnd))

export function applyException(day, rule) {
  if (!rule) return day
  const { kind, start, end, target, activity } = rule
  const next = { ...day, hours: { ...day.hours }, note: rule.name }
  if (kind === 'closure') {
    next.hours.closed = true
    next.sessions = []
  } else if (kind === 'hours') {
    next.hours = { open: start, close: end, gapStart: '', gapEnd: '' }
    next.sessions = day.sessions.filter(session => inside(session, next.hours))
  } else if (kind === 'partial') {
    next.hours.closures = [[start, end]]
    next.sessions = day.sessions.filter(session => !intersects(session, start, end))
    if (start <= next.hours.open && end >= next.hours.close) next.hours.closed = true
  } else {
    const matched = day.sessions.some(session => sessionKey(session) === target)
    next.sessions = day.sessions.filter(session => sessionKey(session) !== target)
    const event = { day: weekday(day.date), start, end, activity, area: '', colour: '#78AFC1', bounds: [0, 100] }
    if ((kind === 'event' || (kind === 'replacement' && matched)) && !next.hours.closed && inside(event, next.hours)) {
      next.sessions = next.sessions.filter(session => !intersects(session, start, end)).concat(event)
        .sort((a, b) => a.start.localeCompare(b.start))
    }
  }
  return next
}

export function datedDay(baseline, approved, exceptions, date, draftRule) {
  const index = weekday(date)
  const active = programmeOn(baseline, approved, date)
  const hours = active ? active.hours[index] : { open: '09:00', close: '18:00', gapStart: '', gapEnd: '', closed: true }
  const sessions = active?.sessions.filter(session => session.day === index) || []
  const day = { date, index, hours, sessions }
  const exception = draftRule || exceptions.find(rule => rule.from <= date && rule.to >= date)
  return active ? applyException(day, exception) : day
}

export function datedWeek({ baseline, approved, exceptions }, start, today) {
  const active = programmeOn(baseline, approved, today)
  const dates = Array.from({ length: 7 }, (_, index) => addDays(start, index))
  const days = dates.map(date => datedDay(baseline, approved, exceptions, date))
  const pool = active || programmeOn(baseline, approved, dates.at(-1))
  if (!pool) return null
  return { ...pool, dates, notices: days.map(day => day.note || ''), hours: days.map(day => day.hours),
    sessions: days.flatMap((day, index) => day.sessions.map(session => ({ ...session, day: index }))), today, programme: active?.programme || '' }
}

export function describeVersion(before, after) {
  if (!before) return 'First version · ' + Object.keys(after.sessions).length + ' sessions'
  const changes = publicationChanges(before, after)
  const summary = ['added', 'removed', 'moved', 'updated'].filter(key => changes[key]).map(key => changes[key] + ' ' + key)
  if (changes.details) summary.push('Timetable details updated')
  return summary.join(', ') || 'No change to public sessions or hours'
}
