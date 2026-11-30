export const publicationLimit = 6

export function customerSnapshot(pool, entries) {
  const data = new Map(entries.map(([key, value]) => [key.slice(pool.id.length + 1), value]))
  const sessions = Object.create(null)
  for (const [key, value] of data) {
    if (!key.startsWith('booking/') || value === null) continue
    const { day, start, end, activity, colourHex, coverageMode, lanes } = value
    sessions[key.slice('booking/'.length)] = {
      day, start, end, activity, colour: colourHex,
      area: coverageMode === 'lanes' && lanes.length
        ? 'Lanes ' + [...new Set(lanes)].sort((a, b) => a - b).join(', ')
        : { 'half-first': 'First half of pool', 'half-second': 'Second half of pool' }[coverageMode] || '',
    }
  }
  return {
    name: pool.name,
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
  const { sessions, ...details } = snapshot
  return {
    id, ...details,
    sessions: Object.values(sessions).sort((a, b) =>
      a.day - b.day || a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.activity.localeCompare(b.activity)),
  }
}

export function publicationChanges(previous, next) {
  const counts = { added: 0, moved: 0, removed: 0, updated: 0, details: false }
  const { sessions: before, ...oldDetails } = previous || { sessions: {} }
  const { sessions: after, ...newDetails } = next
  for (const [id, session] of Object.entries(after)) {
    const old = Object.hasOwn(before, id) && before[id]
    if (!old) counts.added++
    else if (session.day !== old.day || session.start !== old.start || session.end !== old.end) counts.moved++
    else if (JSON.stringify(session) !== JSON.stringify(old)) counts.updated++
  }
  counts.removed = Object.keys(before).filter(id => !Object.hasOwn(after, id)).length
  counts.details = Boolean(previous) && JSON.stringify(oldDetails) !== JSON.stringify(newDetails)
  return counts
}
