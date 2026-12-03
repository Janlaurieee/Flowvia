// Flowvia web app — entry point: sign-in flow, layout and page routing.
import { sb } from './js/supabase.js';
import { state, loadProfile, refreshStats, isSuper, isHead, isCampusAdmin, hasOffice, canManageStaff } from './js/state.js';
import { esc, $, $$, roleLabel, initials, toast } from './js/util.js';
import { renderLogin, renderChangePassword } from './js/views/auth.js';
import { renderDashboard } from './js/views/dashboard.js';
import { renderMailbox, renderLetter } from './js/views/mail.js';
import { renderEditor } from './js/views/editor.js';
import { renderAnnouncements } from './js/views/announcements.js';
import { renderUsers } from './js/views/users.js';
import { renderOffices } from './js/views/offices.js';
import { renderSettings } from './js/views/settings.js';

const app = document.getElementById('app');
let realtime = null;

// ---------- sign-in flow ----------
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return renderLogin(app, boot);

  let profile;
  try { profile = await loadProfile(); } catch (e) { console.error(e); }
  if (!profile) {
    await sb.auth.signOut();
    return renderLogin(app, boot, 'This email is not registered in Flowvia. Ask the Super Administrator to add your office account.');
  }
  if (!profile.is_active) {
    await sb.auth.signOut();
    return renderLogin(app, boot, 'Your account has been deactivated. Please contact your administrator.');
  }
  if (profile.must_change_password) return renderChangePassword(app, boot);

  renderShell();
  startRealtime();
  if (!location.hash || location.hash === '#/') location.hash = '#/dashboard';
  else route();
}

export async function signOut() {
  if (realtime) { sb.removeChannel(realtime); realtime = null; }
  state.profile = null;
  await sb.auth.signOut();
  location.hash = '';
  boot();
}

// ---------- layout ----------
function navItems() {
  const items = [{ path: 'dashboard', icon: '⌂', label: 'Dashboard' }];
  if (hasOffice()) {
    items.push(
      { path: 'inbox', icon: '▣', label: 'Inbox', badge: 'unread' },
      { path: 'sent', icon: '➤', label: 'Sent' },
      { path: 'drafts', icon: '□', label: 'Drafts' },
    );
    if (isHead()) items.push({ path: 'approvals', icon: '✓', label: 'For approval', badge: 'pending_letters', warn: true });
  }
  items.push({ path: 'announcements', icon: '◈', label: 'Announcements',
    badge: (isCampusAdmin() || isSuper()) ? 'pending_announcements' : null, warn: true });
  if (canManageStaff()) items.push({ path: 'users', icon: '☺', label: isSuper() ? 'User accounts' : 'My staff' });
  if (isSuper()) items.push({ path: 'offices', icon: '▦', label: 'Campuses & offices' });
  return items;
}

function renderShell() {
  const p = state.profile;
  app.innerHTML = `
  <div class="layout">
    <aside class="sidebar" id="sidebar">
      <div class="brand"><span class="brand-mark">F</span><span>Flowvia</span></div>
      <div class="profile"><div class="avatar">${esc(initials(p.full_name))}</div>
        <div><strong>${esc(p.full_name)}</strong><small>${esc(roleLabel(p.role))}</small></div></div>
      ${hasOffice() ? `<button class="compose-cta" id="nav-compose">＋ Compose letter</button>` : ''}
      <nav id="nav"></nav>
      <div class="sidebar-bottom">
        <a class="nav-item" href="#/settings" data-path="settings"><span>⚙</span> Settings</a>
        <button class="nav-item" id="sign-out"><span>↪</span> Sign out</button>
      </div>
    </aside>
    <div class="sidebar-scrim" id="scrim"></div>
    <main class="main">
      <header class="topbar">
        <button class="icon-button menu-btn" id="menu-btn" aria-label="Menu">☰</button>
        <div><p class="eyebrow">${esc(state.office?.name ?? (isSuper() ? 'SYSTEM ADMINISTRATION' : ''))}</p>
        <h1 id="page-title"></h1></div>
        <div class="top-actions" id="top-actions"></div>
      </header>
      <div id="view"></div>
    </main>
  </div>`;
  $('#sign-out').onclick = signOut;
  if ($('#nav-compose')) $('#nav-compose').onclick = () => (location.hash = '#/compose');
  const sidebar = $('#sidebar');
  $('#menu-btn').onclick = () => sidebar.classList.toggle('open');
  $('#scrim').onclick = () => sidebar.classList.remove('open');
  updateNav();
}

