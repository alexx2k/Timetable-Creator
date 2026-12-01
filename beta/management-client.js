'use strict';

const managementPath = (pool, params = {}) => 'management?' + new URLSearchParams({ pool, ...params });
const manageRead = (pool, params) => publicationRequest(managementPath(pool, params));

async function manageWrite(pool, command, fields) {
  const result = await publicationRequest('manage', { pool, command, ...fields });
  if (result.type === 'change') {
    acceptEntries(result);
    renderPoolTabs();
    updateBetaStatus();
  }
  return result;
}

function manageText(tag, text, parent) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent?.append(node);
  return node;
}

function manageField(parent, label, input) {
  const field = manageText('label', label, parent);
  field.append(input);
  return input;
}

function manageInput(parent, label, type, value = '', required = true) {
  const input = document.createElement('input');
  input.type = type;
  input.value = value;
  input.required = required;
  if (type === 'text') input.maxLength = 100;
  return manageField(parent, label, input);
}

function manageSelect(parent, label, choices) {
  const select = document.createElement('select');
  for (const [value, label] of choices) select.add(new Option(label, value));
  return manageField(parent, label, select);
}

function manageStatus(content) {
  const status = manageText('p', '', content);
  status.setAttribute('role', 'status');
  status.className = 'beta-manage-status';
  return status;
}

async function manageAction(button, status, work) {
  if (button.disabled) return;
  button.disabled = true;
  status.textContent = '';
  try {
    await work();
  } catch (error) {
    status.textContent = error.status ? error.message : 'Could not complete the request. Check your connection and try again.';
  } finally {
    button.disabled = false;
  }
}

function manageButton(label, parent, status, callback, style) {
  const button = uiButton(label, () => manageAction(button, status, callback), style);
  parent.append(button);
  return button;
}

function manageSubmit(form, label, status, callback) {
  const button = manageText('button', label, form);
  button.type = 'submit';
  form.addEventListener('submit', event => {
    event.preventDefault();
    manageAction(button, status, callback);
  });
  return button;
}

function editProgramme(id) {
  if (!beta.connected || beta.queue.length) {
    betaNotice('Wait until the current changes finish saving.');
    return;
  }
  betaDialog.close();
  beta.pool = id;
  refreshBetaEditor(true);
}

function managePreview(parent, data) {
  const root = document.createElement('div');
  root.className = 'beta-customer-preview';
  parent.append(root);
  const view = TimetablePublic.mount(root, { centreName: beta.centreName, pools: [data] });
  const observer = new MutationObserver(() => {
    if (root.isConnected && betaDialog.open) return;
    view.disconnect();
    observer.disconnect();
  });
  observer.observe(betaDialog, { childList: true, attributes: true, attributeFilter: ['open'] });
  return root;
}

function manageRow(parent, name, detail) {
  const row = document.createElement('div');
  row.className = 'beta-manage-row';
  manageText('strong', name, row);
  if (detail) manageText('p', detail, row);
  const actions = document.createElement('div');
  actions.className = 'beta-dialog-actions';
  row.append(actions);
  parent.append(row);
  return actions;
}

const managementSections = ['Currently published timetable', 'Draft programmes', 'Upcoming programmes', 'Temporary exceptions', 'Version history'];
const londonDateLabel = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Europe/London' });
const labelDate = date => londonDateLabel.format(new Date(date + 'T12:00:00Z'));
const labelRange = (from, to) => labelDate(from) + (to && to !== from ? ' to ' + labelDate(to) : '');
const versionKind = kind => kind === 'recovery' ? 'Draft recovery' : 'Published version';

