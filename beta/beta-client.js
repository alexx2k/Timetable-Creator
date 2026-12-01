'use strict';

const beta = {
  centre: '', pool: '', revision: 0, saved: 0, editors: 0,
  centreName: '', publications: new Map(), records: new Map(), view: new Map(), queue: [], rejected: [], undo: [], redo: [],
  socket: null, connected: false, retry: 500, sending: false, renderPending: false,
};
const betaSettings = [
  'title', 'subtitle', 'venueName', 'venueAddress', 'admissionsPolicy',
  'footerContactMarkdown', 'footerPolicyMarkdown', 'laneCount', 'interval',
];
const betaMain = document.querySelector('main');
const betaToolbar = document.querySelector('.toolbar');
const betaDialog = $('beta-dialog');
const betaPrint = document.querySelector('.beta-print');
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function betaNotice(message = '') {
  $('beta-alert').textContent = message;
}

function betaScopeKey() {
  return 'fslt-timetable-beta-pending:' + beta.centre;
}

function retainPending() {
  try {
    if (!beta.queue.length && !beta.rejected.length) sessionStorage.removeItem(betaScopeKey());
    else sessionStorage.setItem(betaScopeKey(), JSON.stringify({ queue: beta.queue, rejected: beta.rejected }));
  } catch {
    betaNotice('This browser cannot keep pending edits if the tab closes. Keep it open until changes are saved.');
  }
}

function restorePending() {
  try {
    const cached = JSON.parse(sessionStorage.getItem(betaScopeKey()) || '{}');
    beta.queue = Array.isArray(cached.queue) ? cached.queue : [];
    beta.rejected = Array.isArray(cached.rejected) ? cached.rejected : [];
  } catch {}
}

function formatSaved(timestamp) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }).format(timestamp);
}

function updateBetaStatus() {
  const pending = beta.queue.length;
  const output = $('beta-saving');
  if (!beta.connected) output.textContent = pending ? 'Offline — changes not saved' : 'Reconnecting…';
  else if (pending) output.textContent = 'Saving changes…';
  else if (beta.rejected.length) output.textContent = 'Some edits need review';
  else output.textContent = beta.saved ? 'All changes saved · ' + formatSaved(beta.saved) : 'All changes saved';
  $('beta-presence').textContent = beta.connected ? `${beta.editors} connected ${beta.editors === 1 ? 'editor' : 'editors'}` : '';
  betaMain.inert = !beta.connected;
  betaToolbar.inert = !beta.connected;
  $('beta-tabs').inert = !beta.connected;
  for (const id of ['footerMarkdownOverlay', 'deleteConfirmOverlay', 'bookingContextMenu']) $(id).inert = !beta.connected;
  $('undoBtn').disabled = !beta.connected || beta.queue.length > 0 || !beta.undo.some(item => item.pool === beta.pool);
  $('redoBtn').disabled = !beta.connected || beta.queue.length > 0 || !beta.redo.some(item => item.pool === beta.pool);
  checkPublicationPreview();
}

function programmeRecords(records = beta.records) {
  return [...records].filter(([key, row]) => key.startsWith('~programme/') && row.value).map(([, row]) => row.value);
}

function editorPools() {
  const pools = activePools();
  return [...pools, ...programmeRecords().filter(item => pools.some(pool => pool.id === item.pool))];
}

function physicalPool() {
  return programmeRecords().find(item => item.id === beta.pool)?.pool || beta.pool;
}

function activePools(records = beta.records) {
  return (records.get('roster')?.value || []).filter(pool => !pool.archived);
}

function currentValues(pool, records = beta.records) {
  const current = freshState();
  Object.assign(current, {
    centreId: beta.centre, projectId: pool.id, projectName: pool.name,
    bookings: [], sessionTypes: [], days: DEFAULT_DAYS.map(day => ({ ...day })),
  });
  const prefix = pool.id + '/';
  for (const [key, row] of records) {
    if (!key.startsWith(prefix) || row.value === null) continue;
    const [kind, id] = key.slice(prefix.length).split('/');
    const value = structuredClone(row.value);
    if (kind === 'setting') current[id] = value;
    else if (kind === 'day') Object.assign(current.days[Number(id)], value);
    else if (kind === 'type') current.sessionTypes.push(value);
    else if (kind === 'booking') current.bookings.push(value);
  }
  autoFitView(current);
  return current;
}

