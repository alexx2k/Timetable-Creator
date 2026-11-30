'use strict';

const betaSignIn = (() => {
  let pending = false;
  let status = '';

  function updateControls() {
    const message = document.getElementById('login-message') || document.getElementById('beta-alert');
    const submit = document.getElementById('sign-in');
    if (message && status) message.textContent = status;
    if (submit) submit.disabled = pending;
  }

  async function signIn(passphrase) {
    if (pending) return false;
    pending = true;
    status = 'Signing in…';
    updateControls();
    try {
      const response = await fetch('/beta/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passphrase }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        location.replace('/beta/');
        return true;
      }
      const data = await response.json();
      status = data.error;
    } catch {
      status = 'Could not connect. Please try again.';
    }
    pending = false;
    updateControls();
    return false;
  }

  async function signInFromLink() {
    if (!location.hash) return false;
    const fragment = location.hash.slice(1);
    history.replaceState(history.state, '', location.pathname + location.search);
    let passphrase;
    try { passphrase = decodeURIComponent(fragment); } catch {}
    if (!passphrase || passphrase.length > 256) {
      status = 'This sign-in link is invalid.';
      updateControls();
      return false;
    }
    return signIn(passphrase);
  }

  const ready = signInFromLink();
  window.addEventListener('hashchange', signInFromLink);
  document.addEventListener('DOMContentLoaded', () => {
    updateControls();
    const form = document.getElementById('staff-login');
    if (!form) return;
    const field = document.getElementById('passphrase');
    const toggle = document.getElementById('toggle-passphrase');
    toggle.addEventListener('click', () => {
      const show = field.type === 'password';
      field.type = show ? 'text' : 'password';
      toggle.textContent = show ? 'Hide' : 'Show';
      toggle.setAttribute('aria-pressed', String(show));
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (pending) return;
      if (await signIn(field.value)) field.value = '';
      else field.focus();
    });
  });
  return { ready };
})();
