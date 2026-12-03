// Gmail-style mailbox (inbox / sent / drafts / for approval) and the letter reader.
import { sb, check } from '../supabase.js';
import { state, isHead, canAnnounce, officeName } from '../state.js';
import { esc, $, $$, shortDate, longDate, snippet, clean, toast, busy, emptyState, promptBox, confirmBox } from '../util.js';
import { setPage, updateNav } from '../../app.js';
import { UNIVERSITY_NAME } from '../../config.js';
import { openAnnouncementForm } from './announcements.js';

const TITLES = { inbox: 'Inbox', sent: 'Sent', drafts: 'Drafts', approvals: 'For approval' };
const STATUS_LABEL = { draft: 'Draft', pending_approval: 'Waiting for approval', rejected: 'Returned', sent: 'Sent' };

// ---------- data ----------
export async function fetchInbox() {
  const rows = check(await sb.from('letter_recipients')
    .select('letter_id, letters(id, subject, reference_number, body_html, is_important, sent_at, sender_office_id, letter_user_state(is_read, is_starred))')
    .eq('recipient_office_id', state.profile.office_id)
    .limit(500));
  return rows.filter((r) => r.letters).map((r) => {
    const l = r.letters, s = l.letter_user_state?.[0];
    return {
      id: l.id, subject: l.subject, ref: l.reference_number, important: l.is_important,
      date: l.sent_at, who: officeName(l.sender_office_id), text: snippet(l.body_html),
      read: !!s?.is_read, starred: !!s?.is_starred,
    };
  }).sort((a, b) => new Date(b.date) - new Date(a.date));
}

async function fetchOwn(kind) {
  let q = sb.from('letters')
    .select('id, subject, reference_number, body_html, is_important, status, sent_at, updated_at, to_office_ids, rejection_reason, author:profiles!letters_created_by_fkey(full_name), letter_recipients(recipient_office_id, first_opened_at), letter_user_state(is_starred)')
    .eq('sender_office_id', state.profile.office_id)
    .limit(500);
  if (kind === 'sent') q = q.eq('status', 'sent').order('sent_at', { ascending: false });
  if (kind === 'drafts') q = q.in('status', ['draft', 'rejected', 'pending_approval']).order('updated_at', { ascending: false });
  if (kind === 'approvals') q = q.eq('status', 'pending_approval').order('updated_at', { ascending: true });
  return check(await q).map((l) => {
    const rec = l.letter_recipients ?? [];
    const toIds = kind === 'sent' ? rec.map((r) => r.recipient_office_id) : l.to_office_ids;
    return {
      id: l.id, subject: l.subject, ref: l.reference_number, important: l.is_important,
      status: l.status, reason: l.rejection_reason,
      date: kind === 'sent' ? l.sent_at : l.updated_at,
      who: 'To: ' + (toIds.length ? toIds.map(officeName).join(', ') : '(no recipient yet)'),
      author: l.author?.full_name, text: snippet(l.body_html),
      read: true, starred: !!l.letter_user_state?.[0]?.is_starred,
      seen: rec.filter((r) => r.first_opened_at).length, total: rec.length,
    };
  });
}