function cleanBooking(booking) {
  return {
    id: String(booking.id), day: Number(booking.day), start: booking.start, end: booking.end,
    activity: booking.activity, coverageMode: coverageMode(booking), lanes: [...booking.lanes],
    sessionTypeId: booking.sessionTypeId || '', sessionTypeName: booking.sessionTypeName || 'Custom',
    colourHex: validHex(booking.colourHex || bookingColour(booking)),
  };
}

function formValues(current, pool) {
  const values = new Map();
  for (const key of betaSettings) values.set(`${pool}/setting/${key}`, current[key] ?? '');
  current.days.forEach(({ open, close, gapStart = '', gapEnd = '' }, day) => {
    values.set(`${pool}/day/${day}`, { open, close, gapStart, gapEnd });
  });
  current.sessionTypes.forEach(({ id, name, defaultTitle, colour }) => {
    values.set(`${pool}/type/${id}`, { id, name, defaultTitle, colour });
  });
  current.bookings.forEach(booking => values.set(`${pool}/booking/${booking.id}`, cleanBooking(booking)));
  return values;
}

function optimisticRecords() {
  const records = new Map(beta.records);
  for (const item of beta.queue) {
    if (item.op.command !== 'edit') continue;
    for (const [key, value, expected] of item.op.changes) {
      const previous = records.get(key);
      if ((previous?.ref || previous?.rev || 0) === expected) records.set(key, { value, ref: item.op.id });
    }
  }
  return records;
}

function refreshBetaEditor(force = false) {
  if (!force && (drag || createDrag || $('footerMarkdownOverlay').classList.contains('open') ||
      Boolean(document.activeElement?.matches('.main input:not([type=checkbox]), .main textarea')))) {
    beta.renderPending = true;
    updateBetaStatus();
    return;
  }
  const pools = editorPools();
  const pool = pools.find(item => item.id === beta.pool) || pools[0];
  if (!pool) return;
  const switched = beta.pool !== pool.id || state.projectId !== pool.id;
  beta.pool = pool.id;
  const view = optimisticRecords();
  const next = currentValues(pool, view);
  if (switched) {
    selectedIds.clear();
    selectedId = null;
    editId = null;
    hideQuickTypeBar();
    hideBookingContextMenu();
    if (copiedBooking) cancelCopyBooking();
  }
  if (!next.bookings.some(booking => booking.id === selectedId)) selectedId = null;
  for (const id of selectedIds) if (!next.bookings.some(booking => booking.id === id)) selectedIds.delete(id);
  if (editId && !next.bookings.some(booking => booking.id === editId)) {
    editId = null;
    resetForm();
  }
  state = next;
  beta.view = view;
  beta.baseline = formValues(next, pool.id);
  beta.renderPending = false;
  syncInputs();
  syncGapFields();
  renderLanePicker();
  if (switched) resetForm();
  renderAll();
  updateProjectChrome();
  renderPoolTabs();
  updateBetaStatus();
}

function acceptEntries(message) {
  if (message.type === 'snapshot') {
    beta.centreName = message.centreName;
    beta.publications = new Map(message.publications.map(status => [status.pool, status]));
    beta.records = new Map(message.entries.map(([key, value, rev]) => [key, { value, rev }]));
    beta.revision = message.revision;
    beta.saved = message.saved;
    beta.connected = true;
    beta.retry = 500;
  } else if (message.type === 'change') {
    if (message.removedProgramme && message.revision >= beta.revision) {
      for (const [key, row] of beta.records) {
        if (key.startsWith(message.removedProgramme + '/') && row.rev <= message.revision) beta.records.delete(key);
      }
    }
    for (const [key, value, rev] of message.entries) {
      if ((beta.records.get(key)?.rev || 0) < rev) beta.records.set(key, { value, rev });
    }
    if (message.revision >= beta.revision) {
      beta.revision = message.revision;
      beta.saved = message.saved;
    }
  }
}

