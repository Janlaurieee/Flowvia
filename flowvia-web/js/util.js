// Small UI helpers shared by every view.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const ROLE_LABELS = {
  super_admin: 'Super Administrator',
  campus_admin: 'Campus Administrator',
  dean: 'Dean',
  office_head: 'Head of Office',
  secretary: 'Secretary',
  bookkeeper: 'Bookkeeper',
};
export const roleLabel = (r) => ROLE_LABELS[r] ?? r;
export const HEAD_ROLES = ['campus_admin', 'dean', 'office_head'];

export function initials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

// Gmail-like dates: time for today, "Dec 1" this year, full date otherwise
export function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso), now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.getFullYear() === now.getFullYear())
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return d.toLocaleDateString();
}
export const longDate = (iso) => iso ? new Date(iso).toLocaleString([], { dateStyle: 'long', timeStyle: 'short' }) : '';

export function snippet(html, n = 110) {
  const div = document.createElement('div');
  div.innerHTML = html || '';
  const t = (div.textContent || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

// Letter HTML from other users is always cleaned before it is shown.
export const clean = (html) => window.DOMPurify ? window.DOMPurify.sanitize(html || '') : esc(html);

export function toast(msg, type = 'ok') {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.append(box); }
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  box.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 3500);
}

// Simple modal. Returns { el, close }.
export function modal(title, bodyHtml, { wide = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="icon-button small" data-close aria-label="Close">✕</button></div>
    <div class="modal-body">${bodyHtml}</div></div>`;
  document.body.append(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  return { el: wrap, close };
}

export function confirmBox(title, message, okLabel = 'Confirm', danger = false) {
  return new Promise((resolve) => {
    const m = modal(title, `<p class="muted">${esc(message)}</p>
      <div class="modal-actions"><button class="secondary" data-close>Cancel</button>
      <button class="${danger ? 'danger' : 'primary'}" id="cb-ok">${esc(okLabel)}</button></div>`);
    m.el.addEventListener('click', (e) => { if (e.target.closest('[data-close]') || e.target === m.el) resolve(false); });
    $('#cb-ok', m.el).onclick = () => { m.close(); resolve(true); };
  });
}

export function promptBox(title, label, { placeholder = '', okLabel = 'Submit', required = false } = {}) {
  return new Promise((resolve) => {
    const m = modal(title, `<label class="field">${esc(label)}<textarea id="pb-text" rows="4" placeholder="${esc(placeholder)}"></textarea></label>
      <div class="modal-actions"><button class="secondary" data-close>Cancel</button><button class="primary" id="pb-ok">${esc(okLabel)}</button></div>`);
    m.el.addEventListener('click', (e) => { if (e.target.closest('[data-close]') || e.target === m.el) resolve(null); });
    $('#pb-ok', m.el).onclick = () => {
      const v = $('#pb-text', m.el).value.trim();
      if (required && !v) return toast('Please fill this in.', 'err');
      m.close(); resolve(v);
    };
  });
}

// Wraps an async button handler: disables the button and shows errors as toasts.
export function busy(btn, fn) {
  return async (...args) => {
    if (btn.disabled) return;
    const old = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = 'Please wait…';
    try { await fn(...args); }
    catch (e) { console.error(e); toast(e.message || 'Something went wrong.', 'err'); }
    finally { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = old; } }
  };
}

export const emptyState = (icon, title, text) =>
  `<div class="empty"><div class="empty-icon">${icon}</div><h3>${esc(title)}</h3><p>${esc(text)}</p></div>`;
