'use strict';

const publicRoot = document.getElementById('customer-timetable');
const dataPath = location.pathname.replace(/^\/beta\/(public|embed)\//, '/beta/public-data/');
const centreView = dataPath.split('/').length === 4;
let timetable;
let lastResponse;
let refreshing = false;

async function refreshTimetable() {
  if (refreshing) return;
  refreshing = true;
  try {
    const response = await fetch(dataPath, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!response.ok && response.status !== 404) throw new Error('Timetable unavailable');
    const payload = response.ok ? await response.text() : '';
    const data = payload ? JSON.parse(payload) : null;
    if (!timetable) timetable = TimetablePublic.mount(publicRoot, data, centreView);
    else timetable.update(data, payload !== lastResponse);
    lastResponse = payload;
  } catch {
    if (!timetable) publicRoot.querySelector('p').textContent = 'Timetable temporarily unavailable. Retrying…';
  } finally {
    refreshing = false;
  }
}

refreshTimetable();
setInterval(refreshTimetable, 20_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshTimetable();
});
