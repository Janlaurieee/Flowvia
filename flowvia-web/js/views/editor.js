// Word-style letter editor: A4 page, letterhead, fonts, sizes, tables, autosave.
import { sb, check } from '../supabase.js';
import { state, isHead, officeName } from '../state.js';
import { esc, $, $$, toast, busy, confirmBox, clean, longDate } from '../util.js';
import { setPage, updateNav } from '../../app.js';
import { letterheadHtml } from './mail.js';

let current = null; // the open editor, so unsaved work is saved when you navigate away
window.addEventListener('hashchange', () => { if (current) { const c = current; current = null; c.flush(); } });

const FONTS = ['Times New Roman', 'Arial', 'Calibri', 'Cambria', 'Georgia', 'Bookman Old Style', 'Courier New'];
const SIZES = ['9pt', '10pt', '11pt', '12pt', '14pt', '16pt', '18pt', '20pt', '24pt', '28pt', '36pt'];
let quillReady = false;

function setupQuill() {
  if (quillReady) return;
  const Q = window.Quill;
  const Font = Q.import('attributors/style/font'); Font.whitelist = FONTS; Q.register(Font, true);
  const Size = Q.import('attributors/style/size'); Size.whitelist = SIZES; Q.register(Size, true);
  Q.register(Q.import('attributors/style/align'), true);
  Q.register(Q.import('attributors/style/color'), true);
  Q.register(Q.import('attributors/style/background'), true);
  quillReady = true;
}

const TEMPLATES = {
  letter: () => `<p>${new Date().toLocaleDateString([], { dateStyle: 'long' })}</p><p><br></p>
    <p><strong>[NAME OF RECIPIENT]</strong></p><p>[Position]</p><p>[Office / College]</p><p><br></p>
    <p>Dear Sir/Madam:</p><p><br></p>
    <p style="text-align: justify;">[Write the content of your letter here.]</p><p><br></p>
    <p>Thank you very much.</p><p><br></p><p>Respectfully yours,</p><p><br></p><p><br></p>
    <p><strong>${esc(state.profile.full_name.toUpperCase())}</strong></p><p>[Position]</p>`,
  memo: () => `<p style="text-align: center;"><strong>MEMORANDUM</strong></p><p><br></p>
    <p><strong>TO:</strong>&nbsp;&nbsp;&nbsp;&nbsp;[Recipients]</p>
    <p><strong>FROM:</strong>&nbsp;&nbsp;${esc(state.office?.name ?? '')}</p>
    <p><strong>SUBJECT:</strong>&nbsp;[Subject]</p>
    <p><strong>DATE:</strong>&nbsp;&nbsp;${new Date().toLocaleDateString([], { dateStyle: 'long' })}</p>
    <p>______________________________________________________________</p><p><br></p>
    <p style="text-align: justify;">[Write the memorandum here.]</p><p><br></p>
    <p>For your information and guidance.</p><p><br></p><p><br></p>
    <p><strong>${esc(state.profile.full_name.toUpperCase())}</strong></p><p>[Position]</p>`,
};