// ---------- one row in the list ----------
export function letterRow(r, kind, { compact = false } = {}) {
  const open = kind === 'drafts' && r.status !== 'pending_approval' ? `#/compose/${r.id}` : `#/${kind}/${r.id}`;
  const chips = [];
  if (r.important) chips.push('<span class="label">IMPORTANT</span>');
  if (kind === 'drafts') chips.push(`<span class="chip ${r.status}">${STATUS_LABEL[r.status]}</span>`);
  if (kind === 'sent' && r.total) chips.push(`<span class="chip ${r.seen === r.total ? 'seen' : ''}">${r.seen === r.total ? '✓✓ Seen by all' : `Seen ${r.seen}/${r.total}`}</span>`);
  if ((kind === 'drafts' || kind === 'approvals') && r.author) chips.push(`<span class="chip">by ${esc(r.author)}</span>`);
  return `<article class="letter ${r.read ? '' : 'unread'}" data-id="${r.id}">
    ${compact ? '' : `<input type="checkbox" class="sel" data-id="${r.id}" aria-label="Select letter">
    <button class="star ${r.starred ? 'on' : ''}" data-star="${r.id}" aria-label="Star">${r.starred ? '★' : '☆'}</button>`}
    <span class="letter-dot ${r.read ? 'off' : ''}"></span>
    <div class="letter-body" data-open="${open}">
      <div class="letter-line"><h3>${esc(r.who)}</h3><time>${esc(shortDate(r.date))}</time></div>
      <p class="subj">${esc(r.subject)}${r.ref ? ` <span class="ref">· ${esc(r.ref)}</span>` : ''}</p>
      <p class="snip">${esc(r.text) || '<em>(empty letter)</em>'}</p>
      ${chips.length ? `<div class="chips">${chips.join('')}</div>` : ''}
    </div>
    ${kind === 'inbox' && !compact ? `<button class="row-action" data-toggle-read="${r.id}" title="${r.read ? 'Mark as unread' : 'Mark as read'}">${r.read ? '✉' : '✓'}</button>` : ''}
  </article>`;
}

// ---------- mailbox ----------
export async function renderMailbox(kind, query = new URLSearchParams()) {
  setPage(TITLES[kind], `<a class="primary" href="#/compose">＋ Compose letter</a>`);
  if (kind === 'approvals' && !isHead()) { $('#view').innerHTML = emptyState('✓', 'Not available', 'Only office heads approve letters.'); return; }

  const ui = { filter: query.has('unread') ? 'unread' : query.has('starred') ? 'starred' : 'all', search: '' };
  let rows = [];

  $('#view').innerHTML = `
  <div class="panel mail-panel" id="mailbox">
    <div class="mail-toolbar">
      <input type="checkbox" id="sel-all" aria-label="Select all">
      ${kind === 'inbox' ? `<button class="tool" id="mk-read">Mark as read</button><button class="tool" id="mk-unread">Mark as unread</button>` : ''}
      <button class="tool" id="refresh" title="Refresh">⟳</button>
      <div class="search"><span>⌕</span><input id="search" placeholder="Search subject, office or reference no."></div>
      ${kind === 'inbox' || kind === 'sent' ? `<div class="filters">
        <button class="filter" data-f="all">All</button>
        ${kind === 'inbox' ? '<button class="filter" data-f="unread">Unread</button>' : ''}
        <button class="filter" data-f="starred">Starred</button>
        <button class="filter" data-f="important">Important</button></div>` : ''}
    </div>
    ${kind === 'approvals' ? '<p class="hint">Letters prepared by your secretary or bookkeeper. Open one to approve and send it, or return it with a note.</p>' : ''}
    <div id="list" class="letter-list"><div class="loading">Loading…</div></div>
    <div class="list-foot muted small" id="list-foot"></div>
  </div>`;

  const draw = () => {
    const term = ui.search.toLowerCase();
    const shown = rows.filter((r) =>
      (ui.filter === 'all' || (ui.filter === 'unread' && !r.read) || (ui.filter === 'starred' && r.starred) || (ui.filter === 'important' && r.important))
      && (!term || [r.subject, r.who, r.ref, r.text, r.author].some((v) => String(v ?? '').toLowerCase().includes(term))));
    $$('.filter').forEach((b) => b.classList.toggle('active', b.dataset.f === ui.filter));
    const empty = {
      inbox: ['▣', ui.filter === 'unread' ? 'No unread letters' : 'No letters here', 'Letters sent to your office will appear here.'],
      sent: ['➤', 'Nothing sent yet', 'Letters your office sends will appear here.'],
      drafts: ['□', 'No drafts', 'Letters you are still writing are saved here automatically.'],
      approvals: ['✓', 'Nothing to approve', 'You are all caught up.'],
    }[kind];
    $('#list').innerHTML = shown.length ? shown.map((r) => letterRow(r, kind)).join('') : emptyState(...empty);
    const unread = rows.filter((r) => !r.read).length;
    $('#list-foot').textContent = `${shown.length} of ${rows.length} letter${rows.length === 1 ? '' : 's'}` + (kind === 'inbox' ? ` · ${unread} unread` : '');
    $('#sel-all').checked = false;
  };

  const load = async () => {
    rows = kind === 'inbox' ? await fetchInbox() : await fetchOwn(kind);
    draw();
  };

  const selected = () => $$('.sel:checked').map((c) => c.dataset.id);
  const setRead = async (ids, read) => {
    if (!ids.length) return toast('Select at least one letter.', 'err');
    await Promise.all(ids.map((id) => sb.rpc('set_letter_state', { p_letter: id, p_read: read })));
    rows.forEach((r) => { if (ids.includes(r.id)) r.read = read; });
    draw(); updateNav();
  };

  $('#mailbox').addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-open]')) { location.hash = t.closest('[data-open]').dataset.open; return; }
    if (t.dataset.star) {
      const r = rows.find((x) => x.id === t.dataset.star);
      r.starred = !r.starred; draw();
      await sb.rpc('set_letter_state', { p_letter: r.id, p_starred: r.starred });
    }
    if (t.dataset.toggleRead) {
      const r = rows.find((x) => x.id === t.dataset.toggleRead);
      await setRead([r.id], !r.read);
    }
    if (t.dataset.f) { ui.filter = t.dataset.f; draw(); }
  });
  $('#sel-all').onchange = (e) => $$('.sel').forEach((c) => (c.checked = e.target.checked));
  $('#search').oninput = (e) => { ui.search = e.target.value; draw(); };
  $('#refresh').onclick = busy($('#refresh'), load);
  if ($('#mk-read')) $('#mk-read').onclick = () => setRead(selected(), true);
  if ($('#mk-unread')) $('#mk-unread').onclick = () => setRead(selected(), false);

  await load();
}