export async function updateNav() {
  await refreshStats();
  const nav = $('#nav');
  if (!nav) return;
  const current = currentRoute().name;
  nav.innerHTML = navItems().map((i) => {
    const n = i.badge ? state.stats[i.badge] : 0;
    return `<a class="nav-item ${current === i.path ? 'active' : ''}" href="#/${i.path}" data-path="${i.path}">
      <span>${i.icon}</span> ${esc(i.label)} ${n ? `<b class="${i.warn ? 'orange' : ''}">${n}</b>` : ''}</a>`;
  }).join('');
  $$('.sidebar-bottom .nav-item[data-path]').forEach((a) => a.classList.toggle('active', a.dataset.path === current));
  document.title = (state.stats.unread ? `(${state.stats.unread}) ` : '') + 'Flowvia';
}

export function setPage(title, actionsHtml = '') {
  $('#page-title').textContent = title;
  $('#top-actions').innerHTML = actionsHtml;
}

// ---------- realtime: new letters & announcements ----------
function startRealtime() {
  if (realtime) sb.removeChannel(realtime);
  realtime = sb.channel('flowvia-live');
  if (state.profile.office_id) {
    realtime.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'letter_recipients',
      filter: `recipient_office_id=eq.${state.profile.office_id}` }, () => {
      toast('📩 New letter received');
      updateNav();
      const r = currentRoute();
      if (['inbox', 'dashboard'].includes(r.name) && !r.id) route();
    });
  }
  realtime.on('postgres_changes', { event: '*', schema: 'public', table: 'announcements' }, () => updateNav());
  realtime.subscribe();
}

// ---------- router ----------
const routes = {
  dashboard: () => renderDashboard(),
  inbox: (id, q) => (id ? renderLetter(id, 'inbox') : renderMailbox('inbox', q)),
  sent: (id, q) => (id ? renderLetter(id, 'sent') : renderMailbox('sent', q)),
  drafts: (id, q) => (id ? renderLetter(id, 'drafts') : renderMailbox('drafts', q)),
  approvals: (id, q) => (id ? renderLetter(id, 'approvals') : renderMailbox('approvals', q)),
  compose: (id, q) => renderEditor(id, q),
  announcements: (id, q) => renderAnnouncements(q),
  users: () => renderUsers(),
  offices: () => renderOffices(),
  settings: () => renderSettings(),
};

// "#/inbox/abc?unread" → { name: 'inbox', id: 'abc', query: URLSearchParams('unread') }
export function currentRoute() {
  const [path, query = ''] = location.hash.replace(/^#/, '').split('?');
  const [, name = 'dashboard', id] = path.split('/');
  return { name: name || 'dashboard', id: id ? decodeURIComponent(id) : null, query: new URLSearchParams(query) };
}

export async function route() {
  if (!state.profile || !$('#view')) return;
  const { name, id, query } = currentRoute();
  const fn = routes[name] ?? routes.dashboard;
  $('#sidebar')?.classList.remove('open');
  $('#view').innerHTML = '<div class="loading">Loading…</div>';
  updateNav();
  try { await fn(id, query); }
  catch (e) {
    console.error(e);
    $('#view').innerHTML = `<div class="panel pad"><h2>Something went wrong</h2><p class="muted">${esc(e.message)}</p></div>`;
  }
}

window.addEventListener('hashchange', route);
sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT' && state.profile) { state.profile = null; boot(); } });
boot();
