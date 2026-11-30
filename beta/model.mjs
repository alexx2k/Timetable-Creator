import { presets } from './presets.mjs'

export const entityId = /^[a-zA-Z0-9_-]{1,80}$/
const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const colour = /^#[\da-fA-F]{6}$/
const text = (value, size) => typeof value === 'string' && value.length <= size
const named = (value, size) => text(value, size) && value.trim().length > 0
const integer = (value, low, high) => Number.isInteger(value) && value >= low && value <= high
const object = value => value && typeof value === 'object' && !Array.isArray(value)
const matches = (rule, value) => typeof value === 'string' && rule.test(value)

export const settings = {
  title: v => named(v, 120),
  subtitle: v => text(v, 160),
  venueName: v => text(v, 160),
  venueAddress: v => text(v, 380),
  admissionsPolicy: v => text(v, 2200),
  footerContactMarkdown: v => text(v, 900),
  footerPolicyMarkdown: v => text(v, 2200),
  laneCount: v => integer(v, 1, 12),
  interval: v => v === 15 || v === 30,
}

export const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const centres = presets.centres
export const demoCentre = {
  venueName: 'Demonstration Leisure Centre',
  subtitle: 'Sample timetable · synthetic sessions',
  venueAddress: '',
  hours: days.map(() => ['09:00', '18:00']),
}
export function centreDetails(id) {
  return id === 'demo' ? demoCentre : Object.hasOwn(centres, id) ? centres[id] : null
}

export function defaultPool(centreId, id, name) {
  const centre = centreDetails(centreId)
  const values = {
    title: name === 'Main Pool' ? 'Main Pool Timetable' : name,
    subtitle: centre.subtitle,
    venueName: centre.venueName,
    venueAddress: centre.venueAddress,
    admissionsPolicy: centreId === 'demo' ? '' : presets.policy,
    footerContactMarkdown: [`**${centre.venueName}**`, centre.address, centre.phone].filter(Boolean).join('\n'),
    footerPolicyMarkdown: centreId === 'demo' ? '' : '**Admission policy**\n' + presets.policy,
    laneCount: 4,
    interval: 15,
  }
  return [
    ...Object.entries(values).map(([key, value]) => [`${id}/setting/${key}`, value]),
    ...centre.hours.map(([open, close, gapStart = '', gapEnd = ''], index) => [
      `${id}/day/${index}`, { open, close, gapStart, gapEnd },
    ]),
    ...presets.types.map(type => [`${id}/type/${type.id}`, type]),
  ]
}

function fields(value, names) {
  return object(value) && Object.keys(value).length === names.length && names.every(key => Object.hasOwn(value, key))
}

function validDay(value) {
  if (!fields(value, ['open', 'close', 'gapStart', 'gapEnd'])) return false
  const { open, close, gapStart, gapEnd } = value
  return matches(time, open) && matches(time, close) && open < close &&
    ((gapStart === '' && gapEnd === '') ||
      (matches(time, gapStart) && matches(time, gapEnd) && open < gapStart && gapStart < gapEnd && gapEnd < close))
}

function validBooking(value, id) {
  if (!fields(value, ['id', 'day', 'start', 'end', 'activity', 'coverageMode', 'lanes', 'sessionTypeId', 'sessionTypeName', 'colourHex'])) return false
  return value.id === id && integer(value.day, 0, 6) &&
    matches(time, value.start) && matches(time, value.end) && value.start < value.end &&
    named(value.activity, 220) && ['all', 'half-first', 'half-second', 'lanes'].includes(value.coverageMode) &&
    Array.isArray(value.lanes) && value.lanes.length <= 12 && value.lanes.every(lane => integer(lane, 1, 12)) &&
    (value.sessionTypeId === '' || matches(entityId, value.sessionTypeId)) &&
    text(value.sessionTypeName, 120) && matches(colour, value.colourHex)
}

function validType(value, id) {
  return fields(value, ['id', 'name', 'defaultTitle', 'colour']) && value.id === id &&
    named(value.name, 120) && named(value.defaultTitle, 220) && matches(colour, value.colour)
}

export function validRoster(value) {
  return Array.isArray(value) && value.length >= 1 && value.length <= 12 &&
    value.every(item => fields(item, ['id', 'name', 'archived']) && matches(entityId, item.id) &&
      named(item.name, 100) && typeof item.archived === 'boolean') &&
    new Set(value.map(item => item.id)).size === value.length &&
    value.some(item => !item.archived)
}

export function validChange(key, value) {
  if (typeof key !== 'string' || key.length > 175) return false
  const [pool, kind, id, extra] = key.split('/')
  if (extra !== undefined || !matches(entityId, pool) || !matches(entityId, id)) return false
  if (kind === 'setting') return Object.hasOwn(settings, id) && settings[id](value)
  if (kind === 'day') return /^[0-6]$/.test(id) && validDay(value)
  if (kind === 'type') return value === null || validType(value, id)
  if (kind === 'booking') return value === null || validBooking(value, id)
  return false
}

export function validOp(op) {
  return object(op) && matches(entityId, op.id) && Number.isSafeInteger(op.createdAt) &&
    op.createdAt >= Date.now() - 86_400_000 && op.createdAt <= Date.now() + 60_000
}

export function bookingDuringClosure(booking, day) {
  return day?.gapStart && booking.start < day.gapEnd && booking.end > day.gapStart
}
