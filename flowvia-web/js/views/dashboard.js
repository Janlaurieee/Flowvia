import { sb, check } from '../supabase.js';
import { state, hasOffice, isHead, isCampusAdmin, isSuper, canAnnounce } from '../state.js';
import { esc, $, shortDate, snippet, emptyState } from '../util.js';
import { setPage } from '../../app.js';
import { fetchInbox, letterRow } from './mail.js';
import { openAnnouncementForm } from './announcements.js';

export async function renderDashboard() {
  const first = state.profile.full_name.split(' ')[0];
  setPage(`Good ${greeting()}, ${first}`,
    hasOffice() ? `<a class="primary" href="#/compose">＋ Compose letter</a>` : '');
  const s = state.stats;

  const cards = [];
  if (hasOffice()) {
    cards.push(stat('Unread letters', s.unread, s.unread ? 'Waiting in your inbox' : 'All caught up', s.unread ? 'blue' : 'green', '#/inbox?unread'));
    cards.push(stat('Received this month', s.received_month, 'Letters to your office', 'muted', '#/inbox'));
    cards.push(stat('Sent this month', s.sent_month, 'Letters from your office', 'muted', '#/sent'));
  }
  if (isHead()) cards.push(stat('Letters for approval', s.pending_letters, s.pending_letters ? 'Needs your review' : 'Nothing pending', s.pending_letters ? 'orange' : 'green', '#/approvals'));
  if (isCampusAdmin() || isSuper()) cards.push(stat('Announcements to approve', s.pending_announcements, s.pending_announcements ? 'Waiting for you' : 'Nothing pending', s.pending_announcements ? 'orange' : 'green', '#/announcements?review'));
  if (isSuper()) {
    const users = (await sb.from('profiles').select('id', { count: 'exact', head: true })).count ?? 0;
    cards.push(stat('User accounts', users, 'Across all offices', 'muted', '#/users'));
    cards.push(stat('Offices', state.offices.length, 'Registered offices', 'muted', '#/offices'));
  }

  $('#view').innerHTML = `
    <div class="stats">${cards.join('')}</div>
    <div class="content-grid">
      ${hasOffice() ? `<div class="panel mail-panel">
        <div class="panel-heading"><div><h2>Recent letters</h2><p>Latest letters received by your office</p></div>
        <a class="text-button" href="#/inbox">Open inbox</a></div>
        <div id="dash-letters" class="letter-list"><div class="loading">Loading…</div></div></div>` : ''}
      <div class="panel announcement-panel">
        <div class="panel-heading"><div><h2>Announcements</h2><p>Published campus updates</p></div>
        <div class="row-gap">${canAnnounce() ? `<button class="text-button" id="dash-new-ann">＋ New</button>` : ''}
        <a class="text-button" href="#/announcements">View all</a></div></div>
        <div id="dash-ann"><div class="loading">Loading…</div></div></div>
    </div>`;

  if ($('#dash-new-ann')) $('#dash-new-ann').onclick = () => openAnnouncementForm({ onSaved: renderDashboard });

  const ann = check(await sb.from('announcements')
    .select('id, title, body, published_at, author:profiles!announcements_created_by_fkey(full_name), office:offices(name)')
    .eq('status', 'approved').order('published_at', { ascending: false }).limit(6));
  $('#dash-ann').innerHTML = ann.length ? ann.map((a) => `
    <article class="announcement"><span class="tag published">PUBLISHED</span>
      <h3>${esc(a.title)}</h3><p>${esc(snippet(a.body, 140))}</p>
      <small>${esc(a.office?.name ?? a.author?.full_name ?? '')} · ${esc(shortDate(a.published_at))}</small></article>`).join('')
    : emptyState('◈', 'No announcements yet', 'Published announcements will show here.');

  if (hasOffice()) {
    const rows = (await fetchInbox()).slice(0, 6);
    const box = $('#dash-letters');
    box.innerHTML = rows.length ? rows.map((r) => letterRow(r, 'inbox', { compact: true })).join('')
      : emptyState('▣', 'Your inbox is empty', 'Letters sent to your office will appear here.');
    box.querySelectorAll('[data-open]').forEach((el) => el.onclick = () => (location.hash = el.dataset.open));
  }
}

function stat(label, value, note, tone, href) {
  return `<a class="stat" href="${href}"><small>${esc(label)}</small><strong>${Number(value) || 0}</strong><span class="${tone}">${esc(note)}</span></a>`;
}
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
}