async function showManagement(pool, section = managementSections[0], feedback = '') {
  if (!beta.connected || beta.queue.length) return betaNotice('Wait until the current changes finish saving.');
  const { content } = showBetaDialog('Manage timetables');
  betaDialog.classList.add('beta-publication-dialog');
  manageText('p', activePools().find(item => item.id === pool)?.name || 'Pool timetable', content);
  const nav = document.createElement('nav');
  nav.className = 'beta-dialog-actions beta-manage-nav';
  nav.setAttribute('aria-label', 'Timetable management');
  for (const name of managementSections) {
    const button = uiButton(name, () => showManagement(pool, name));
    button.setAttribute('aria-current', name === section ? 'page' : 'false');
    nav.append(button);
  }
  content.append(nav);
  const status = manageStatus(content);
  status.textContent = 'Loading…';
  try {
    const data = await manageRead(pool);
    if (!content.isConnected || !betaDialog.open) return;
    status.textContent = feedback;
    const pane = document.createElement('section');
    pane.className = 'beta-manage-pane';
    manageText('h3', section, pane);
    content.append(pane);
    if (section === managementSections[0]) {
      if (data.active) {
        managePreview(pane, data.active);
        sharePublication(pane, data.active, status);
        pane.append(uiButton('QR code', () => showPoolQR(pool)));
      } else manageText('p', 'This pool has no published timetable.', pane);
      pane.append(uiButton('Preview & publish standard draft', () => showPublication(pool)));
    } else if (section === managementSections[1]) {
      const controls = manageRow(pane, 'Standard weekly draft', 'This can be published immediately.');
      controls.append(uiButton('Edit standard draft', () => editProgramme(pool)));
      pane.append(uiButton('New programme', () => createProgramme(pool, data.programmes)));
      for (const item of data.programmes) {
        const approval = data.approved.find(row => row.id === item.id);
        const actions = manageRow(pane, item.name, approval ? approval.status + ' · Approved copy' : 'Draft');
        actions.append(uiButton('Edit draft', () => editProgramme(item.id)));
        actions.append(uiButton('Preview programme', () => showProgramme(pool, item, approval, data.today)));
        if (!approval || approval.status === 'Expired') manageButton('Remove draft', actions, status, async () => {
          if (!confirm('Remove the draft programme “' + item.name + '”?')) return;
          await manageWrite(pool, 'discard', { id: item.id });
          if (beta.pool === item.id) beta.pool = pool;
          refreshBetaEditor(true);
          showManagement(pool, section, 'Draft removed.');
        });
      }
    } else if (section === managementSections[2]) {
      if (!data.approved.length) manageText('p', 'No programmes have been scheduled.', pane);
      for (const row of [...data.approved].sort((a, b) => b.start.localeCompare(a.start))) {
        const item = data.programmes.find(item => item.id === row.id);
        const actions = manageRow(pane, row.name, row.status + ' · ' + labelRange(row.start, row.end) + (row.end ? '' : ' onwards'));
        if (!item) continue;
        actions.append(uiButton(row.status === 'Scheduled' ? 'Edit schedule' : 'Preview programme', () => showProgramme(pool, item, row, data.today)));
        if (row.status === 'Scheduled') manageButton('Cancel schedule', actions, status, async () => {
          if (!confirm('Cancel this scheduled publication? The draft will still be available.')) return;
          await manageWrite(pool, 'cancel-schedule', { id: row.id, expected: row.saved });
          showManagement(pool, section, 'Scheduled publication cancelled.');
        });
      }
    } else if (section === managementSections[3]) {
      pane.append(uiButton('New temporary change', () => showException(pool, data.today)));
      for (const item of data.exceptions) {
        const current = item.published;
        const state = !current ? 'Draft' : current.to < data.today ? 'Expired' : current.from > data.today ? 'Scheduled' : 'Live';
        const changed = current && JSON.stringify(item.draft) !== JSON.stringify(current);
        const range = current || item.draft;
        const actions = manageRow(pane, range.name, state + ' · ' + labelRange(range.from, range.to) + (changed ? ' · Saved draft changes' : ''));
        actions.append(uiButton('Edit temporary change', () => showException(pool, data.today, item)));
        manageButton('Remove', actions, status, async () => {
          if (!confirm(current ? 'Remove this published temporary change and its draft?' : 'Remove this draft?')) return;
          await manageWrite(pool, 'delete-exception', { id: item.id, expected: item.saved });
          showManagement(pool, section, 'Temporary change removed.');
        });
      }
    } else {
      if (!data.versions.length) manageText('p', 'No versions are available yet.', pane);
      for (const version of data.versions) {
        const actions = manageRow(pane, versionKind(version.kind) + ' · ' + publicationDate.format(version.saved), version.summary);
        actions.append(uiButton('Preview version', () => showHistoricalVersion(pool, version)));
      }
    }
  } catch (error) {
    status.textContent = error.message;
  }
}

function createProgramme(pool, programmes) {
  const { content } = showBetaDialog('New programme');
  const form = document.createElement('form');
  const name = manageInput(form, 'Programme name', 'text');
  const source = manageSelect(form, 'Start from', [
    ['', 'Blank timetable'], [pool, 'Standard weekly draft'], ...programmes.map(item => [item.id, item.name]),
  ]);
  content.append(form);
  const status = manageStatus(content);
  const id = crypto.randomUUID();
  manageSubmit(form, 'Create programme', status, async () => {
    await manageWrite(pool, 'create', { id, name: name.value, from: source.value });
    editProgramme(id);
  });
  name.focus();
}

