'use strict'

const form = document.getElementById('staff-login');
const field = document.getElementById('passphrase');
const toggle = document.getElementById('toggle-passphrase');
const submit = document.getElementById('sign-in');
const message = document.getElementById('login-message');

toggle.addEventListener('click', () => {
  const show = field.type === 'password';
  field.type = show ? 'text' : 'password';
  toggle.textContent = show ? 'Hide' : 'Show';
  toggle.setAttribute('aria-pressed', String(show));
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  submit.disabled = true;
  message.textContent = 'Signing in…';
  try {
    const response = await fetch('api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase: field.value }),
    });
    const data = await response.json();
    if (!response.ok) {
      message.textContent = data.error;
      field.focus();
      return;
    }
    field.value = '';
    location.reload();
  } catch {
    message.textContent = 'Could not connect. Please try again.';
  } finally {
    submit.disabled = false;
  }
});
