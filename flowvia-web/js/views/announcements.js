// Announcements: deans / office heads post → campus administrator approves → published.
// Campus administrator (and super admin) posts are published right away.
import { sb, check } from '../supabase.js';
import { state, isSuper, isCampusAdmin, canAnnounce } from '../state.js';
import { esc, $, $$, shortDate, longDate, snippet, toast, busy, modal, confirmBox, promptBox, emptyState, roleLabel } from '../util.js';
import { setPage, updateNav } from '../../app.js';

const SELECT = 'id, title, body, status, created_at, published_at, rejection_reason, created_by, letter_id, author:profiles!announcements_created_by_fkey(full_name, role), office:offices(name)';

export async function renderAnnouncements(query = new URLSearchParams()) {
  const reviewer = isCampusAdmin() || isSuper();
  const tabs = [['published', 'Published']];
  if (canAnnounce()) tabs.push(['mine', 'My announcements']);
  if (reviewer) tabs.push(['review', 'For approval']);
  let tab = query.has('review') && reviewer ? 'review' : 'published';

  setPage('Announcements', canAnnounce() ? `<button class="primary" id="new-ann">＋ New announcement</button>` : '');
  if ($('#new-ann')) $('#new-ann').onclick = () => openAnnouncementForm({ onSaved: () => { tab = 'mine'; load(); } });

  $('#view').innerHTML = `<div class="panel" id="ann-page">
    <div class="tabs">${tabs.map(([k, l]) => `<button class="tab" data-tab="${k}">${l}<b id="cnt-${k}"></b></button>`).join('')}</div>
    <div id="ann-list"><div class="loading">Loading…</div></div></div>`;

  async function load() {
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    let q = sb.from('announcements').select(SELECT);
    if (tab === 'published') q = q.eq('status', 'approved').order('published_at', { ascending: false });
    if (tab === 'mine') q = q.eq('created_by', state.profile.id).order('created_at', { ascending: false });
    if (tab === 'review') q = q.eq('status', 'pending').order('created_at', { ascending: true });
    const rows = check(await q.limit(200));
    if (reviewer) $('#cnt-review').textContent = state.stats.pending_announcements ? ` ${state.stats.pending_announcements}` : '';

    const empty = { published: ['◈', 'No announcements yet', 'Approved announcements will appear here.'],
      mine: ['✎', 'You have not posted anything', 'Use “New announcement” to post one.'],
      review: ['✓', 'Nothing to approve', 'Announcements from deans and office heads will wait here for you.'] }[tab];
    $('#ann-list').innerHTML = rows.length ? rows.map((a) => card(a, tab)).join('') : emptyState(...empty);
  }

  $('#ann-page').addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tab) { tab = b.dataset.tab; return load(); }
    const id = b.dataset.id;
    if (b.dataset.act === 'approve') await busy(b, async () => {
      check(await sb.rpc('review_announcement', { p_id: id, p_approve: true }));
      toast('Announcement published.'); await updateNav(); await load();
    })();
    if (b.dataset.act === 'reject') await busy(b, async () => {
      const reason = await promptBox('Return announcement', 'Reason (the author will see this)', { okLabel: 'Return', required: true });
      if (!reason) return;
      check(await sb.rpc('review_announcement', { p_id: id, p_approve: false, p_reason: reason }));
      toast('Announcement returned.'); await updateNav(); await load();
    })();
    if (b.dataset.act === 'delete') await busy(b, async () => {
      if (!(await confirmBox('Delete announcement?', 'This cannot be undone.', 'Delete', true))) return;
      check(await sb.from('announcements').delete().eq('id', id));
      toast('Deleted.'); await load();
    })();
    if (b.dataset.act === 'edit') {
      const a = check(await sb.from('announcements').select(SELECT).eq('id', id).single());
      openAnnouncementForm({ existing: a, onSaved: load });
    }
    if (b.dataset.act === 'read') {
      const a = check(await sb.from('announcements').select(SELECT).eq('id', id).single());
      modal(a.title, `<p class="muted small">${esc(a.office?.name ?? '')} · ${esc(a.author?.full_name ?? '')} · ${esc(longDate(a.published_at || a.created_at))}</p>
        <div class="ann-full">${esc(a.body).replace(/\n/g, '<br>')}</div>`, { wide: true });
    }
  });

  await load();
}