function attachWorkspaceSocket() {
  const address = new URL('api/live', location.href);
  address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(address);
  beta.socket = socket;
  let heartbeat;
  let lastHeard = Date.now();
  const healthCheck = setTimeout(() => {
    if (socket === beta.socket && !beta.connected) socket.close();
  }, 9000);
  socket.addEventListener('message', event => {
    lastHeard = Date.now();
    if (event.data === 'pong') return;
    const message = JSON.parse(event.data);
    if (message.type === 'presence') {
      beta.editors = message.editors;
      updateBetaStatus();
      return;
    }
    if (message.type === 'publication') {
      if ((beta.publications.get(message.status.pool)?.id || 0) < message.status.id) {
        beta.publications.set(message.status.pool, message.status);
      }
      renderPoolTabs();
      checkPublicationPreview();
      return;
    }
    if (message.type === 'snapshot') {
      clearTimeout(healthCheck);
      heartbeat = setInterval(() => {
        if (Date.now() - lastHeard > 65_000) socket.close();
        else if (socket.readyState === WebSocket.OPEN) socket.send('ping');
      }, 25_000);
    }
    acceptEntries(message);
    if (message.type === 'snapshot') $('beta-centre').textContent = beta.centreName;
    refreshBetaEditor();
    transmitPending();
  });
  socket.addEventListener('close', async event => {
    clearTimeout(healthCheck);
    clearInterval(heartbeat);
    if (beta.socket !== socket) return;
    beta.connected = false;
    beta.editors = 0;
    updateBetaStatus();
    if (event.code === 4001) return location.reload();
    try {
      const response = await fetch('api/session', { signal: AbortSignal.timeout(6000) });
      if (response.status === 401) return location.reload();
    } catch {}
    const delay = beta.retry + Math.random() * 250;
    beta.retry = Math.min(beta.retry * 2, 10_000);
    setTimeout(attachWorkspaceSocket, delay);
  });
}

function makeOperation(command, pool, fields = {}) {
  return { id: crypto.randomUUID(), createdAt: Date.now(), command, pool, ...fields };
}

function enqueueOperation(op, history, switchTo) {
  if (!beta.connected) return;
  beta.queue.push({ op, history, switchTo });
  retainPending();
  updateBetaStatus();
  transmitPending();
}

function substituteReference(opId, revision) {
  if (beta.formOrigin?.expected === opId) beta.formOrigin.expected = revision;
  for (const item of beta.queue) {
    for (const change of item.op.changes || []) {
      if (change[2] === opId) change[2] = revision;
    }
  }
}

function rememberAction(item, revision) {
  if (!item.history) return;
  const { before, after, mode } = item.history;
  const keys = item.op.changes.map(([key]) => key);
  const expected = Object.fromEntries(keys.map(key => [key, revision]));
  const previous = Object.fromEntries(item.op.changes.map(([key, , rev]) => [key, rev]));
  const record = { pool: item.op.pool, before, after, expected, previous };
  if (mode === 'undo' || mode === 'redo') {
    const source = mode === 'undo' ? beta.undo : beta.redo;
    for (const earlier of source) {
      for (const key of keys) {
        if (earlier.expected[key] === item.history.previous[key]) earlier.expected[key] = revision;
      }
    }
  }
  if (mode === 'undo') beta.redo.push(record);
  else {
    beta.undo.push(record);
    if (mode !== 'redo') beta.redo = beta.redo.filter(action => action.pool !== item.op.pool);
  }
  if (beta.undo.length > 80) beta.undo.shift();
}

async function transmitPending() {
  if (beta.sending || !beta.connected || !beta.queue.length) return;
  const item = beta.queue[0];
  beta.sending = true;
  try {
    const unresolved = item.op.changes?.some(([, , expected]) => typeof expected !== 'number');
    let response;
    let message;
    if (unresolved) message = { error: 'An earlier edit to the same item needs review.' };
    else {
      response = await fetch('api/operation', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item.op), signal: AbortSignal.timeout(9000),
      });
      if (response.status === 401) return location.reload();
      if (response.status >= 500) throw new Error('Temporarily unavailable');
      message = await response.json();
    }
    beta.queue.shift();
    if (response?.ok) {
      if (!message.duplicate) acceptEntries(message);
      substituteReference(item.op.id, message.revision);
      rememberAction(item, message.revision);
      if (item.switchTo && activePools().some(pool => pool.id === item.switchTo)) beta.pool = item.switchTo;
    } else {
      beta.rejected.push({ op: item.op, message: message.error });
      betaNotice(message.error + ' Use Review edits to download the rejected changes or dismiss this message.');
    }
    retainPending();
    refreshBetaEditor();
  } catch {
    beta.connected = false;
    beta.socket?.close();
  } finally {
    beta.sending = false;
    updateBetaStatus();
    transmitPending();
  }
}

