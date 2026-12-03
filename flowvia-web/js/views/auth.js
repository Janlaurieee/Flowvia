// One login page for everyone. The role is read from the profile after sign-in.
import { sb } from '../supabase.js';
import { esc, $, toast } from '../util.js';
import { UNIVERSITY_NAME } from '../../config.js';

export function renderLogin(root, onDone, notice = '') {
  root.innerHTML = `
  <div class="auth-page">
    <section class="auth-hero">
      <div class="brand light"><span class="brand-mark">F</span><span>Flowvia</span></div>
      <div>
        <h1>Paperless letters for every office.</h1>
        <p>Write, approve and send official letters between offices — and see exactly when they arrive and get read.</p>
        <ul class="hero-points">
          <li>✓ Letter editor with real page layout</li>
          <li>✓ Inbox with read and unread tracking</li>
          <li>✓ Approvals and campus announcements</li>
        </ul>
      </div>
      <small>${esc(UNIVERSITY_NAME)}</small>
    </section>
    <section class="auth-card-wrap">
      <form class="auth-card" id="login-form">
        <h2>Sign in</h2>
        <p class="muted">Use the official email of your office.</p>
        ${notice ? `<div class="notice warn">${esc(notice)}</div>` : ''}
        <label class="field">Email<input type="email" id="email" autocomplete="username" required placeholder="office@isufst.edu.ph"></label>
        <label class="field">Password
          <div class="pw-wrap"><input type="password" id="password" autocomplete="current-password" required>
          <button type="button" class="pw-toggle" id="pw-toggle">Show</button></div></label>
        <div class="notice err hidden" id="login-error"></div>
        <button class="primary full" id="login-btn">Sign in</button>
        <p class="muted small center">Forgot your password? Ask your office head or the Super Administrator to reset it.</p>
      </form>
    </section>
  </div>`;

  $('#pw-toggle').onclick = () => {
    const i = $('#password'); i.type = i.type === 'password' ? 'text' : 'password';
    $('#pw-toggle').textContent = i.type === 'password' ? 'Show' : 'Hide';
  };
  $('#login-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#login-btn'), err = $('#login-error');
    btn.disabled = true; btn.textContent = 'Signing in…'; err.classList.add('hidden');
    const { error } = await sb.auth.signInWithPassword({
      email: $('#email').value.trim().toLowerCase(), password: $('#password').value,
    });
    if (error) {
      err.textContent = /invalid/i.test(error.message) ? 'Wrong email or password.' :
        /banned/i.test(error.message) ? 'This account has been deactivated.' : error.message;
      err.classList.remove('hidden');
      btn.disabled = false; btn.textContent = 'Sign in';
      return;
    }
    onDone();
  };
}

// Shown on first sign-in (temporary password) and after a password reset.
export function renderChangePassword(root, onDone) {
  root.innerHTML = `
  <div class="auth-page single">
    <form class="auth-card" id="pw-form">
      <div class="brand"><span class="brand-mark">F</span><span>Flowvia</span></div>
      <h2>Set your new password</h2>
      <p class="muted">You signed in with a temporary password. Choose your own password to continue.</p>
      <label class="field">New password<input type="password" id="pw1" minlength="8" required autocomplete="new-password"></label>
      <label class="field">Confirm new password<input type="password" id="pw2" minlength="8" required autocomplete="new-password"></label>
      <ul class="pw-rules muted small"><li>At least 8 characters</li><li>Use letters and numbers</li></ul>
      <div class="notice err hidden" id="pw-error"></div>
      <button class="primary full" id="pw-btn">Save and continue</button>
      <button type="button" class="text-button full" id="pw-cancel">Sign out</button>
    </form>
  </div>`;
  $('#pw-cancel').onclick = async () => { await sb.auth.signOut(); onDone(); };
  $('#pw-form').onsubmit = async (e) => {
    e.preventDefault();
    const a = $('#pw1').value, b = $('#pw2').value, err = $('#pw-error');
    const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
    if (a.length < 8) return fail('Password must be at least 8 characters.');
    if (!/[a-z]/i.test(a) || !/\d/.test(a)) return fail('Use both letters and numbers.');
    if (a !== b) return fail('The two passwords do not match.');
    const btn = $('#pw-btn'); btn.disabled = true; btn.textContent = 'Saving…';
    const { error } = await sb.auth.updateUser({ password: a });
    if (error) { btn.disabled = false; btn.textContent = 'Save and continue'; return fail(error.message); }
    await sb.rpc('mark_password_changed');
    toast('Password updated. Welcome to Flowvia!');
    onDone();
  };
}
