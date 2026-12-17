/* ===================================================================
   View: Resource sheet (a tab on People), laid out like Microsoft
   Project's Resource Sheet.
     • Work resources are the project's people (same records as Team).
     • Material and Cost resources live in P.materials and are added to
       tasks in the task editor (📦 Materials & costs), with units/amounts.
     • Columns: indicator, name, type, material label, initials, group,
       max units, std rate, ovt rate, cost/use, accrue at, base calendar,
       code, then the totals: work, actual and cost.
     • ⚠ marks a person booked for more hours in a week than their max
       units allow (overallocated), using the task dates.
     • Export / import as CSV (Excel can open and save it).
   =================================================================== */
(function () {
    const A = PMT.app;
    const { esc, toast, avatar } = PMT.ui;
    const D = PMT.dates;

    const TYPES = { work: 'Work', material: 'Material', cost: 'Cost' };
    const ACCRUE = { start: 'Start', prorated: 'Prorated', end: 'End' };
    const CALENDARS = { standard: ['Standard', 40], night: ['Night Shift', 40], h24: ['24 Hours', 168] };
    const CURRENCIES = ['USD', 'EUR', 'GBP', 'NPR', 'INR', 'AUD', 'CAD'];
    const HOURS_PER_DAY = 8;

    const mats = () => (A.P.materials = A.P.materials || []);
    const currency = () => A.P.settings.currency || A.P.srs?.project?.currency || 'USD';
    const money = n => { try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency(), minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0); } catch (e) { return `${currency()} ${(n || 0).toFixed(2)}`; } };
    const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
    const hrs = h => `${Math.round(h * 10) / 10}h`;
    const initialsOf = name => String(name || '').trim().split(/\s+/).map(w => w[0] || '').join('').slice(0, 3).toUpperCase();
    const calHours = r => (CALENDARS[r.calendar] || CALENDARS.standard)[1];
    // Max units (%) for a person; falls back to their capacity from the Team page
    const unitsOf = m => m.maxUnits != null ? m.maxUnits : m.capacity != null ? Math.round(m.capacity / calHours(m) * 100) : 100;
    A.resUnits = unitsOf;

    // ─── Numbers: planned work, actual hours, cost, overallocation ───
    function datesOf(i, s) {
        const t = s && s.byId[i.id];
        if (t) return [t.startDate, t.endDate];
        if (i.startDate && i.dueDate) return [i.startDate, i.dueDate];
        return null;
    }
    const leaf = i => !(A.subtasksOf && A.subtasksOf(i.id).length);
    const weekOf = iso => { const d = D.toDate(iso), wd = (d.getDay() + 6) % 7; return D.addDays(iso, -wd); };

    function analyse() {
        let s = null;
        try { s = PMT.schedule.buildSchedule(A.P); } catch (e) { s = null; }
        const work = A.work().filter(leaf);
        const out = {};
        A.P.members.forEach(m => {
            const mine = work.filter(i => A.isAssigned(i, m.id));
            const weeks = {};
            let planned = 0;
            mine.forEach(i => {
                const n = Math.max(1, A.assignees(i).length);
                const dt = datesOf(i, s);
                const days = dt ? D.workdaysInRange(dt[0], dt[1]) : [];
                const h = Number(i.estHours) > 0 ? Number(i.estHours) / n : (days.length || Math.max(0, num(i.duration))) * HOURS_PER_DAY;
                planned += h;
                // Load by week (only work not yet done counts toward overallocation)
                if (i.status !== 'done' && days.length) {
                    const perDay = h / days.length;
                    days.forEach(d => { const w = weekOf(d); weeks[w] = (weeks[w] || 0) + perDay; });
                }
            });
            const cap = unitsOf(m) / 100 * calHours(m);
            let peak = { w: null, h: 0 };
            Object.entries(weeks).forEach(([w, h]) => { if (h > peak.h) peak = { w, h }; });
            const over = Object.entries(weeks).filter(([, h]) => h > cap + 0.01).sort(([a], [b]) => a.localeCompare(b));
            // Actual hours: time logged by this person; hours past the weekly max are overtime
            const logged = {};
            A.work().forEach(i => (i.time || []).forEach(e => { if (e.memberId === m.id) { const w = weekOf(e.date); logged[w] = (logged[w] || 0) + (e.minutes || 0) / 60; } }));
            let actual = 0, ovt = 0;
            Object.values(logged).forEach(h => { actual += h; ovt += Math.max(0, h - cap); });
            const std = num(m.stdRate), ovtRate = m.ovtRate != null && m.ovtRate !== '' ? num(m.ovtRate) : std;
            const cost = planned * std + num(m.costPerUse) * mine.length;
            const actualCost = (actual - ovt) * std + ovt * ovtRate + (actual ? num(m.costPerUse) * mine.filter(i => (i.time || []).some(e => e.memberId === m.id)).length : 0);
            out[m.id] = { tasks: mine.length, planned, actual, cost, actualCost, cap, peak, over };
        });
        mats().forEach(r => {
            const uses = A.work().filter(i => i.mat && num(i.mat[r.id]) > 0);
            const units = uses.reduce((n, i) => n + num(i.mat[r.id]), 0);
            const cost = r.type === 'cost' ? units : units * num(r.stdRate) + num(r.costPerUse) * uses.length;
            out[r.id] = { tasks: uses.length, units, cost };
        });
        return out;
    }

    // ─── Rows ───
    function rowsAll() {
        const people = A.P.members.map(m => ({ r: m, type: 'work' }));
        const other = mats().map(r => ({ r, type: r.type === 'cost' ? 'cost' : 'material' }));
        return people.concat(other);
    }
    const RS = () => (A.state.rs = A.state.rs || { filter: 'all', group: 'none', q: '' });

    function cell(r, type, k, edit) {
        const id = r.id, dis = edit ? '' : 'disabled';
        const inp = (val, extra = '') => `<input class="sh-in" value="${esc(val ?? '')}" data-change="rsSet" data-id="${id}" data-k="${k}" ${dis} ${extra}>`;
        const sel = (opts, val, label) => `<select class="sh-in rs-sel" data-change="rsSet" data-id="${id}" data-k="${k}" ${dis} aria-label="${label}">${Object.entries(opts).map(([v, t]) => `<option value="${v}" ${v === val ? 'selected' : ''}>${esc(Array.isArray(t) ? t[0] : t)}</option>`).join('')}</select>`;
        const nIn = (val, label, step = '0.01') => `<input class="sh-in rs-num" type="number" min="0" step="${step}" value="${val ?? ''}" placeholder="0" data-change="rsSet" data-id="${id}" data-k="${k}" ${dis} aria-label="${label} for ${esc(r.name)}">`;
        const na = '<span class="rs-na" aria-label="Not used">—</span>';
        switch (k) {
            case 'name': return inp(r.name, `aria-label="Resource name" maxlength="80"`);
            case 'type': return type === 'work' ? `<span class="rs-type">Work</span>` : sel({ material: 'Material', cost: 'Cost' }, type, `Type for ${esc(r.name)}`);
            case 'label': return type === 'material' ? inp(r.label, `placeholder="e.g. m³, box" aria-label="Material label for ${esc(r.name)}" maxlength="20"`) : na;
            case 'initials': return inp(r.initials ?? initialsOf(r.name), `aria-label="Initials for ${esc(r.name)}" maxlength="4"`);
            case 'group': return inp(r.group ?? (type === 'work' ? r.role : ''), `aria-label="Group for ${esc(r.name)}" maxlength="40"`);
            case 'units': return type === 'work' ? `<span class="rs-pct">${nIn(unitsOf(r), 'Max units', '5')}<i>%</i></span>` : na;
            case 'std': return type === 'cost' ? na : `<span class="rs-rate">${nIn(r.stdRate, 'Standard rate')}<i>/${type === 'work' ? 'hr' : esc(r.label || 'unit')}</i></span>`;
            case 'ovt': return type === 'work' ? `<span class="rs-rate">${nIn(r.ovtRate, 'Overtime rate')}<i>/hr</i></span>` : na;
            case 'cpu': return type === 'cost' ? na : nIn(r.costPerUse, 'Cost per use');
            case 'accrue': return sel(ACCRUE, r.accrue || 'prorated', `Accrue at for ${esc(r.name)}`);
            case 'cal': return type === 'work' ? sel(CALENDARS, r.calendar || 'standard', `Base calendar for ${esc(r.name)}`) : na;
            case 'code': return inp(r.code, `aria-label="Code for ${esc(r.name)}" maxlength="20"`);
        }
        return '';
    }
    const COLS = [['name', 'Resource name'], ['type', 'Type'], ['label', 'Material label'], ['initials', 'Initials'], ['group', 'Group'], ['units', 'Max units'], ['std', 'Std. rate'], ['ovt', 'Ovt. rate'], ['cpu', 'Cost/use'], ['accrue', 'Accrue at'], ['cal', 'Base calendar'], ['code', 'Code']];

    function indicator(type, a, r) {
        if (type !== 'work' || !a.over.length) return '';
        const [w, h] = a.over[0];
        const more = a.over.length - 1;
        return `<span class="rs-warn" title="${esc(r.name)} is overallocated: ${hrs(h)} booked in the week of ${D.fmt(w)} (max ${hrs(a.cap)} at ${unitsOf(r)}%).${more ? ` ${more} more week${more === 1 ? '' : 's'} over.` : ''} See the Gantt chart's availability row." aria-label="Overallocated">⚠</span>`;
    }

    A.register('resources', {
        render() {
            const st = RS(), P = A.P, edit = A.canEditTeam(), a = analyse();
            let rows = rowsAll();
            const overCount = rows.filter(x => x.type === 'work' && a[x.r.id].over.length).length;
            if (st.filter === 'over') rows = rows.filter(x => x.type === 'work' && a[x.r.id].over.length);
            else if (st.filter !== 'all') rows = rows.filter(x => x.type === st.filter);
            const q = st.q.trim().toLowerCase();
            if (q) rows = rows.filter(x => [x.r.name, x.r.group, x.r.role, x.r.code, x.r.initials].some(t => String(t || '').toLowerCase().includes(q)));

            const groupKey = x => st.group === 'type' ? TYPES[x.type] : st.group === 'group' ? (x.r.group ?? (x.type === 'work' ? x.r.role : '') ?? '') || 'No group' : '';
            const groups = [];
            rows.forEach(x => { const k = groupKey(x); let g = groups.find(y => y.k === k); if (!g) groups.push(g = { k, rows: [] }); g.rows.push(x); });

            let n = 0;
            const line = x => {
                const r = x.r, an = a[r.id];
                n++;
                const workCell = x.type === 'work' ? `${hrs(an.planned)}` : x.type === 'material' ? `${Math.round(an.units * 100) / 100} ${esc(r.label || 'units')}` : '—';
                const actCell = x.type === 'work' ? hrs(an.actual) : '—';
                const usedOn = `${an.tasks} task${an.tasks === 1 ? '' : 's'}`;
                return `<tr class="sh-row rs-row ${x.type !== 'work' ? 'rs-mat' : ''} ${x.type === 'work' && an.over.length ? 'rs-over' : ''}">
                    <td class="rs-id">${n}</td>
                    <td class="rs-ind">${indicator(x.type, an, r)}</td>
                    <td class="rs-name"><div>${x.type === 'work' ? avatar(r, 22) : `<span class="rs-ico" aria-hidden="true">${x.type === 'cost' ? '💲' : '📦'}</span>`}${cell(r, x.type, 'name', edit)}</div></td>
                    ${COLS.slice(1).map(([k]) => `<td class="rs-${k}">${cell(r, x.type, k, edit)}</td>`).join('')}
                    <td class="rs-n" title="${usedOn}">${workCell}</td>
                    <td class="rs-n">${actCell}</td>
                    <td class="rs-n rs-cost" title="${x.type === 'work' && an.actual ? `Actual cost so far ${money(an.actualCost)}` : usedOn}">${money(an.cost)}</td>
                    <td class="rs-x">${x.type !== 'work' && edit ? `<button class="icon-btn" data-act="rsDel" data-id="${r.id}" aria-label="Delete ${esc(r.name)}">✕</button>` : x.type === 'work' ? `<a class="icon-btn" href="#team" title="Manage on the Team tab" aria-label="Manage ${esc(r.name)} on the Team tab">↗</a>` : ''}</td>
                </tr>`;
            };
            const span = COLS.length + 6;
            const body = groups.map(g => (g.k ? `<tr class="rs-grp"><td colspan="${span}">${esc(g.k)} <span class="muted small">${g.rows.length} · ${money(g.rows.reduce((t, x) => t + a[x.r.id].cost, 0))}</span></td></tr>` : '') + g.rows.map(line).join('')).join('');

            const totalCost = rowsAll().reduce((t, x) => t + a[x.r.id].cost, 0);
            const totalWork = P.members.reduce((t, m) => t + a[m.id].planned, 0);
            const totalAct = P.members.reduce((t, m) => t + a[m.id].actual, 0);
            const counts = { work: P.members.length, material: mats().filter(r => r.type !== 'cost').length, cost: mats().filter(r => r.type === 'cost').length };
            const addRow = edit ? `<tr class="rs-add"><td class="rs-id">＊</td><td></td>
                <td colspan="2"><form data-form="rsAdd" class="rs-add-f"><input class="sh-in" name="name" placeholder="Type a resource name and press Enter" maxlength="80" aria-label="New resource name" autocomplete="off">
                <select class="sh-in rs-sel" name="type" aria-label="New resource type"><option value="work">Work (person)</option><option value="material">Material</option><option value="cost">Cost</option></select><button class="btn btn-ghost btn-sm" type="submit">Add</button></form></td>
                <td colspan="${span - 4}"></td></tr>` : '';
            const chip = (k, label, c) => `<button class="rs-chip ${st.filter === k ? 'on' : ''}" data-act="rsFilter" data-k="${k}" aria-pressed="${st.filter === k}">${label}${c != null ? ` <b>${c}</b>` : ''}</button>`;

            return {
                sub: `${counts.work} work · ${counts.material} material · ${counts.cost} cost resource${counts.cost === 1 ? '' : 's'} · total ${money(totalCost)}`,
                html: `<div class="view-head rs-head">
                        <div class="toolbar">${chip('all', 'All', rowsAll().length)}${chip('work', 'Work', counts.work)}${chip('material', 'Material', counts.material)}${chip('cost', 'Cost', counts.cost)}${chip('over', '⚠ Overallocated', overCount)}</div>
                        <div class="toolbar">
                            <input class="input input-sm" type="search" placeholder="Search" value="${esc(st.q)}" data-change="rsQ" aria-label="Search resources" style="width: 9rem;">
                            <label class="small muted">Group by <select class="select select-sm" data-change="rsGroup" aria-label="Group by"><option value="none" ${st.group === 'none' ? 'selected' : ''}>No group</option><option value="group" ${st.group === 'group' ? 'selected' : ''}>Group</option><option value="type" ${st.group === 'type' ? 'selected' : ''}>Type</option></select></label>
                            <select class="select select-sm" data-change="rsCur" aria-label="Currency" ${edit ? '' : 'disabled'}>${CURRENCIES.map(c => `<option ${c === currency() ? 'selected' : ''}>${c}</option>`).join('')}</select>
                            <button class="btn btn-ghost btn-sm" data-act="rsCsv">⬇ Export CSV</button>
                            ${edit ? `<label class="btn btn-ghost btn-sm" for="rsImport">⬆ Import CSV</label><input type="file" id="rsImport" accept=".csv,text/csv" hidden>` : ''}
                        </div></div>
                    ${overCount ? `<p class="rs-note">⚠ ${overCount} ${overCount === 1 ? 'person is' : 'people are'} booked for more hours than their max units allow in at least one week. Hover the ⚠ for the week, or open the Gantt chart's availability row.</p>` : ''}
                    <div class="sh-wrap rs-wrap"><table class="sheet rs-sheet">
                        <thead><tr><th class="rs-id">ID</th><th class="rs-ind"><span class="sr-only">Indicators</span>ⓘ</th>${COLS.map(([k, l]) => `<th class="rs-${k}">${l}</th>`).join('')}<th class="rs-n" title="Planned hours (task dates × 8h, or the task estimate), or material units">Work</th><th class="rs-n" title="Hours logged on timesheets">Actual</th><th class="rs-n" title="Planned cost: work × std. rate + cost/use per task">Cost</th><th class="rs-x"><span class="sr-only">Actions</span></th></tr></thead>
                        <tbody>${body || `<tr><td colspan="${span}" class="muted rs-empty">${q || st.filter !== 'all' ? 'No resources match.' : 'No resources yet. Type a name in the row below.'}</td></tr>`}${addRow}</tbody>
                        <tfoot><tr><td colspan="${COLS.length + 2}" class="rs-tot">Total</td><td class="rs-n">${hrs(totalWork)}</td><td class="rs-n">${hrs(totalAct)}</td><td class="rs-n rs-cost">${money(totalCost)}</td><td></td></tr></tfoot>
                    </table></div>
                    <p class="muted small rs-help">Work resources are the people on your team. Add material (e.g. concrete, laptops) and cost resources (e.g. travel, licences) here, then put them on tasks in the task editor under 📦 Materials &amp; costs. Work = task working days × 8h (or the task's hour estimate, split between assignees). Max units 100% = full time on the base calendar.</p>`
            };
        },
        mount(root) {
            root.querySelector('#rsImport')?.addEventListener('change', async e => {
                const f = e.target.files[0];
                e.target.value = '';
                if (f) importCsv(await f.text(), f.name);
            });
        }
    });

    // ─── Editing ───
    const findRes = id => A.member(id) || mats().find(r => r.id === id) || null;
    A.action('rsSet', el => {
        const r = findRes(el.dataset.id);
        if (!r) return;
        const k = el.dataset.k, v = el.value;
        const isWork = !!A.member(r.id);
        const n = v === '' ? null : Math.max(0, Number(v));
        switch (k) {
            case 'name': if (!v.trim()) { el.value = r.name; return toast('A resource needs a name.', 'warn'); } r.name = v.trim(); break;
            case 'type': r.type = v === 'cost' ? 'cost' : 'material'; break;
            case 'label': r.label = v.trim(); break;
            case 'initials': r.initials = v.trim().toUpperCase() || null; break;
            case 'group': r.group = v.trim(); break;
            case 'units': {
                const u = n == null ? 100 : Math.min(1000, n);
                r.maxUnits = u;
                r.capacity = Math.round(u / 100 * calHours(r) * 10) / 10;
                break;
            }
            case 'std': r.stdRate = n; break;
            case 'ovt': r.ovtRate = n; break;
            case 'cpu': r.costPerUse = n; break;
            case 'accrue': r.accrue = v; break;
            case 'cal': {
                const u = unitsOf(r);
                r.calendar = v;
                if (isWork) { r.maxUnits = u; r.capacity = Math.round(u / 100 * calHours(r) * 10) / 10; }
                break;
            }
            case 'code': r.code = v.trim(); break;
        }
        A.commit(`Resource sheet: ${r.name} · ${(COLS.find(c => c[0] === k) || [k, k])[1].toLowerCase()} updated`);
    });
    A.action('rsAdd', (form, v) => {
        const name = (v.name || '').trim();
        if (!name) return;
        const exists = [...A.P.members, ...mats()].some(r => r.name.toLowerCase() === name.toLowerCase());
        if (exists) return toast(`There is already a resource called "${name}".`, 'warn');
        if (v.type === 'work') A.P.members.push({ id: PMT.uid('m_'), name, role: 'Team member', email: '' });
        else mats().push({ id: PMT.uid('rs_'), name, type: v.type === 'cost' ? 'cost' : 'material', label: '', stdRate: null, costPerUse: null, accrue: 'prorated' });
        A.commit(`Added ${TYPES[v.type] || 'Work'} resource "${name}"`, `Added ${name}`, 'good');
        requestAnimationFrame(() => document.querySelector('.rs-add input[name=name]')?.focus());
    });
    A.action('rsDel', el => {
        const r = mats().find(x => x.id === el.dataset.id);
        if (!r) return;
        const used = A.work().filter(i => i.mat && i.mat[r.id] != null).length;
        if (!confirm(`Delete "${r.name}"?${used ? ` It is used on ${used} task${used === 1 ? '' : 's'}; it will be taken off them.` : ''}`)) return;
        A.P.materials = mats().filter(x => x !== r);
        A.work().forEach(i => { if (i.mat) delete i.mat[r.id]; });
        A.commit(`Deleted resource "${r.name}"`, 'Resource deleted');
    });
    A.action('rsFilter', el => { RS().filter = el.dataset.k; A.render(); });
    A.action('rsGroup', el => { RS().group = el.value; A.render(); });
    A.action('rsQ', el => { RS().q = el.value; A.render(); });
    A.action('rsCur', el => { A.P.settings.currency = el.value; A.commit(`Currency set to ${el.value}`); });

    // ─── CSV ───
    const HEAD = ['Name', 'Type', 'Material label', 'Initials', 'Group', 'Max units %', 'Std rate', 'Ovt rate', 'Cost/use', 'Accrue at', 'Base calendar', 'Code', 'Email', 'Role'];
    A.action('rsCsv', () => {
        const q = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
        const rows = rowsAll().map(({ r, type }) => [r.name, TYPES[type], type === 'material' ? r.label || '' : '', r.initials ?? initialsOf(r.name), r.group ?? (type === 'work' ? r.role : ''),
            type === 'work' ? unitsOf(r) : '', type === 'cost' ? '' : r.stdRate ?? '', type === 'work' ? r.ovtRate ?? '' : '', type === 'cost' ? '' : r.costPerUse ?? '',
            ACCRUE[r.accrue || 'prorated'], type === 'work' ? (CALENDARS[r.calendar] || CALENDARS.standard)[0] : '', r.code || '', type === 'work' ? r.email || '' : '', type === 'work' ? r.role || '' : '']);
        const csv = [HEAD, ...rows].map(r => r.map(q).join(',')).join('\n');
        const safe = (A.P.name || 'project').replace(/[^\w-]+/g, '-').toLowerCase();
        PMT.ui.download(`${safe}-resource-sheet.csv`, '﻿' + csv, 'text/csv');
        toast('Resource sheet exported. Open it in Excel, edit, and import it back.', 'good');
    });

    function parseCsv(text) {
        const rows = [];
        let row = [], cur = '', inQ = false;
        text = text.replace(/^﻿/, '');
        for (let i = 0; i < text.length; i++) {
            const c = text[i];
            if (inQ) {
                if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') inQ = false; else cur += c;
            } else if (c === '"') inQ = true;
            else if (c === ',' || c === ';' || c === '\t') { row.push(cur); cur = ''; }
            else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
            else cur += c;
        }
        if (cur || row.length) { row.push(cur); rows.push(row); }
        return rows.filter(r => r.some(x => x.trim()));
    }
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
    const ALIAS = { name: ['name', 'resourcename', 'resource'], type: ['type'], label: ['materiallabel', 'label', 'unit'], initials: ['initials'], group: ['group'], units: ['maxunits', 'maxunit', 'units'],
        std: ['stdrate', 'standardrate', 'rate'], ovt: ['ovtrate', 'overtimerate'], cpu: ['costuse', 'costperuse'], accrue: ['accrueat', 'accrue'], cal: ['basecalendar', 'calendar'], code: ['code'], email: ['email'], role: ['role'] };

    function importCsv(text, fileName) {
        const rows = parseCsv(text);
        if (rows.length < 2) return toast('That file has no resources in it. Export the sheet to get a template.', 'warn');
        const head = rows[0].map(norm);
        const col = {};
        Object.entries(ALIAS).forEach(([k, names]) => { const i = head.findIndex(h => names.includes(h)); if (i >= 0) col[k] = i; });
        if (col.name == null) return toast('The first row needs a "Name" column. Export the sheet to get a template.', 'bad');
        const money = v => { if (v == null || String(v).trim() === '') return null; const n = Number(String(v).replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? Math.max(0, n) : null; };
        const pick = (obj, v) => Object.keys(obj).find(k => norm(Array.isArray(obj[k]) ? obj[k][0] : obj[k]) === norm(v));
        let added = 0, updated = 0;
        rows.slice(1).forEach(cells => {
            const get = k => col[k] != null ? (cells[col[k]] ?? '').trim() : undefined;
            const name = get('name');
            if (!name) return;
            const t = norm(get('type'));
            const type = t.startsWith('mat') ? 'material' : t.startsWith('cost') ? 'cost' : 'work';
            let r = [...A.P.members, ...mats()].find(x => x.name.toLowerCase() === name.toLowerCase());
            if (!r) {
                if (type === 'work') A.P.members.push(r = { id: PMT.uid('m_'), name, role: get('role') || 'Team member', email: '' });
                else mats().push(r = { id: PMT.uid('rs_'), name, type });
                added++;
            } else updated++;
            const isWork = !!A.member(r.id);
            if (!isWork && type !== 'work') r.type = type;
            if (get('label') !== undefined && !isWork) r.label = get('label');
            if (get('initials')) r.initials = get('initials').toUpperCase().slice(0, 4);
            if (get('group') !== undefined) r.group = get('group');
            if (get('std') !== undefined) r.stdRate = money(get('std'));
            if (get('ovt') !== undefined && isWork) r.ovtRate = money(get('ovt'));
            if (get('cpu') !== undefined) r.costPerUse = money(get('cpu'));
            if (get('accrue')) r.accrue = pick(ACCRUE, get('accrue')) || 'prorated';
            if (get('code') !== undefined) r.code = get('code');
            if (isWork) {
                if (get('cal')) r.calendar = pick(CALENDARS, get('cal')) || 'standard';
                const u = money(get('units'));
                if (u != null) { r.maxUnits = Math.min(1000, u); r.capacity = Math.round(r.maxUnits / 100 * calHours(r) * 10) / 10; }
                const em = get('email');
                if (em && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) r.email = em;
                if (get('role')) r.role = get('role');
            }
        });
        if (!added && !updated) return toast('No rows with a name were found.', 'warn');
        A.commit(`Imported resource sheet from ${fileName}: ${added} added, ${updated} updated`, `Imported: ${added} added, ${updated} updated`, 'good');
    }

    // ─── Task editor: 📦 Materials & costs ───
    function matSection(it) {
        if (!it || !mats().length) return '';
        const on = Object.entries(it.mat || {}).filter(([id]) => mats().some(r => r.id === id));
        const ro = A.readOnly;
        const free = mats().filter(r => !(it.mat && it.mat[r.id] != null));
        const row = ([id, v]) => {
            const r = mats().find(x => x.id === id);
            const cost = r.type === 'cost' ? num(v) : num(v) * num(r.stdRate) + num(r.costPerUse);
            return `<li><span>${r.type === 'cost' ? '💲' : '📦'} ${esc(r.name)}</span>
                <span class="rs-ed-v">${ro ? esc(v) : `<input class="input input-sm" type="number" min="0" step="0.01" value="${esc(v)}" data-mat="${id}" aria-label="${r.type === 'cost' ? 'Amount' : 'Units'} of ${esc(r.name)}">`} <span class="muted small">${r.type === 'cost' ? currency() : esc(r.label || 'units')}</span></span>
                <b class="small">${money(cost)}</b>${ro ? '' : `<button type="button" class="icon-btn" data-matdel="${id}" aria-label="Remove ${esc(r.name)}">✕</button>`}</li>`;
        };
        return `<section class="ed-sec" id="matSec" aria-labelledby="matH"><div class="ed-sec-head"><h3 id="matH">📦 Materials &amp; costs</h3><span class="muted small">${on.length ? money(on.reduce((t, [id, v]) => { const r = mats().find(x => x.id === id); return t + (r.type === 'cost' ? num(v) : num(v) * num(r.stdRate) + num(r.costPerUse)); }, 0)) : 'From the Resource sheet'}</span></div>
            <ul class="ed-time rs-ed" id="matList">${on.map(row).join('')}</ul>
            ${ro || !free.length ? '' : `<div class="t-add"><select class="select" id="matPick" aria-label="Material or cost resource">${free.map(r => `<option value="${r.id}">${r.type === 'cost' ? '💲' : '📦'} ${esc(r.name)}</option>`).join('')}</select>
                <input class="input" id="matUnits" type="number" min="0" step="0.01" placeholder="Units / amount" aria-label="Units or amount"><button type="button" class="btn btn-ghost btn-sm" id="matAdd">Add</button></div>`}</section>`;
    }
    function refreshMat(it) {
        const sec = document.getElementById('matSec');
        if (!sec) return;
        sec.outerHTML = matSection(it);
        wireMat(it);
    }
    function wireMat(it) {
        const sec = document.getElementById('matSec');
        if (!it || !sec) return;
        const add = () => {
            const id = document.getElementById('matPick').value, u = Number(document.getElementById('matUnits').value);
            if (!id) return;
            if (!(u > 0)) { toast('Enter the units (or amount) used on this task.', 'warn'); document.getElementById('matUnits').focus(); return; }
            (it.mat = it.mat || {})[id] = u;
            A.commit(`Added ${mats().find(r => r.id === id).name} to "${it.title}"`);
            refreshMat(it);
        };
        document.getElementById('matAdd')?.addEventListener('click', add);
        document.getElementById('matUnits')?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
        sec.addEventListener('change', e => {
            const inp = e.target.closest('[data-mat]');
            if (!inp) return;
            it.mat[inp.dataset.mat] = Math.max(0, Number(inp.value) || 0);
            A.commit();
            refreshMat(it);
        });
        sec.addEventListener('click', e => {
            const del = e.target.closest('[data-matdel]');
            if (!del) return;
            delete it.mat[del.dataset.matdel];
            A.commit();
            refreshMat(it);
        });
    }
    const baseExtras = A.editorExtras, baseWire = A.wireExtras;
    A.editorExtras = (it, isSub) => matSection(it) + baseExtras(it, isSub);
    A.wireExtras = it => { baseWire(it); wireMat(it); };
})();