saveAndRender = function () {
  const next = formValues(state, beta.pool);
  const previous = beta.baseline || new Map();
  const changes = [];
  const before = [];
  const after = [];
  for (const key of new Set([...previous.keys(), ...next.keys()])) {
    const old = previous.get(key) ?? null;
    const value = next.get(key) ?? null;
    if (sameValue(old, value)) continue;
    const row = beta.view.get(key);
    const expected = beta.savingForm?.key === key ? beta.savingForm.expected : row?.ref || row?.rev || 0;
    changes.push([key, value, expected]);
    before.push([key, old]);
    after.push([key, value]);
  }
  if (!beta.connected) {
    betaNotice('Connection lost. This edit was not made. Reconnect and try again.');
    refreshBetaEditor(true);
    return;
  }
  if (changes.length) {
    const op = makeOperation('edit', beta.pool, { changes });
    enqueueOperation(op, { before, after, mode: 'normal' });
    for (const [key, value] of changes) beta.view.set(key, { value, ref: op.id });
    beta.baseline = next;
  }
  renderAll();
  updateProjectChrome();
};

function reverseAction(mode) {
  if (!beta.connected || beta.queue.length) return;
  const stack = mode === 'undo' ? beta.undo : beta.redo;
  const index = stack.findLastIndex(item => item.pool === beta.pool);
  if (index < 0) return;
  const record = stack[index];
  const values = mode === 'undo' ? record.before : record.after;
  const changed = values.some(([key]) => beta.records.get(key)?.rev !== record.expected[key]);
  if (changed) {
    betaNotice('An item in that edit has changed since. You can make a new edit or use version history.');
    return;
  }
  stack.splice(index, 1);
  const changes = values.map(([key, value]) => [key, value, record.expected[key]]);
  enqueueOperation(makeOperation('edit', beta.pool, { changes }), { ...record, mode });
  refreshBetaEditor(true);
}

undoEdit = () => reverseAction('undo');
redoEdit = () => reverseAction('redo');
updateFileStateIndicator = updateBetaStatus;
updateHistoryButtons = updateBetaStatus;

function uiButton(label, action, className = 'secondary') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.addEventListener('click', action);
  return button;
}

function showBetaDialog(title) {
  if (betaDialog.open) betaDialog.close();
  closePublicationPreview();
  betaDialog.classList.remove('beta-publication-dialog');
  const heading = document.createElement('h2');
  heading.id = 'beta-dialog-title';
  heading.textContent = title;
  betaDialog.setAttribute('aria-labelledby', heading.id);
  const content = document.createElement('div');
  const controls = document.createElement('div');
  controls.className = 'beta-dialog-actions';
  controls.append(uiButton('Close', () => betaDialog.close()));
  betaDialog.replaceChildren(heading, content, controls);
  betaDialog.showModal();
  return { content, controls };
}

function poolCommand(command, pool, fields = {}, switchTo) {
  if (!beta.connected || beta.queue.length) {
    betaNotice('Wait until the current changes finish saving.');
    return;
  }
  enqueueOperation(makeOperation(command, pool, {
    expected: beta.records.get('roster').rev,
    titleExpected: command === 'rename' ? beta.records.get(pool + '/setting/title')?.rev : undefined,
    ...fields,
  }), null, switchTo);
}

function namePool(command, pool) {
  const initial = command === 'duplicate' ? pool.name + ' copy' : pool?.name || '';
  const label = { create: 'New pool timetable', duplicate: 'Duplicate timetable', rename: 'Rename timetable' }[command];
  const { content } = showBetaDialog(label);
  const form = document.createElement('form');
  const field = document.createElement('label');
  field.textContent = 'Timetable name';
  const input = document.createElement('input');
  input.value = initial;
  input.maxLength = 100;
  input.required = true;
  const submit = document.createElement('button');
  submit.textContent = command === 'rename' ? 'Rename' : command === 'duplicate' ? 'Duplicate' : 'Create timetable';
  field.append(input);
  form.append(field, submit);
  content.append(form);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) return;
    const id = command === 'rename' ? pool.id : crypto.randomUUID();
    betaDialog.close();
    poolCommand(command, id, { name, from: pool?.id }, id);
  });
  input.focus();
}

