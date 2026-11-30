'use strict';

const publicationDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', dateStyle: 'medium', timeStyle: 'short',
});
let openPublication;

function draftRevision(pool) {
  let latest = 0;
  for (const [key, record] of beta.records) {
    if (key.startsWith(pool + '/')) latest = Math.max(latest, record.rev);
  }
  return latest;
}

function publicationLabel(pool) {
  const current = beta.publications.get(pool);
  if (!current) return 'Unpublished';
  const label = 'Published ' + publicationDate.format(current.saved);
  return draftRevision(pool) > current.source ? label + ' · newer draft changes' : label;
}

function checkPublicationPreview() {
  if (!openPublication?.confirm.isConnected || !betaDialog.open) return;
  const { pool, preview, confirm, message } = openPublication;
  const current = beta.publications.get(pool)?.id || 0;
  const stale = preview.revision !== draftRevision(pool) || preview.current !== current ||
    !activePools().some(item => item.id === pool);
  confirm.disabled = stale || !beta.connected || beta.queue.length > 0 || openPublication.submitting || openPublication.invalid;
  if (stale) message.textContent = 'The draft or current publication changed. Refresh the preview to continue.';
}

async function publicationRequest(path, body) {
  const response = await fetch('api/' + path, {
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 401) {
    location.reload();
    throw new Error('Sign in to continue.');
  }
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || 'The request could not be completed.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function sharePublication(content, pool, message) {
  const centre = beta.centre;
  const suffix = centre + (pool ? '/' + pool.id : '');
  const link = new URL('/beta/public/' + suffix, location.origin).href;
  const embed = new URL('/beta/embed/' + suffix, location.origin).href;
  const title = pool ? 'Pool timetable' : 'Centre pool timetables';
  const code = `<iframe src="${embed}" title="${title}" width="100%" height="720" loading="lazy" sandbox="allow-scripts allow-same-origin" style="border:0"></iframe>`;
  const share = document.createElement('div');
  share.className = 'beta-dialog-actions';
  const copy = async (value, label) => {
    try {
      await navigator.clipboard.writeText(value);
      message.textContent = label + ' copied.';
    } catch {
      const field = document.createElement('textarea');
      field.readOnly = true;
      field.value = value;
      field.setAttribute('aria-label', label);
      share.querySelector('textarea')?.remove();
      share.append(field);
      field.select();
      message.textContent = 'Copy the selected text.';
    }
  };
  share.append(
    uiButton(pool ? 'Copy link' : 'Copy centre link', () => copy(link, 'Public link')),
    uiButton(pool ? 'Copy embed code' : 'Copy centre embed code', () => copy(code, 'Embed code')),
  );
  content.append(share);
}

async function showPublication(pool, feedback = '') {
  if (!beta.connected || beta.queue.length) {
    betaNotice('Wait until your draft changes finish saving before opening the preview.');
    return;
  }
  const { content, controls } = showBetaDialog('Preview & publish');
  betaDialog.classList.add('beta-publication-dialog');
  const message = document.createElement('p');
  message.setAttribute('role', 'status');
  message.textContent = 'Loading saved draft…';
  content.append(message);
  controls.append(uiButton('Refresh preview', () => showPublication(pool)));
  const errorText = error => error.status
    ? error.message
    : 'Could not contact Timetable Creator. Refresh the preview to check the current publication.';
  try {
    const data = await publicationRequest('publication-preview?pool=' + encodeURIComponent(pool));
    if (!betaDialog.open || !content.isConnected) return;
    const { history, preview, changes } = data;
    message.textContent = feedback;
    const current = history[0];
    const previous = history[1];
    const label = document.createElement('p');
    label.textContent = current ? 'Last published ' + publicationDate.format(current.saved) : 'This pool is unpublished.';
    content.append(label);
    const summary = document.createElement('p');
    const changesList = ['added', 'moved', 'removed', 'updated']
      .filter(action => changes[action])
      .map(action => changes[action] + ' ' + action);
    if (changes.details) changesList.push('timetable details updated');
    summary.textContent = changesList.length
      ? (current ? 'Since the last publication · ' : 'First publication · ') + changesList.join(', ')
      : current ? 'No customer-facing changes.' : 'First publication · No sessions listed.';
    content.append(summary);

    async function save(command, target) {
      const panel = openPublication;
      if (panel?.submitting) return;
      panel.submitting = true;
      message.textContent = command === 'publish' ? 'Publishing…' : 'Restoring publication…';
      checkPublicationPreview();
      try {
        const status = await publicationRequest('publication', { ...preview, pool, command, target });
        if ((beta.publications.get(pool)?.id || 0) < status.id) beta.publications.set(pool, status);
        renderPoolTabs();
        if (content.isConnected && betaDialog.open) {
          showPublication(pool, command === 'publish' ? 'Timetable published.' : 'Previous publication restored. The draft is unchanged.');
        }
      } catch (error) {
        if (content.isConnected && betaDialog.open) {
          panel.submitting = false;
          if (error.status === 409) panel.invalid = true;
          checkPublicationPreview();
          message.textContent = errorText(error);
        }
      }
    }

    const confirmButton = uiButton('Confirm publication', () => save('publish'), '');
    const customerRoot = document.createElement('div');
    customerRoot.className = 'beta-customer-preview';
    content.append(customerRoot);
    const customerView = TimetablePublic.mount(customerRoot, { centreName: beta.centreName, pools: [data.pool] });
    openPublication = { pool, preview, confirm: confirmButton, message, customerView };
    controls.append(confirmButton);
    if (current) sharePublication(content, data.pool, message);
    if (current || beta.publications.size) sharePublication(content, null, message);
    if (history.length) {
      const details = document.createElement('details');
      details.className = 'beta-publication-history';
      const title = document.createElement('summary');
      title.textContent = 'Publication history';
      details.append(title);
      const list = document.createElement('ol');
      for (const [index, item] of history.entries()) {
        const row = document.createElement('li');
        row.textContent = publicationDate.format(item.saved) + (item.restoredFrom ? ' · restored' : '') + (index === 0 ? ' · live' : '');
        list.append(row);
      }
      details.append(list);
      if (previous) details.append(uiButton('Restore previous publication', () => {
        if (confirm('Restore the publication from ' + publicationDate.format(previous.saved) + '? The current public timetable will change.')) {
          save('restore', previous.id);
        }
      }));
      content.append(details);
    }
    checkPublicationPreview();
  } catch (error) {
    message.textContent = errorText(error);
  }
}

function closePublicationPreview() {
  openPublication?.customerView.disconnect();
  openPublication = null;
}

betaDialog.addEventListener('close', () => {
  if (!betaDialog.open) closePublicationPreview();
});
startBeta();