async function showHistoricalVersion(pool, version) {
  const { content, controls } = showBetaDialog('Preview version');
  betaDialog.classList.add('beta-publication-dialog');
  manageText('p', versionKind(version.kind) + ' · ' + publicationDate.format(version.saved) + ' · ' + version.summary, content);
  const status = manageStatus(content);
  controls.append(uiButton('Back to version history', () => showManagement(pool, managementSections[4])));
  try {
    const { pool: preview } = await manageRead(pool, { view: 'version', kind: version.kind, id: version.id });
    if (!content.isConnected || !betaDialog.open) return;
    managePreview(content, preview);
    const id = crypto.randomUUID();
    manageButton('Restore as new draft', controls, status, async () => {
      if (!confirm('Create a new draft from this version? The public timetable and current drafts will stay as they are.')) return;
      await manageWrite(pool, 'restore-version', { id, name: 'Restored ' + publicationDate.format(version.saved), kind: version.kind, version: version.id });
      editProgramme(id);
    }, '');
  } catch (error) { status.textContent = error.message; }
}

async function showProgramme(pool, programme, approval, today) {
  const { content, controls } = showBetaDialog(programme.name);
  betaDialog.classList.add('beta-publication-dialog');
  const status = manageStatus(content);
  controls.append(uiButton('Back to programmes', () => showManagement(pool, managementSections[1])));
  try {
    const data = await manageRead(pool, { view: 'programme', id: programme.id });
    if (!content.isConnected || !betaDialog.open) return;
    managePreview(content, data.pool);
    if (approval && approval.status !== 'Scheduled') {
      manageText('p', 'To schedule this programme again, create a copy as a new programme.', content);
      return;
    }
    const form = document.createElement('form');
    form.className = 'beta-dates';
    const start = manageInput(form, 'Start date', 'date', approval?.start || today);
    start.min = today;
    const end = manageInput(form, 'Last day (optional)', 'date', approval?.end || '', false);
    manageText('p', 'Changes start at midnight UK time. Leave the last day blank for a new standard programme.', form);
    content.append(form);
    manageSubmit(form, approval ? 'Approve revised schedule' : 'Approve schedule', status, async () => {
      if (!confirm('Approve ' + programme.name + ' from ' + labelRange(start.value, end.value) + '?')) return;
      await manageWrite(pool, 'approve', {
        id: programme.id, start: start.value, end: end.value, revision: data.revision, expected: approval?.saved || 0,
      });
      await showManagement(pool, managementSections[2], 'Programme approved.');
    });
  } catch (error) { status.textContent = error.message; }
}

const exceptionKinds = [
  ['closure', 'Full-day pool closure'], ['partial', 'Partial-day closure'], ['cancel', 'Cancel a session'],
  ['replacement', 'Replace a session'], ['event', 'Gala or special event'], ['hours', 'Alternative opening hours'],
];