function showPoolActions(pool) {
  const { content } = showBetaDialog(pool.name);
  const active = activePools();
  const index = active.findIndex(item => item.id === pool.id);
  const actions = [
    uiButton('Rename', () => namePool('rename', pool)),
    uiButton('Duplicate', () => namePool('duplicate', pool)),
    uiButton('Move left', () => { betaDialog.close(); poolCommand('move', pool.id, { direction: -1 }); }),
    uiButton('Move right', () => { betaDialog.close(); poolCommand('move', pool.id, { direction: 1 }); }),
    uiButton('Archive', () => {
      const note = beta.publications.has(pool.id) ? ' The published timetable will remain live.' : '';
      if (!confirm(`Archive ${pool.name}? You can restore it from Archived timetables.` + note)) return;
      betaDialog.close();
      poolCommand('archive', pool.id);
    }),
  ];
  actions[2].disabled = index < 1;
  actions[3].disabled = index >= active.length - 1;
  actions[4].disabled = active.length < 2;
  content.className = 'beta-dialog-actions';
  content.append(...actions);
}

function showArchived() {
  const { content } = showBetaDialog('Archived timetables');
  const pools = beta.records.get('roster').value.filter(pool => pool.archived);
  if (!pools.length) content.textContent = 'There are no archived timetables.';
  for (const pool of pools) {
    const row = document.createElement('p');
    row.append(document.createTextNode(pool.name + ' '), uiButton('Restore', () => {
      betaDialog.close();
      poolCommand('unarchive', pool.id, {}, pool.id);
    }));
    content.append(row);
  }
}

function renderPoolTabs() {
  const tabs = $('beta-tabs');
  const active = activePools();
  const selected = active.find(pool => pool.id === physicalPool());
  const programme = programmeRecords().find(item => item.id === beta.pool);
  const label = programme ? 'Editing programme · ' + programme.name : selected && publicationLabel(selected.id);
  const signature = JSON.stringify([active, beta.pool, beta.rejected.length, label]);
  if (tabs.dataset.signature === signature) return;
  tabs.dataset.signature = signature;
  const buttons = active.map(pool => {
    const button = uiButton(pool.name, () => {
      beta.pool = pool.id;
      refreshBetaEditor(true);
    });
    button.setAttribute('aria-current', String(pool.id === physicalPool()));
    return button;
  });
  buttons.push(uiButton('+ New pool', () => namePool('create')));
  if (selected) {
    if (!programme) {
      buttons.push(uiButton('Timetable actions', () => showPoolActions(selected)));
      buttons.push(uiButton('Preview & publish', () => showPublication(selected.id), ''));
    } else buttons.push(uiButton('Back to standard draft', () => editProgramme(selected.id)));
    buttons.push(uiButton('Manage timetables', () => showManagement(selected.id)));
    const status = document.createElement('span');
    status.className = 'beta-publication-status';
    status.textContent = label;
    buttons.push(status);
  }
  buttons.push(uiButton('Archived timetables', showArchived), uiButton('Version history', showVersionHistory));
  if (beta.rejected.length) buttons.push(uiButton('Review edits', reviewRejected));
  tabs.replaceChildren(...buttons);
}

function reviewRejected() {
  const { content, controls } = showBetaDialog('Edits that need review');
  const list = document.createElement('ul');
  for (const item of beta.rejected) {
    const row = document.createElement('li');
    row.textContent = item.message;
    list.append(row);
  }
  content.append(list);
  controls.append(uiButton('Download edit details', () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(beta.rejected, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'timetable-unsaved-edits.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }), uiButton('Dismiss edits', () => {
    if (!confirm('Dismiss these edits? They will not be applied to the live timetable.')) return;
    beta.rejected = [];
    retainPending();
    betaDialog.close();
    betaNotice();
    renderPoolTabs();
    updateBetaStatus();
  }));
}

function showVersionHistory() {
  showManagement(physicalPool(), 'Version history');
}