// ---------- paper (shared by reader and editor) ----------
export function letterheadHtml(officeId) {
  const office = state.offices.find((o) => o.id === officeId);
  return `<div class="letterhead">
    <div class="seal">${esc((office?.code || 'F').slice(0, 4))}</div>
    <div><p class="lh-small">Republic of the Philippines</p>
    <p class="lh-uni">${esc(UNIVERSITY_NAME)}</p>
    <p class="lh-office">${esc(office?.name ?? '')}</p>
    ${office?.email ? `<p class="lh-small">${esc(office.email)}</p>` : ''}</div></div>`;
}

// ---------- reading a letter ----------
export async function renderLetter(id, from) {
  const l = check(await sb.from('letters')
    .select('*, author:profiles!letters_created_by_fkey(full_name), letter_recipients(recipient_office_id, first_opened_at), letter_user_state(is_read, is_starred)')
    .eq('id', id).maybeSingle());
  if (!l) { $('#view').innerHTML = emptyState('✉', 'Letter not found', 'It may have been deleted, or it was not sent to your office.'); return; }

  const myOffice = state.profile.office_id;
  const iAmSender = l.sender_office_id === myOffice;
  const iAmRecipient = (l.letter_recipients ?? []).some((r) => r.recipient_office_id === myOffice);
  const st = l.letter_user_state?.[0] ?? {};
  let starred = !!st.is_starred;

  // opening a received letter marks it as read
  if (iAmRecipient && !st.is_read) {
    await sb.rpc('set_letter_state', { p_letter: id, p_read: true });
    updateNav();
  }

  const canReview = iAmSender && l.status === 'pending_approval' && isHead();
  const recipients = l.status === 'sent'
    ? (l.letter_recipients ?? []).map((r) => ({ name: officeName(r.recipient_office_id), seen: r.first_opened_at }))
    : l.to_office_ids.map((oid) => ({ name: officeName(oid), seen: null }));

  setPage(l.subject, `<a class="secondary" href="#/${from}">← Back</a>`);
  $('#view').innerHTML = `
  <div class="reader-actions">
    ${iAmRecipient ? `<button class="tool" id="act-unread">✉ Mark as unread</button>` : ''}
    <button class="tool" id="act-star">${starred ? '★ Starred' : '☆ Star'}</button>
    ${iAmRecipient ? `<a class="tool" href="#/compose?reply=${l.id}">↩ Reply</a>` : ''}
    ${l.status === 'sent' ? `<a class="tool" href="#/compose?forward=${l.id}">↪ Forward</a>` : ''}
    ${canAnnounce() && l.status === 'sent' ? `<button class="tool" id="act-announce">◈ Announce this letter</button>` : ''}
    <button class="tool" id="act-print">⎙ Print / Save as PDF</button>
    ${canReview ? `<span class="spacer"></span>
      <a class="secondary" href="#/compose/${l.id}">Edit</a>
      <button class="danger-outline" id="act-reject">Return with note</button>
      <button class="primary" id="act-approve">Approve and send</button>` : ''}
  </div>
  ${l.status === 'pending_approval' ? `<div class="notice warn">Waiting for approval from the head of office. Prepared by ${esc(l.author?.full_name ?? 'staff')}.</div>` : ''}
  ${l.status === 'rejected' ? `<div class="notice err"><b>Returned:</b> ${esc(l.rejection_reason || 'No note given.')}</div>` : ''}
  <div class="reader-grid">
    <div class="paper-scroll"><div class="paper" id="paper">
      ${letterheadHtml(l.sender_office_id)}
      <div class="paper-meta">
        ${l.reference_number ? `<p><b>Ref. No.:</b> ${esc(l.reference_number)}</p>` : ''}
        <p>${esc(new Date(l.sent_at || l.updated_at).toLocaleDateString([], { dateStyle: 'long' }))}</p>
      </div>
      <div class="ql-snow"><div class="ql-editor paper-body">${clean(l.body_html)}</div></div>
    </div></div>
    <aside class="panel pad details">
      <h3>Details</h3>
      <dl>
        <dt>From</dt><dd>${esc(officeName(l.sender_office_id))}${iAmSender && l.author ? `<br><small class="muted">Prepared by ${esc(l.author.full_name)}</small>` : ''}</dd>
        <dt>Subject</dt><dd>${esc(l.subject)}</dd>
        ${l.reference_number ? `<dt>Reference no.</dt><dd>${esc(l.reference_number)}</dd>` : ''}
        <dt>${l.status === 'sent' ? 'Sent' : 'Last edited'}</dt><dd>${esc(longDate(l.sent_at || l.updated_at))}</dd>
        <dt>To</dt><dd><ul class="rcpt">${recipients.map((r) => `<li>${esc(r.name)}${iAmSender && l.status === 'sent'
          ? ` <span class="chip ${r.seen ? 'seen' : ''}">${r.seen ? 'Seen ' + esc(shortDate(r.seen)) : 'Delivered'}</span>` : ''}</li>`).join('')}</ul></dd>
      </dl>
    </aside>
  </div>`;

  $('#act-print').onclick = () => window.print();
  $('#act-star').onclick = async () => {
    starred = !starred;
    $('#act-star').textContent = starred ? '★ Starred' : '☆ Star';
    await sb.rpc('set_letter_state', { p_letter: id, p_starred: starred });
  };
  if ($('#act-unread')) $('#act-unread').onclick = async () => {
    await sb.rpc('set_letter_state', { p_letter: id, p_read: false });
    toast('Marked as unread'); location.hash = `#/${from}`;
  };
  if ($('#act-announce')) $('#act-announce').onclick = () =>
    openAnnouncementForm({ letter: l, onSaved: () => toast('Announcement saved.') });
  if (canReview) {
    $('#act-approve').onclick = busy($('#act-approve'), async () => {
      if (!(await confirmBox('Approve and send?', `This letter will be delivered to: ${recipients.map((r) => r.name).join(', ')}.`, 'Approve and send'))) return;
      check(await sb.rpc('review_letter', { p_letter: id, p_approve: true }));
      toast('Letter approved and sent.'); location.hash = '#/approvals';
    });
    $('#act-reject').onclick = busy($('#act-reject'), async () => {
      const reason = await promptBox('Return letter', 'Tell the writer what to change', { okLabel: 'Return letter', required: true });
      if (!reason) return;
      check(await sb.rpc('review_letter', { p_letter: id, p_approve: false, p_reason: reason }));
      toast('Letter returned to the writer.'); location.hash = '#/approvals';
    });
  }
}