export async function renderEditor(id, query = new URLSearchParams()) {
  setupQuill();
  const officeId = state.profile.office_id;
  if (!officeId) { location.hash = '#/dashboard'; return; }

  // ----- load or prepare the letter -----
  let letter = { id: null, subject: '', reference_number: '', body_html: '', to_office_ids: [], is_important: false, status: 'draft' };
  if (id) {
    const l = check(await sb.from('letters').select('*').eq('id', id).maybeSingle());
    if (!l || l.sender_office_id !== officeId) { toast('Letter not found.', 'err'); location.hash = '#/drafts'; return; }
    const editable = ['draft', 'rejected'].includes(l.status) || (l.status === 'pending_approval' && isHead());
    if (!editable) { location.hash = `#/${l.status === 'sent' ? 'sent' : 'drafts'}/${l.id}`; return; }
    letter = l;
  } else if (query.get('reply') || query.get('forward')) {
    const srcId = query.get('reply') || query.get('forward');
    const src = check(await sb.from('letters').select('subject, sender_office_id, body_html, reference_number, sent_at').eq('id', srcId).maybeSingle());
    if (src && query.get('reply')) {
      letter.subject = /^re:/i.test(src.subject) ? src.subject : `Re: ${src.subject}`;
      letter.to_office_ids = src.sender_office_id !== officeId ? [src.sender_office_id] : [];
      letter.body_html = TEMPLATES.letter();
    } else if (src) {
      letter.subject = `Fwd: ${src.subject}`;
      letter.body_html = `<p>[Add a note for the receiving office]</p><p><br></p>
        <p>---------- Forwarded letter ----------</p>
        <p><strong>From:</strong> ${esc(officeName(src.sender_office_id))}</p>
        <p><strong>Date:</strong> ${esc(longDate(src.sent_at))}</p>
        <p><strong>Subject:</strong> ${esc(src.subject)}${src.reference_number ? ` (Ref. ${esc(src.reference_number)})` : ''}</p><p><br></p>${clean(src.body_html)}`;
    }
  }

  const head = isHead();
  setPage(letter.id ? 'Edit letter' : 'Compose letter', `<a class="secondary" href="#/drafts">Close</a>`);

  $('#view').innerHTML = `
  <div class="editor-wrap">
    ${letter.status === 'rejected' ? `<div class="notice err"><b>Returned by your head of office:</b> ${esc(letter.rejection_reason || 'No note given.')} — make the changes and submit again.</div>` : ''}
    ${letter.status === 'pending_approval' ? `<div class="notice warn">This letter is waiting for your approval. You can make corrections before sending it.</div>` : ''}
    <div class="panel compose-fields">
      <div class="field-row">
        <label>To</label>
        <div class="rcpt-picker" id="rcpt">
          <div class="rcpt-chips" id="rcpt-chips"></div>
          <input id="rcpt-input" placeholder="Type an office name…" autocomplete="off">
          <div class="rcpt-menu hidden" id="rcpt-menu"></div>
        </div>
        <button class="text-button small" id="rcpt-all" type="button">All offices</button>
      </div>
      <div class="field-row"><label for="f-subject">Subject</label><input id="f-subject" placeholder="Subject of the letter" value="${esc(letter.subject === '(No subject)' ? '' : letter.subject)}"></div>
      <div class="field-row"><label for="f-ref">Ref. No.</label><input id="f-ref" placeholder="e.g. ADMIN-2026-001" value="${esc(letter.reference_number ?? '')}">
        <label class="check"><input type="checkbox" id="f-important" ${letter.is_important ? 'checked' : ''}> Mark as important</label></div>
    </div>

    <div class="word-toolbar" id="toolbar">
      <span class="ql-formats">
        <button class="tb" id="tb-undo" title="Undo (Ctrl+Z)">↶</button><button class="tb" id="tb-redo" title="Redo (Ctrl+Y)">↷</button>
      </span>
      <span class="ql-formats">
        <select class="ql-font">${FONTS.map((f) => `<option value="${f}" ${f === 'Times New Roman' ? 'selected' : ''}>${f}</option>`).join('')}</select>
        <select class="ql-size">${SIZES.map((s) => `<option value="${s}" ${s === '12pt' ? 'selected' : ''}>${s}</option>`).join('')}</select>
      </span>
      <span class="ql-formats"><button class="ql-bold"></button><button class="ql-italic"></button><button class="ql-underline"></button><button class="ql-strike"></button></span>
      <span class="ql-formats"><select class="ql-color"></select><select class="ql-background"></select></span>
      <span class="ql-formats"><select class="ql-align"></select></span>
      <span class="ql-formats"><button class="ql-list" value="ordered"></button><button class="ql-list" value="bullet"></button>
        <button class="ql-indent" value="-1"></button><button class="ql-indent" value="+1"></button></span>
      <span class="ql-formats"><button class="ql-script" value="sub"></button><button class="ql-script" value="super"></button></span>
      <span class="ql-formats"><button class="ql-link"></button><button class="ql-image"></button><button class="ql-clean"></button></span>
      <span class="ql-formats">
        <button class="tb wide" id="tb-table" title="Insert table">▦ Table</button>
        <button class="tb wide" id="tb-row" title="Add row below">+ Row</button>
        <button class="tb wide" id="tb-col" title="Add column right">+ Column</button>
        <button class="tb wide" id="tb-deltable" title="Delete table">✕ Table</button>
      </span>
      <span class="ql-formats">
        <select id="tb-template" class="tb-select"><option value="">Templates…</option><option value="letter">Formal letter</option><option value="memo">Memorandum</option></select>
      </span>
    </div>

    <div class="paper-scroll"><div class="paper" id="paper">
      ${letterheadHtml(officeId)}
      <div class="paper-meta"><p id="meta-ref"></p></div>
      <div id="editor"></div>
    </div></div>

    <div class="compose-footer sticky">
      <span id="save-status" class="muted small">${letter.id ? 'Saved' : 'Not saved yet'}</span>
      <span id="word-count" class="muted small"></span>
      ${letter.id ? `<button class="danger-outline" id="btn-delete">Delete</button>` : ''}
      <button class="secondary" id="btn-print">⎙ Print</button>
      <button class="secondary" id="btn-save">Save draft</button>
      ${head ? `<button class="primary" id="btn-send">➤ Send letter</button>`
             : `<button class="primary" id="btn-submit">Submit for approval</button>`}
    </div>
  </div>`;

  // ----- editor -----
  const quill = new window.Quill('#editor', {
    theme: 'snow',
    modules: { toolbar: '#toolbar', table: true, history: { delay: 800, maxStack: 200 } },
    placeholder: 'Start writing your letter here, or choose a template from the toolbar…',
  });
  if (letter.body_html) quill.clipboard.dangerouslyPasteHTML(clean(letter.body_html));
  quill.history.clear();

  const table = quill.getModule('table');
  $('#tb-undo').onclick = () => quill.history.undo();
  $('#tb-redo').onclick = () => quill.history.redo();
  $('#tb-table').onclick = () => table.insertTable(3, 3);
  $('#tb-row').onclick = () => table.insertRowBelow();
  $('#tb-col').onclick = () => table.insertColumnRight();
  $('#tb-deltable').onclick = () => table.deleteTable();
  $('#tb-template').onchange = async (e) => {
    const t = e.target.value; e.target.value = '';
    if (!t) return;
    if (quill.getText().trim() && !(await confirmBox('Use template?', 'This replaces what you have written so far.', 'Replace'))) return;
    quill.setContents([]);
    quill.clipboard.dangerouslyPasteHTML(TEMPLATES[t]());
  };

  // ----- recipients -----
  let to = [...(letter.to_office_ids ?? [])];
  const choices = state.offices.filter((o) => o.id !== officeId);
  const drawChips = () => {
    $('#rcpt-chips').innerHTML = to.map((oid) =>
      `<span class="rchip">${esc(officeName(oid))}<button type="button" data-rm="${oid}" aria-label="Remove">×</button></span>`).join('');
  };
  const drawMenu = () => {
    const term = $('#rcpt-input').value.toLowerCase();
    const list = choices.filter((o) => !to.includes(o.id) && (o.name + ' ' + o.code).toLowerCase().includes(term)).slice(0, 12);
    const menu = $('#rcpt-menu');
    menu.innerHTML = list.length ? list.map((o) => `<button type="button" data-add="${o.id}">${esc(o.name)} <small>${esc(o.code)}</small></button>`).join('')
      : '<div class="muted small pad-s">No matching office</div>';
    menu.classList.remove('hidden');
  };
  $('#rcpt-input').onfocus = drawMenu;
  $('#rcpt-input').oninput = drawMenu;
  $('#rcpt').addEventListener('mousedown', (e) => {
    const add = e.target.closest('[data-add]'), rm = e.target.closest('[data-rm]');
    if (add) { e.preventDefault(); to.push(add.dataset.add); $('#rcpt-input').value = ''; drawChips(); drawMenu(); changed(); }
    if (rm) { e.preventDefault(); to = to.filter((x) => x !== rm.dataset.rm); drawChips(); changed(); }
  });
  $('#rcpt-input').onblur = () => setTimeout(() => $('#rcpt-menu')?.classList.add('hidden'), 150);
  $('#rcpt-all').onclick = () => { to = choices.map((o) => o.id); drawChips(); changed(); };
  drawChips();

  // ----- saving -----
  let dirty = false, timer = null, saving = null;
  const updateMeta = () => {
    const ref = $('#f-ref').value.trim();
    $('#meta-ref').innerHTML = ref ? `<b>Ref. No.:</b> ${esc(ref)}` : '';
    const words = quill.getText().trim().split(/\s+/).filter(Boolean).length;
    $('#word-count').textContent = `${words} word${words === 1 ? '' : 's'}`;
  };
  function changed() {
    dirty = true; updateMeta();
    $('#save-status').textContent = 'Unsaved changes…';
    clearTimeout(timer); timer = setTimeout(() => save(), 2500);
  }
  quill.on('text-change', changed);
  ['#f-subject', '#f-ref'].forEach((s) => ($(s).oninput = changed));
  $('#f-important').onchange = changed;
  updateMeta();

  async function save({ quiet = true } = {}) {
    clearTimeout(timer);
    if (saving) await saving;
    if (!dirty && letter.id) return letter.id;
    const row = {
      subject: $('#f-subject').value.trim() || '(No subject)',
      reference_number: $('#f-ref').value.trim() || null,
      body_html: quill.root.innerHTML,
      to_office_ids: to,
      is_important: $('#f-important').checked,
    };
    saving = (async () => {
      if (letter.id) {
        check(await sb.from('letters').update(row).eq('id', letter.id));
      } else {
        const created = check(await sb.from('letters').insert({ ...row, sender_office_id: officeId, created_by: state.profile.id, status: 'draft' }).select('id').single());
        letter.id = created.id;
        if (location.hash.startsWith('#/compose')) history.replaceState(null, '', `#/compose/${letter.id}`);
      }
      dirty = false;
      const st = $('#save-status');
      if (st) st.textContent = `Saved · ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
      if (!quiet) toast('Draft saved.');
    })();
    try { await saving; } finally { saving = null; }
    return letter.id;
  }

  const editor = { flush: () => { if (dirty) save().catch((e) => toast('Could not save draft: ' + e.message, 'err')); } };
  current = editor;

  const validate = () => {
    if (!$('#f-subject').value.trim()) throw new Error('Please enter a subject.');
    if (!to.length) throw new Error('Choose at least one recipient office.');
    if (!quill.getText().trim()) throw new Error('The letter is empty.');
  };

  $('#btn-save').onclick = busy($('#btn-save'), () => save({ quiet: false }));
  $('#btn-print').onclick = () => window.print();
  if ($('#btn-delete')) $('#btn-delete').onclick = busy($('#btn-delete'), async () => {
    if (!(await confirmBox('Delete this draft?', 'The draft will be permanently deleted.', 'Delete', true))) return;
    current = null; clearTimeout(timer);
    check(await sb.from('letters').delete().eq('id', letter.id));
    toast('Draft deleted.'); location.hash = '#/drafts';
  });
  if ($('#btn-send')) $('#btn-send').onclick = busy($('#btn-send'), async () => {
    validate();
    if (!(await confirmBox('Send this letter?', `It will be delivered to: ${to.map(officeName).join(', ')}.`, 'Send now'))) return;
    dirty = true; const lid = await save();
    check(await sb.rpc('send_letter', { p_letter: lid }));
    current = null;
    toast('Letter sent.'); updateNav(); location.hash = `#/sent/${lid}`;
  });
  if ($('#btn-submit')) $('#btn-submit').onclick = busy($('#btn-submit'), async () => {
    validate();
    dirty = true; const lid = await save();
    check(await sb.rpc('submit_letter', { p_letter: lid }));
    current = null;
    toast('Submitted to your head of office for approval.'); location.hash = '#/drafts';
  });
}