function makeGapFields() {
  for (let day = 0; day < 7; day++) {
    const row = $(`open-${day}`).closest('.hours-row');
    const fields = document.createElement('div');
    fields.className = 'beta-gap-inputs';
    for (const [key, label] of [['gapStart', 'Midday closes'], ['gapEnd', 'Reopens']]) {
      const field = document.createElement('label');
      field.textContent = label;
      const input = document.createElement('input');
      input.id = key + '-' + day;
      input.type = 'time';
      input.step = 900;
      input.addEventListener('change', () => {
        const value = $(`gapStart-${day}`).value;
        const resume = $(`gapEnd-${day}`).value;
        if (Boolean(value) !== Boolean(resume)) {
          betaNotice('Enter both midday closure times, or clear both to remove the closure.');
          return;
        }
        state.days[day].gapStart = value;
        state.days[day].gapEnd = resume;
        betaNotice();
        saveAndRender();
      });
      field.append(input);
      fields.append(field);
    }
    row.append(fields);
  }
}

function syncGapFields() {
  state.days.forEach(({ gapStart = '', gapEnd = '' }, day) => {
    $(`gapStart-${day}`).value = gapStart;
    $(`gapEnd-${day}`).value = gapEnd;
  });
}

const betaRenderSheet = renderSheet;
renderSheet = function () {
  betaRenderSheet();
  const policy = footerPolicyWithRatioBreak(state.footerPolicyMarkdown);
  if (policy !== state.footerPolicyMarkdown) $('sheet').querySelector('.policy-block').innerHTML = uiRenderMarkdown(policy);
  const start = mins(state.viewStart);
  const range = mins(state.viewEnd) - start;
  state.days.forEach((day, dayIndex) => {
    if (!day.gapStart) return;
    const track = $('sheet').querySelector(`.day-track[data-day="${dayIndex}"]`);
    const hours = track.previousElementSibling.querySelector('small');
    hours.replaceChildren(
      document.createTextNode(`${day.open}–${day.gapStart}`), document.createElement('br'),
      document.createTextNode(`${day.gapEnd}–${day.close}`),
    );
    const block = document.createElement('div');
    block.className = 'booking-block beta-closure';
    block.style.left = (mins(day.gapStart) - start) / range * 100 + '%';
    block.style.width = (mins(day.gapEnd) - mins(day.gapStart)) / range * 100 + '%';
    block.textContent = 'CLOSED';
    track.append(block);
  });
};

async function printPools(ids, includeQR = false) {
  if (beta.queue.length || beta.rejected.length) {
    if (!confirm('Some changes are unsaved. Print the last saved version?')) return;
  }
  const pools = editorPools().filter(pool => ids.includes(pool.id));
  if (!pools.length) return;
  const originalState = state;
  const originalSelection = selectedId;
  const copies = [];
  try {
    selectedId = null;
    for (const pool of pools) {
      state = currentValues(pool);
      renderSheet();
      const sheet = $('sheet').cloneNode(true);
      sheet.removeAttribute('id');
      copies.push(sheet);
    }
  } finally {
    state = originalState;
    selectedId = originalSelection;
    renderSheet();
  }
  if (includeQR) {
    for (const [index, pool] of pools.entries()) {
      const parent = pool.pool || pool.id;
      if (await hasPublicTimetable(parent)) copies[index].append(await printQR(parent));
    }
  }
  await printSheets(copies);
}

async function printSheets(copies) {
  betaPrint.replaceChildren(...copies);
  try {
    await Promise.all([...betaPrint.querySelectorAll('img')].map(image => image.decode()));
    await document.fonts.ready;
  } catch {
    betaPrint.replaceChildren();
    betaNotice('The print logo could not load. Try printing again.');
    return;
  }
  document.body.classList.add('beta-printing');
  requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
}

function showPrintMenu() {
  const { content, controls } = showBetaDialog('Print / PDF');
  const pools = editorPools().filter(pool => !pool.pool || pool.id === beta.pool);
  const qr = document.createElement('input');
  qr.type = 'checkbox';
  const print = ids => {
    betaDialog.close();
    printPools(ids, qr.checked).catch(error => betaNotice(error.message));
  };
  const options = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = 'Choose timetables to print';
  options.append(legend);
  for (const pool of pools) {
    const label = document.createElement('label');
    label.className = 'beta-print-choice';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = pool.id;
    input.checked = pool.id === beta.pool;
    label.append(input, document.createTextNode(pool.name));
    options.append(label);
  }
  const qrLabel = document.createElement('label');
  qrLabel.className = 'beta-print-choice';
  qrLabel.append(qr, document.createTextNode('Include QR code for published pools'));
  content.append(options, qrLabel);
  addPrintDates(content, physicalPool(), qr);
  controls.append(
    uiButton('Print current', () => print([beta.pool])),
    uiButton('Print selected', () => {
      const selected = [...options.querySelectorAll(':checked')].map(input => input.value);
      if (selected.length) print(selected);
    }),
    uiButton('Print all', () => print(pools.map(pool => pool.id))),
  );
}