function card(a, tab) {
  const tag = { approved: ['published', 'PUBLISHED'], pending: ['pending', 'WAITING FOR CAMPUS ADMINISTRATOR'], rejected: ['rejected', 'RETURNED'] }[a.status];
  const mine = a.created_by === state.profile.id;
  const canDelete = isSuper() || (isCampusAdmin()) || (mine && a.status !== 'approved');
  return `<article class="announcement big">
    <span class="tag ${tag[0]}">${tag[1]}</span>
    <h3>${esc(a.title)}</h3>
    <p>${esc(snippet(a.body, 260))}</p>
    ${a.status === 'rejected' && a.rejection_reason ? `<div class="notice err small">Reason: ${esc(a.rejection_reason)}</div>` : ''}
    <small>${esc(a.office?.name ?? '')} · ${esc(a.author?.full_name ?? '')} (${esc(roleLabel(a.author?.role))}) · ${esc(shortDate(a.published_at || a.created_at))}</small>
    <div class="card-actions">
      <button class="text-button small" data-act="read" data-id="${a.id}">Read</button>
      ${tab === 'review' ? `<button class="danger-outline small" data-act="reject" data-id="${a.id}">Return</button>
        <button class="primary small" data-act="approve" data-id="${a.id}">Approve and publish</button>` : ''}
      ${mine && a.status !== 'approved' ? `<button class="text-button small" data-act="edit" data-id="${a.id}">Edit</button>` : ''}
      ${canDelete && tab !== 'review' ? `<button class="text-button small danger-text" data-act="delete" data-id="${a.id}">Delete</button>` : ''}
    </div></article>`;
}

// New or edit form. `letter` pre-fills an announcement about a sent letter.
export function openAnnouncementForm({ letter = null, existing = null, onSaved = () => {} } = {}) {
  const direct = isCampusAdmin() || isSuper();
  const title = existing?.title ?? (letter ? letter.subject : '');
  const body = existing?.body ?? (letter
    ? `${letter.reference_number ? `Ref. No. ${letter.reference_number}\n\n` : ''}${snippet(letter.body_html, 1200)}` : '');
  const m = modal(existing ? 'Edit announcement' : 'New announcement', `
    ${direct ? '<div class="notice ok small">As Campus Administrator, your announcement is published immediately.</div>'
             : '<div class="notice warn small">Your announcement will be published only after the Campus Administrator approves it.</div>'}
    ${letter ? `<p class="muted small">About the letter: <b>${esc(letter.subject)}</b></p>` : ''}
    <label class="field">Title<input id="an-title" value="${esc(title)}" maxlength="150"></label>
    <label class="field">Announcement<textarea id="an-body" rows="9">${esc(body)}</textarea></label>
    <div class="modal-actions"><button class="secondary" data-close>Cancel</button>
    <button class="primary" id="an-save">${existing ? 'Save and resubmit' : direct ? 'Publish' : 'Submit for approval'}</button></div>`, { wide: true });

  $('#an-save', m.el).onclick = busy($('#an-save', m.el), async () => {
    const t = $('#an-title', m.el).value.trim(), b = $('#an-body', m.el).value.trim();
    if (!t || !b) throw new Error('Please fill in the title and the announcement.');
    if (existing) {
      check(await sb.from('announcements').update({ title: t, body: b, status: 'pending', rejection_reason: null }).eq('id', existing.id));
      toast('Announcement resubmitted for approval.');
    } else {
      check(await sb.from('announcements').insert({ title: t, body: b, letter_id: letter?.id ?? null, created_by: state.profile.id }));
      toast(direct ? 'Announcement published.' : 'Sent to the Campus Administrator for approval.');
    }
    m.close(); await updateNav(); onSaved();
  });
}