function showException(pool, today, item) {
  const rule = item?.draft || {};
  const { content, controls } = showBetaDialog(item ? 'Edit temporary change' : 'New temporary change');
  const form = document.createElement('form');
  const name = manageInput(form, 'Notice shown to customers', 'text', rule.name);
  name.maxLength = 120;
  const dates = document.createElement('div');
  dates.className = 'beta-dates';
  const from = manageInput(dates, 'First day', 'date', rule.from || today);
  const to = manageInput(dates, 'Last day', 'date', rule.to || '');
  form.append(dates);
  const kind = manageSelect(form, 'Change', exceptionKinds);
  kind.value = rule.kind || 'closure';
  const target = manageSelect(form, 'Session', [['', 'Choose a session']]);
  const activity = manageInput(form, 'Session or event name', 'text', rule.activity, false);
  const times = document.createElement('div');
  times.className = 'beta-dates';
  const start = manageInput(times, 'From', 'time', rule.start, false);
  const end = manageInput(times, 'Until', 'time', rule.end, false);
  form.append(times);
  content.append(form);
  const status = manageStatus(content);
  const preview = document.createElement('div');
  preview.className = 'beta-exception-preview';
  content.append(preview);
  const id = item?.id || crypto.randomUUID();
  const needsSession = () => ['cancel', 'replacement'].includes(kind.value);
  let targetQuery = 0;
  let currentPreview;
  let saving = false;
  const payload = () => ({ id, expected: item?.saved || 0, rule: {
    name: name.value.trim(), kind: kind.value, from: from.value, to: to.value || from.value,
    target: target.value, start: start.value, end: end.value, activity: activity.value.trim(),
  } });
  async function syncTarget(selected) {
    const request = ++targetQuery;
    const wantsSession = needsSession();
    const newSession = ['replacement', 'event'].includes(kind.value);
    target.parentElement.hidden = !wantsSession;
    activity.parentElement.hidden = !newSession;
    times.hidden = ['closure', 'cancel'].includes(kind.value);
    if (!wantsSession || !from.value) return;
    target.replaceChildren(new Option('Loading sessions…', ''));
    try {
      const { sessions } = await manageRead(pool, { view: 'day', date: from.value });
      if (request !== targetQuery) return;
      target.replaceChildren(new Option('Choose a session', ''), ...sessions.map(session => new Option(
        session.start + '–' + session.end + ' ' + session.activity + (session.area ? ' · ' + session.area : ''),
        JSON.stringify([session.start, session.end, session.activity, session.area || '']),
      )));
      if (selected) target.value = selected;
    } catch (error) { status.textContent = error.message; }
  }
  const invalidate = () => {
    currentPreview = undefined;
    preview.replaceChildren();
    publish.disabled = true;
  };
  form.addEventListener('input', invalidate);
  kind.addEventListener('change', () => syncTarget(target.value));
  from.addEventListener('change', () => {
    if (!to.value || to.value < from.value) to.value = from.value;
    syncTarget();
  });
  manageSubmit(form, 'Preview affected dates', status, async () => {
    const body = payload();
    const { days } = await manageWrite(pool, 'preview-exception', body);
    if (JSON.stringify(body) !== JSON.stringify(payload())) return;
    preview.replaceChildren();
    currentPreview = JSON.stringify(body);
    for (const day of days) {
      manageText('h4', labelDate(day.date), preview);
      const hours = day.hours;
      manageText('p', hours.closed ? 'Pool closed' :
        'Pool hours ' + hours.open + '–' + hours.close + (hours.closures ? ' · Closed ' + hours.closures.map(pair => pair.join('–')).join(', ') : ''), preview);
      if (!hours.closed) {
        const list = document.createElement('ul');
        for (const session of day.sessions) manageText('li', session.start + '–' + session.end + ' ' + session.activity, list);
        if (day.sessions.length) preview.append(list);
        else manageText('p', 'No sessions listed.', preview);
      }
    }
    publish.disabled = false;
  });
  const save = async command => {
    if (saving || !form.reportValidity()) return;
    const body = payload();
    if (command === 'publish-exception' && (currentPreview !== JSON.stringify(body) ||
        !confirm('Publish this temporary change for ' + labelRange(body.rule.from, body.rule.to) + '?'))) return;
    saving = true;
    try {
      await manageWrite(pool, command, body);
      await showManagement(pool, managementSections[3], command === 'publish-exception' ? 'Temporary change published.' : 'Draft saved.');
    } finally {
      saving = false;
    }
  };
  controls.append(uiButton('Back to temporary changes', () => showManagement(pool, managementSections[3])));
  manageButton('Save draft', controls, status, () => save('save-exception'));
  const publish = manageButton('Publish change', controls, status, () => save('publish-exception'), '');
  publish.disabled = true;
  to.value ||= from.value;
  syncTarget(rule.target);
}

function addPrintDates(content, pool, qr) {
  const form = document.createElement('form');
  form.className = 'beta-dates beta-manage-pane';
  manageText('h3', 'Print dates with temporary changes', form);
  const from = manageInput(form, 'First day', 'date');
  const to = manageInput(form, 'Last day', 'date', '', false);
  const status = manageStatus(form);
  content.append(form);
  manageRead(pool).then(({ today }) => { if (!from.value) from.value = today; }).catch(() => {});
  manageSubmit(form, 'Print date range', status, async () => {
    const { pages } = await manageRead(pool, { view: 'print', date: from.value, end: to.value || from.value });
    const code = qr.checked && await printQR(pool);
    const sheets = pages.map(page => {
      const sheet = document.createElement('div');
      sheet.className = 'beta-dated-sheet';
      TimetablePublic.mount(sheet, { centreName: beta.centreName, pools: [page] }, false, { print: true });
      if (code) sheet.append(code.cloneNode(true));
      return sheet;
    });
    betaDialog.close();
    await printSheets(sheets);
  });
}