function validateImport(data) {
  const v2 = data?.format === FILE_FORMAT && Number(data.formatVersion) === 2;
  if (!v2 && !Array.isArray(data?.bookings)) throw new Error('That file is not a recognised timetable.');
  if (data.format && !v2) throw new Error('That timetable file version is unsupported.');
  const bookingSource = data.bookings;
  if (!Array.isArray(bookingSource) || bookingSource.length > 512 || bookingSource.some(booking => {
    const isTime = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
    return !booking || !isTime(booking.start) || !isTime(booking.end) || booking.start >= booking.end ||
      typeof booking.activity !== 'string' || !booking.activity.trim() || booking.activity.length > 220 ||
      !Number.isInteger(Number(booking.day)) || Number(booking.day) < 0 || Number(booking.day) > 6;
  })) throw new Error('Check the booking titles, day numbers and times in this file.');

  const previous = state;
  const importFlag = lastImportWasLegacy;
  try {
    normalizeState(data);
    if (state.bookings.length !== bookingSource.length) throw new Error('This file contains bookings with invalid lane selections.');
    if (state.sessionTypes.length > 64) throw new Error('This file contains more than 64 booking types.');
    const sourceDays = v2 ? data.timetable?.days : data.days;
    if (Array.isArray(sourceDays)) state.days.forEach((day, index) => {
      day.gapStart = sourceDays[index]?.gapStart || '';
      day.gapEnd = sourceDays[index]?.gapEnd || '';
    });
    const seen = new Set();
    for (const booking of state.bookings) {
      const value = String(booking.id);
      booking.id = !/^[\w-]{1,80}$/.test(value) || seen.has(value) ? crypto.randomUUID() : value;
      seen.add(booking.id);
    }
    const mapped = new Map();
    for (const type of state.sessionTypes) {
      const id = type.id;
      if (!/^[\w-]{1,80}$/.test(id) || mapped.has(id)) type.id = crypto.randomUUID();
      if (!mapped.has(id)) mapped.set(id, type.id);
    }
    for (const booking of state.bookings) booking.sessionTypeId = mapped.get(booking.sessionTypeId) || '';
    return state;
  } finally {
    state = previous;
    lastImportWasLegacy = importFlag;
  }
}

async function startImport(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > 1_500_000) throw new Error('This timetable file is too large.');
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw new Error('That file is not valid JSON.'); }
    const next = validateImport(data);
    const { content, controls } = showBetaDialog('Import timetable');
    content.textContent = file.name + ' · ' + next.bookings.length + ' bookings';
    controls.append(uiButton('Import as new timetable', () => {
      const id = crypto.randomUUID();
      const values = formValues(next, id);
      for (const type of CURRENT_DEFAULT_SESSION_TYPES) {
        const key = id + '/type/' + type.id;
        if (!values.has(key)) values.set(key, null);
      }
      const name = String(next.projectName || next.title || 'Imported timetable').trim().slice(0, 100) || 'Imported timetable';
      betaDialog.close();
      poolCommand('import', id, { name, changes: [...values].map(([key, value]) => [key, value, 0]) }, id);
    }), uiButton('Replace current timetable', () => {
      if (!beta.connected || beta.queue.length) return betaNotice('Wait until the current changes finish saving.');
      if (!confirm('Replace the current timetable with this file? You can recover the previous version from history.')) return;
      betaDialog.close();
      next.projectId = beta.pool;
      next.projectName = state.projectName;
      next.centreId = beta.centre;
      state = next;
      saveAndRender();
      refreshBetaEditor(true);
    }));
  } catch (error) {
    betaNotice(error.message);
  }
}

const betaExport = toV2File;
toV2File = function (current = state) {
  const file = betaExport(structuredClone(current));
  file.app.version = document.documentElement.dataset.appVersion;
  file.timetable.days.forEach((day, index) => {
    const { gapStart, gapEnd } = current.days[index];
    if (gapStart && gapEnd) Object.assign(day, { gapStart, gapEnd });
  });
  return file;
};

