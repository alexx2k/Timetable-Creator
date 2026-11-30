export const publicationLimit = 6
export const publicationFormat = 2

function poolBounds(mode, lanes, laneCount) {
  if (mode === 'half-first') return [0, 50]
  if (mode === 'half-second') return [50, 100]
  const validLanes = mode === 'lanes' ? lanes.filter(lane => lane >= 1 && lane <= laneCount) : []
  if (!validLanes.length) return [0, 100]
  return [(Math.min(...validLanes) - 1) / laneCount * 100, Math.max(...validLanes) / laneCount * 100]
}

function publishedLanes(area) {
  const match = /^Lanes (\d+(?:, \d+)*)$/.exec(area)
  return match ? match[1].split(', ').map(Number) : []
}

function withGrid(snapshot) {
  if (snapshot.laneCount) return snapshot
  const entries = Object.entries(snapshot.sessions)
  const highestLane = entries.reduce((max, [, session]) => Math.max(max, ...publishedLanes(session.area)), 4)
  const laneCount = Math.min(highestLane, 12)
  const sessions = Object.fromEntries(entries.map(([id, session]) => {
    const mode = { 'First half of pool': 'half-first', 'Second half of pool': 'half-second' }[session.area] || 'lanes'
    return [id, { ...session, bounds: poolBounds(mode, publishedLanes(session.area), laneCount) }]
  }))
  return { ...snapshot, laneCount, interval: 15, sessions }
}

export function customerSnapshot(pool, entries) {
  const data = new Map(entries.map(([key, value]) => [key.slice(pool.id.length + 1), value]))
  const laneCount = data.get('setting/laneCount')
  const sessions = Object.create(null)
  for (const [key, value] of data) {
    if (!key.startsWith('booking/') || value === null) continue
    const { day, start, end, activity, colourHex, coverageMode, lanes } = value
    sessions[key.slice('booking/'.length)] = {
      day, start, end, activity, colour: colourHex,
      bounds: poolBounds(coverageMode, lanes, laneCount),
      area: coverageMode === 'lanes' && lanes.length
        ? 'Lanes ' + [...new Set(lanes)].sort((a, b) => a - b).join(', ')
        : { 'half-first': 'First half of pool', 'half-second': 'Second half of pool' }[coverageMode] || '',
    }
  }
  return {
    name: pool.name,
    laneCount,
    interval: data.get('setting/interval'),
    title: data.get('setting/title'),
    subtitle: data.get('setting/subtitle'),
    venueAddress: data.get('setting/venueAddress'),
    admissionsPolicy: data.get('setting/admissionsPolicy'),
    hours: Array.from({ length: 7 }, (_, day) => {
      const { open, close, gapStart, gapEnd } = data.get('day/' + day)
      return { open, close, gapStart, gapEnd }
    }),
    sessions,
  }
}

export function customerView(id, snapshot) {
  const { sessions, ...details } = withGrid(snapshot)
  return {
    id, ...details,
    sessions: Object.values(sessions).sort((a, b) =>
      a.day - b.day || a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.activity.localeCompare(b.activity)),
  }
}

export function publicationChanges(previous, next) {
  const counts = { added: 0, moved: 0, removed: 0, updated: 0, details: false }
  const { sessions: before, ...oldDetails } = previous ? withGrid(previous) : { sessions: {} }
  const { sessions: after, ...newDetails } = next
  for (const [id, session] of Object.entries(after)) {
    const old = Object.hasOwn(before, id) && before[id]
    if (!old) counts.added++
    else if (session.day !== old.day || session.start !== old.start || session.end !== old.end) counts.moved++
    else if (session.activity !== old.activity || session.colour !== old.colour || session.area !== old.area ||
        session.bounds[0] !== old.bounds[0] || session.bounds[1] !== old.bounds[1]) counts.updated++
  }
  counts.removed = Object.keys(before).filter(id => !Object.hasOwn(after, id)).length
  counts.details = Boolean(previous) && Object.keys(newDetails).some(key => JSON.stringify(oldDetails[key]) !== JSON.stringify(newDetails[key]))
  return counts
}
