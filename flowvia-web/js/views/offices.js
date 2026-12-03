// Super admin: campuses and offices.
import { sb, check } from '../supabase.js';
import { state, loadProfile } from '../state.js';
import { esc, $, toast, busy, modal, confirmBox, emptyState } from '../util.js';
import { setPage } from '../../app.js';

export async function renderOffices() {
  setPage('Campuses & offices', `<button class="secondary" id="add-campus">＋ Campus</button><button class="primary" id="add-office">＋ Office</button>`);
  $('#add-campus').onclick = () => openCampus(load);
  $('#add-office').onclick = () => openOffice(null, load);
  $('#view').innerHTML = '<div id="off-page"></div>';

  async function load() {
    const campuses = check(await sb.from('campuses').select('*').order('name'));
    await loadProfile(); // refresh the cached office list
    $('#off-page').innerHTML = campuses.length ? campuses.map((c) => {
      const offices = state.offices.filter((o) => o.campus_id === c.id);
      return `<div class="panel campus-block">
        <div class="panel-heading"><div><h2>${esc(c.name)}</h2><p>Code ${esc(c.code)} · ${offices.length} office${offices.length === 1 ? '' : 's'}</p></div></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>Office</th><th>Code</th><th>Office email</th><th></th></tr></thead><tbody>
        ${offices.length ? offices.map((o) => `<tr><td><b>${esc(o.name)}</b></td><td>${esc(o.code)}</td><td>${esc(o.email ?? '—')}</td>
          <td class="right"><button class="text-button small" data-edit="${o.id}">Edit</button>
          <button class="text-button small danger-text" data-del="${o.id}">Delete</button></td></tr>`).join('')
          : `<tr><td colspan="4" class="muted">No offices yet.</td></tr>`}
        </tbody></table></div></div>`;
    }).join('') : `<div class="panel">${emptyState('▦', 'No campus yet', 'Add a campus, then add its offices (Dean’s offices, Registrar, HR, …).')}</div>`;
  }

  $('#off-page').addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.edit) openOffice(state.offices.find((o) => o.id === b.dataset.edit), load);
    if (b.dataset.del) await busy(b, async () => {
      const o = state.offices.find((x) => x.id === b.dataset.del);
      if (!(await confirmBox('Delete office?', `Delete “${o.name}”? This only works if the office has no letters yet.`, 'Delete', true))) return;
      check(await sb.from('offices').delete().eq('id', o.id));
      toast('Office deleted.'); await load();
    })();
  });
  await load();
}

function openCampus(onDone) {
  const m = modal('Add campus', `
    <label class="field">Campus name<input id="c-name" placeholder="ISUFST Dingle Campus"></label>
    <label class="field">Short code<input id="c-code" placeholder="DINGLE"></label>
    <div class="modal-actions"><button class="secondary" data-close>Cancel</button><button class="primary" id="c-save">Add campus</button></div>`);
  $('#c-save', m.el).onclick = busy($('#c-save', m.el), async () => {
    const name = $('#c-name', m.el).value.trim(), code = $('#c-code', m.el).value.trim().toUpperCase();
    if (!name || !code) throw new Error('Name and code are required.');
    check(await sb.from('campuses').insert({ name, code }));
    m.close(); toast('Campus added.'); onDone();
  });
}

async function openOffice(office, onDone) {
  const campuses = check(await sb.from('campuses').select('*').order('name'));
  if (!campuses.length) { toast('Add a campus first.', 'err'); return; }
  const m = modal(office ? 'Edit office' : 'Add office', `
    <label class="field">Campus<select id="o-campus">${campuses.map((c) => `<option value="${c.id}" ${c.id === office?.campus_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    <label class="field">Office name<input id="o-name" value="${esc(office?.name ?? '')}" placeholder="Office of the Registrar"></label>
    <label class="field">Short code (used on letterheads)<input id="o-code" value="${esc(office?.code ?? '')}" placeholder="REG"></label>
    <label class="field">Office email<input id="o-email" type="email" value="${esc(office?.email ?? '')}" placeholder="registrar@isufst.edu.ph"></label>
    <div class="modal-actions"><button class="secondary" data-close>Cancel</button><button class="primary" id="o-save">${office ? 'Save' : 'Add office'}</button></div>`);
  $('#o-save', m.el).onclick = busy($('#o-save', m.el), async () => {
    const row = { campus_id: $('#o-campus', m.el).value, name: $('#o-name', m.el).value.trim(),
      code: $('#o-code', m.el).value.trim().toUpperCase(), email: $('#o-email', m.el).value.trim() || null };
    if (!row.name || !row.code) throw new Error('Name and code are required.');
    check(office ? await sb.from('offices').update(row).eq('id', office.id) : await sb.from('offices').insert(row));
    m.close(); toast(office ? 'Office updated.' : 'Office added.'); onDone();
  });
}