async function exportCurrent() {
  const file = toV2File();
  const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = suggestedTimetableFilename();
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function betaBind() {
  const openBookingForm = editBooking;
  editBooking = function (id) {
    const key = beta.pool + '/booking/' + id;
    const row = beta.view.get(key);
    beta.formOrigin = { key, expected: row?.ref || row?.rev || 0 };
    openBookingForm(id);
  };
  const saveBookingForm = saveBooking;
  saveBooking = function () {
    beta.savingForm = editId ? beta.formOrigin : undefined;
    try { saveBookingForm(); } finally { beta.savingForm = undefined; }
  };
  uid = () => crypto.randomUUID();
  printTimetable = showPrintMenu;
  uploadJson = startImport;
  downloadJson = exportCurrent;
  openCreatorWizard = () => namePool('create');
  populateCentreSelect();
  bind();
  initThemeToggle();
  makeGapFields();
  for (const id of ['centreInput', 'projectNameInput']) $(id).closest('.field').hidden = true;
  for (const id of ['newBtn', 'fileState', 'importNotice']) $(id).hidden = true;
  $('downloadBtn').textContent = 'Export JSON';
  $('uploadInput').parentElement.firstChild.textContent = 'Import JSON';
  const textSettings = {
    titleInput: 'title', subtitleInput: 'subtitle', venueNameInput: 'venueName',
    venueAddressInput: 'venueAddress', admissionsPolicyInput: 'admissionsPolicy',
  };
  for (const [id, key] of Object.entries(textSettings)) {
    $(id).addEventListener('input', event => event.stopImmediatePropagation(), true);
    $(id).addEventListener('change', event => {
      const value = event.target.value;
      if (key === 'title' && !value.trim()) { event.target.value = state.title; return; }
      state[key] = value;
      footerSyncMarkdownFromQuick(event);
      saveAndRender();
    });
  }
  function flushDeferredRender() {
    if (beta.renderPending) setTimeout(() => refreshBetaEditor(), 0);
  }
  document.addEventListener('pointerup', flushDeferredRender);
  document.addEventListener('pointercancel', flushDeferredRender);
  document.addEventListener('focusout', flushDeferredRender);
  document.addEventListener('click', flushDeferredRender);
  document.addEventListener('keydown', event => {
    if (!beta.connected && (event.target === document.body || betaMain.contains(event.target))) {
      event.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener('beforeprint', () => {
    if (!document.body.classList.contains('beta-printing')) return;
    const maximum = (210 - 12) * 96 / 25.4 - 3;
    for (const sheet of betaPrint.children) {
      const height = sheet.getBoundingClientRect().height;
      if (height > maximum) sheet.style.zoom = String(maximum / height);
    }
    fitBookingLabels();
  });
  window.addEventListener('afterprint', () => {
    document.body.classList.remove('beta-printing');
    betaPrint.replaceChildren();
  });
  $('beta-logout').addEventListener('click', async () => {
    if (beta.queue.length && !confirm('Sign out with unsaved edits? This tab will keep them for your next sign-in.')) return;
    try {
      const response = await fetch('api/logout', { method: 'POST', signal: AbortSignal.timeout(6000) });
      if (!response.ok) throw new Error();
      location.reload();
    } catch {
      betaNotice('Could not sign out. Check your connection and try again.');
    }
  });
}

async function startBeta() {
  betaBind();
  updateBetaStatus();
  if (await betaSignIn.ready) return;
  try {
    const response = await fetch('api/session', { signal: AbortSignal.timeout(6000) });
    if (response.status === 401) return location.reload();
    if (!response.ok) throw new Error();
    ({ centre: beta.centre } = await response.json());
    restorePending();
    attachWorkspaceSocket();
  } catch {
    betaNotice('Could not open the workspace. Reconnecting…');
    setTimeout(retryBetaSession, 2000);
  }
}

async function retryBetaSession() {
  try {
    const response = await fetch('api/session', { signal: AbortSignal.timeout(6000) });
    if (response.status === 401) return location.reload();
    if (!response.ok) throw new Error();
    ({ centre: beta.centre } = await response.json());
    restorePending();
    betaNotice();
    attachWorkspaceSocket();
  } catch {
    setTimeout(retryBetaSession, 5000);
  }
}
