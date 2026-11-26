/* ===================================================================
   Time tracking
   • a ⏱ Time section in every task: log hours, run a timer, estimate
   • the Timesheets page: a weekly grid per person and task, editable,
     plus estimate vs actual and a CSV export
   • GitHub commits and pull requests linked to a task (from the server)
   Entries live on the task:  it.time = [{ id, memberId, date, minutes, note, at }]
   =================================================================== */
(function () {
    const A = PMT.app;
    const { esc, toast, avatar } = PMT.ui;
    const D = PMT.dates;

    // ─── Helpers ───
    A.timeOf = (it, filter = () => true) => (it.time || []).filter(filter).reduce((n, e) => n + (e.minutes || 0), 0);
    const fmtH = min => {
        if (!min) return '0h';
        const h = Math.floor(min / 60), m = Math.round(min % 60);
        return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
    };
    const dec = min => min ? (min % 60 ? `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')}` : String(min / 60)) : '';
    A.fmtHours = fmtH;
    // "1.5", "1h 30m", "90m", "1:30" → minutes
    function parseTime(v) {
        const s = String(v || '').trim().toLowerCase();
        if (!s) return 0;
        let m = s.match(/^(\d+):(\d{1,2})$/);
        if (m) return Number(m[1]) * 60 + Number(m[2]);
        m = s.match(/^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*m)?$/);
        if (m && (m[1] || m[2])) return Math.round(Number(m[1] || 0) * 60 + Number(m[2] || 0));
        const n = Number(s.replace(',', '.'));
        return Number.isFinite(n) && n >= 0 ? Math.round(n * 60) : NaN;
    }
    const weekStart = iso => { const d = D.toDate(iso), w = (d.getUTCDay() + 6) % 7; return D.addDays(iso, -w); };
    const meOrFirst = it => A.myMemberId() || it?.assigneeId || A.P.members[0]?.id || null;

    // ─── Timer (one per browser) ───
    const TKEY = 'pmt_timer_v1';
    const timer = () => { try { return JSON.parse(localStorage.getItem(TKEY)) || null; } catch (e) { return null; } };
    const setTimer = t => { try { t ? localStorage.setItem(TKEY, JSON.stringify(t)) : localStorage.removeItem(TKEY); } catch (e) { /* storage blocked */ } };
    const clock = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
    function startTimer(it) {
        const t = timer();
        if (t && t.pid === A.P.id && t.itemId === it.id) return;
        if (t && t.pid === A.P.id) stopTimer(false);
        else if (t && !confirm('A timer is running in another project. Discard it and start this one?')) return;
        setTimer({ pid: A.P.id, itemId: it.id, memberId: meOrFirst(it), start: Date.now() });
        drawChip();
        toast(`⏱ Timer started on ${A.keyOf(it)}`);
    }
    function stopTimer(rerender = true) {
        const t = timer();
        if (!t || t.pid !== A.P.id) return;
        setTimer(null);
        const it = A.item(t.itemId);
        const min = Math.max(1, Math.round((Date.now() - t.start) / 60000));
        if (it) {
            (it.time = it.time || []).push({ id: PMT.uid('t_'), memberId: t.memberId, date: D.todayISO(), minutes: min, note: 'Timer', at: new Date().toISOString() });
            A.commit(`Logged ${fmtH(min)} on "${it.title}"`, `Logged ${fmtH(min)} on ${A.keyOf(it)}`, 'good');
            refreshEditorTime(it);
        } else if (rerender) A.render();
        drawChip();
    }
    let tick = null;
    function drawChip() {
        let chip = document.getElementById('timerChip');
        const t = timer(), on = t && t.pid === A.P.id && A.F.time;
        if (!on) { chip?.remove(); clearInterval(tick); tick = null; return; }
        if (!chip) {
            chip = document.createElement('button');
            chip.id = 'timerChip';
            chip.type = 'button';
            chip.className = 'timer-chip';
            chip.dataset.act = 'timerStop';
            document.getElementById('saved')?.before(chip);
        }
        const it = A.item(t.itemId);
        const paint = () => { chip.innerHTML = `<span class="rec" aria-hidden="true"></span>${it ? `<span class="key">${A.keyOf(it)}</span>` : ''} ${clock(Date.now() - t.start)} <b>■ Stop</b>`; chip.setAttribute('aria-label', `Stop the timer on ${it ? A.keyOf(it) : 'task'} and log the time`); };
        paint();
        if (!tick) tick = setInterval(() => { if (document.getElementById('timerChip')) paint(); }, 1000);
    }
    A.hooks.push(drawChip);
    A.action('timerStop', () => stopTimer());

    // ─── Section in the task editor ───
    const entryRow = e => `<li><span class="small">${D.fmt(e.date)}</span>${avatar(A.member(e.memberId), 20)}<span class="small">${esc(A.member(e.memberId)?.name || 'Former member')}</span><b>${fmtH(e.minutes)}</b><span class="muted small t-note">${esc(e.note || '')}</span>${A.readOnly ? '' : `<button type="button" class="icon-btn" data-tdel="${e.id}" aria-label="Remove ${fmtH(e.minutes)} on ${D.fmt(e.date)}">✕</button>`}</li>`;
    function timeHead(it) {
        const used = A.timeOf(it), est = Number(it.estHours) || 0;
        const pct = est ? Math.min(100, used / (est * 60) * 100) : 0, over = est && used > est * 60;
        return `<div class="ed-sec-head"><h3 id="timeH">⏱ Time</h3><span class="muted small">${fmtH(used)} logged${est ? ` of ${est}h estimate${over ? ` · <b style="color: var(--bad)">${fmtH(used - est * 60)} over</b>` : ''}` : ''}</span></div>
            ${est ? `<div class="bar" style="margin-bottom: 0.5rem;"><div style="width:${pct}%; background: ${over ? 'var(--bad)' : 'var(--accent)'}"></div></div>` : ''}`;
    }
    function timeSection(it) {
        if (!it || !A.F.time) return '';
        const t = timer(), running = t && t.pid === A.P.id && t.itemId === it.id;
        const me = meOrFirst(it);
        return `<section class="ed-sec" id="timeSec" aria-labelledby="timeH">
            <div id="timeHead">${timeHead(it)}</div>
            <ul class="ed-time" id="edTime">${(it.time || []).slice().sort((a, b) => b.date.localeCompare(a.date)).map(entryRow).join('')}</ul>
            ${A.readOnly ? '' : `<div class="t-add">
                <input class="input" id="tHours" placeholder="e.g. 1.5 or 1h 30m" aria-label="Time spent" autocomplete="off">
                <input class="input" type="date" id="tDate" value="${D.todayISO()}" aria-label="Date">
                <select class="select" id="tWho" aria-label="Who">${A.P.members.map(m => `<option value="${m.id}" ${m.id === me ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
                <input class="input" id="tNote" maxlength="200" placeholder="Note (optional)" aria-label="Note">
                <button type="button" class="btn btn-ghost btn-sm" id="tLog">Log time</button>
                <button type="button" class="btn btn-sm ${running ? 'btn-danger' : 'btn-ghost'}" id="tTimer">${running ? '■ Stop timer' : '▶ Start timer'}</button>
                <label class="small t-est">Estimate <input class="input" type="number" min="0" max="999" step="0.5" id="tEst" value="${it.estHours ?? ''}" placeholder="h" aria-label="Estimated hours"> h</label>
            </div>`}
        </section>`;
    }
    function refreshEditorTime(it) {
        const head = document.getElementById('timeHead'), list = document.getElementById('edTime');
        if (!head || document.getElementById('itemDialog').dataset.id !== it.id) return;
        head.innerHTML = timeHead(it);
        list.innerHTML = (it.time || []).slice().sort((a, b) => b.date.localeCompare(a.date)).map(entryRow).join('');
        const t = timer(), running = t && t.pid === A.P.id && t.itemId === it.id, b = document.getElementById('tTimer');
        if (b) { b.textContent = running ? '■ Stop timer' : '▶ Start timer'; b.className = `btn btn-sm ${running ? 'btn-danger' : 'btn-ghost'}`; }
    }
    function wireTime(it) {
        if (!it || !document.getElementById('timeSec')) return;
        const log = () => {
            const hIn = document.getElementById('tHours');
            const min = parseTime(hIn.value);
            if (!min || Number.isNaN(min)) { toast('Enter the time spent, e.g. 1.5 or 1h 30m.', 'warn'); hIn.focus(); return; }
            if (min > 24 * 60) { toast('That is more than 24 hours in one entry.', 'warn'); return; }
            const date = document.getElementById('tDate').value || D.todayISO();
            (it.time = it.time || []).push({ id: PMT.uid('t_'), memberId: document.getElementById('tWho').value || null, date, minutes: min, note: document.getElementById('tNote').value.trim(), at: new Date().toISOString() });
            hIn.value = ''; document.getElementById('tNote').value = '';
            A.commit(`Logged ${fmtH(min)} on "${it.title}"`);
            refreshEditorTime(it);
            document.getElementById('tHours')?.focus();
        };
        document.getElementById('tLog')?.addEventListener('click', log);
        ['tHours', 'tNote'].forEach(id => document.getElementById(id)?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); log(); } }));
        document.getElementById('tTimer')?.addEventListener('click', () => {
            const t = timer();
            if (t && t.pid === A.P.id && t.itemId === it.id) stopTimer(); else { startTimer(it); refreshEditorTime(it); }
        });
        document.getElementById('tEst')?.addEventListener('change', e => {
            const v = e.target.value === '' ? null : Math.max(0, Number(e.target.value));
            it.estHours = v;
            A.commit();
            refreshEditorTime(it);
        });
        document.getElementById('edTime').addEventListener('click', e => {
            const del = e.target.closest('[data-tdel]');
            if (!del) return;
            it.time = (it.time || []).filter(x => x.id !== del.dataset.tdel);
            A.commit();
            refreshEditorTime(it);
        });
    }

    // GitHub commits / pull requests the server linked to this task
    function devSection(it) {
        const list = it?.dev || [];
        if (!list.length) return '';
        const ico = { merged: '🟣', open: '🟢', closed: '⚪', pushed: '⬆' };
        return `<section class="ed-sec" aria-labelledby="devH"><div class="ed-sec-head"><h3 id="devH">🐙 GitHub</h3><span class="muted small">${list.length} linked</span></div>
            <ul class="ed-links">${list.slice().reverse().map(d => `<li><a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">${ico[d.state] || '🔗'} ${d.kind === 'pr' ? 'PR' : 'Commit'} ${esc(d.ref)}: ${esc(d.title)}</a><span class="muted small">${esc(d.by || '')} · ${esc(d.state)}</span></li>`).join('')}</ul></section>`;
    }

    const baseExtras = A.editorExtras, baseWire = A.wireExtras;
    A.editorExtras = (it, isSub) => timeSection(it) + devSection(it) + baseExtras(it, isSub);
    A.wireExtras = it => { baseWire(it); wireTime(it); };

    // ─── Timesheets page ───
    const TS = () => (A.state.ts = A.state.ts || { week: weekStart(D.todayISO()), who: A.myMemberId() || 'all', extra: [] });
    function entriesIn(from, to, who) {
        return A.work().flatMap(i => (i.time || []).filter(e => e.date >= from && e.date <= to && (who === 'all' || e.memberId === who)).map(e => ({ e, i })));
    }
    A.register('time', {
        render() {
            const s = TS(), P = A.P;
            const days = Array.from({ length: 7 }, (_, k) => D.addDays(s.week, k));
            const end = days[6], today = D.todayISO();
            const list = entriesIn(s.week, end, s.who);
            // Rows: person + task with time this week, plus rows the user added
            const rows = new Map();
            const addRow = (memberId, itemId) => { const k = `${memberId}|${itemId}`; if (!rows.has(k) && A.item(itemId)) rows.set(k, { memberId, item: A.item(itemId) }); };
            list.forEach(({ e, i }) => addRow(e.memberId, i.id));
            s.extra.filter(x => x.week === s.week && (s.who === 'all' || x.memberId === s.who)).forEach(x => addRow(x.memberId, x.itemId));
            const cell = (r, day) => A.timeOf(r.item, e => e.memberId === r.memberId && e.date === day);
            const ro = A.readOnly ? 'disabled' : '';
            const sorted = [...rows.values()].sort((a, b) => (A.member(a.memberId)?.name || '').localeCompare(A.member(b.memberId)?.name || '') || (a.item.number || 0) - (b.item.number || 0));
            const dayTotal = day => sorted.reduce((n, r) => n + cell(r, day), 0);
            const weekTotal = days.reduce((n, d) => n + dayTotal(d), 0);
            const body = sorted.map(r => {
                const tot = days.reduce((n, d) => n + cell(r, d), 0);
                return `<tr>${s.who === 'all' ? `<td class="ts-who">${avatar(A.member(r.memberId), 22)} ${esc(A.member(r.memberId)?.name || '—')}</td>` : ''}
                    <td class="ts-task"><button class="linklike" data-act="openItem" data-id="${r.item.id}"><span class="key">${A.keyOf(r.item)}</span> ${esc(r.item.title)}</button></td>
                    ${days.map(d => `<td class="ts-c ${d === today ? 'today' : ''}"><input class="sh-in ts-in" inputmode="decimal" value="${dec(cell(r, d))}" data-change="tsCell" data-m="${r.memberId}" data-id="${r.item.id}" data-v="${d}" aria-label="Hours on ${D.fmt(d)} for ${A.keyOf(r.item)}" ${ro}></td>`).join('')}
                    <td class="ts-tot"><b>${fmtH(tot)}</b></td></tr>`;
            }).join('');
            // People summary for the week (always the whole team)
            const all = entriesIn(s.week, end, 'all');
            const perPerson = P.members.map(m => ({ m, min: all.filter(x => x.e.memberId === m.id).reduce((n, x) => n + x.e.minutes, 0) })).filter(x => x.min || s.who === 'all');
            const maxP = Math.max(40 * 60, ...perPerson.map(x => x.min));
            // Estimate vs actual (all time)
            const tracked = A.work().filter(i => (i.time || []).length || i.estHours).map(i => ({ i, used: A.timeOf(i), est: (Number(i.estHours) || 0) * 60 })).sort((a, b) => b.used - a.used);
            const tasks = A.work().filter(i => i.status !== 'done');
            const label = `${D.fmt(s.week)} – ${D.fmt(end, { day: 'numeric', month: 'short', year: 'numeric' })}`;
            return {
                sub: `Week of ${label} · ${fmtH(weekTotal)} logged${s.who === 'all' ? ' by the team' : ` by ${esc(A.member(s.who)?.name || '')}`}`,
                html: `<div class="view-head"><div class="toolbar">
                        <button class="btn btn-ghost btn-sm" data-act="tsWeek" data-v="-7" aria-label="Previous week">←</button>
                        <button class="btn btn-ghost btn-sm" data-act="tsWeek" data-v="0">This week</button>
                        <button class="btn btn-ghost btn-sm" data-act="tsWeek" data-v="7" aria-label="Next week">→</button>
                        <strong class="small">${label}</strong>
                    </div><div class="toolbar">
                        <label class="sr-only" for="tsWho">Whose timesheet</label>
                        <select class="select" id="tsWho" data-change="tsWho" style="width: auto;"><option value="all" ${s.who === 'all' ? 'selected' : ''}>👥 Whole team</option>${P.members.map(m => `<option value="${m.id}" ${s.who === m.id ? 'selected' : ''}>${esc(m.name)}${m.id === A.myMemberId() ? ' (you)' : ''}</option>`).join('')}</select>
                        <button class="btn btn-ghost btn-sm" data-act="tsCsv">⬇ Export CSV</button>
                    </div></div>
                    <div class="card" style="padding: 0; overflow: hidden;"><div class="sh-wrap"><table class="sheet ts">
                        <thead><tr>${s.who === 'all' ? '<th>Person</th>' : ''}<th>Task</th>${days.map(d => `<th class="ts-c ${d === today ? 'today' : ''}">${D.toDate(d).toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' })}<small>${D.fmt(d)}</small></th>`).join('')}<th class="ts-tot">Total</th></tr></thead>
                        <tbody>${body || `<tr><td colspan="${s.who === 'all' ? 10 : 9}" class="muted small" style="padding: 1rem;">No time logged this week. Add a row below, open a task and use ⏱ Time, or start a timer.</td></tr>`}</tbody>
                        <tfoot><tr>${s.who === 'all' ? '<td></td>' : ''}<td><b>Total</b></td>${days.map(d => `<td class="ts-c ${d === today ? 'today' : ''}"><b>${dayTotal(d) ? fmtH(dayTotal(d)) : ''}</b></td>`).join('')}<td class="ts-tot"><b>${fmtH(weekTotal)}</b></td></tr></tfoot>
                    </table></div>
                    ${A.readOnly ? '' : `<form class="ts-add" data-form="tsAdd"><span class="small"><strong>＋ Add a row</strong></span>
                        ${s.who === 'all' ? `<select class="select" name="memberId" aria-label="Person" required>${P.members.map(m => `<option value="${m.id}" ${m.id === A.myMemberId() ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>` : ''}
                        <select class="select" name="itemId" aria-label="Task" required><option value="">Choose a task…</option>${tasks.map(i => `<option value="${i.id}">${A.keyOf(i)} ${esc(i.title)}</option>`).join('')}</select>
                        <button class="btn btn-ghost btn-sm" type="submit">Add row</button><span class="muted small">Type hours in a cell: 1.5, 1h 30m, or 1:30</span></form>`}
                    </div>
                    <div class="grid grid-2" style="margin-top: 1rem; align-items: start;">
                        <div class="card"><h3>👥 This week by person</h3>
                            ${perPerson.length ? perPerson.map(x => `<div class="usage-row"><span>${avatar(x.m, 20)} ${esc(x.m.name)}</span><span class="bar"><span style="width:${x.min / maxP * 100}%"></span></span><b>${fmtH(x.min)}</b></div>`).join('') : '<p class="muted small">Nothing logged.</p>'}
                            <p class="muted small" style="margin-top: 0.5rem;">Bar length is out of a 40-hour week.</p></div>
                        <div class="card"><h3>🎯 Estimate vs actual</h3>
                            ${tracked.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Task</th><th>Estimate</th><th>Logged</th><th></th></tr></thead><tbody>${tracked.slice(0, 15).map(({ i, used, est }) => `<tr><td><button class="linklike" data-act="openItem" data-id="${i.id}"><span class="key">${A.keyOf(i)}</span> ${esc(i.title)}</button></td><td>${est ? fmtH(est) : '<span class="muted">—</span>'}</td><td>${fmtH(used)}</td><td>${est ? (used > est ? `<span class="pill" style="color: var(--bad)">${Math.round(used / est * 100)}%</span>` : `<span class="pill">${Math.round(used / est * 100)}%</span>`) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">Add an estimate in hours on a task (⏱ Time section) to compare it with the time logged.</p>'}
                        </div></div>`
            };
        }
    });
    A.action('tsWeek', el => { const s = TS(), n = Number(el.dataset.v); s.week = n ? D.addDays(s.week, n) : weekStart(D.todayISO()); A.render(); });
    A.action('tsWho', el => { TS().who = el.value; A.render(); });
    A.action('tsAdd', (form, v) => {
        const s = TS(), memberId = v.memberId || s.who;
        if (!v.itemId || !memberId || memberId === 'all') return;
        s.extra.push({ week: s.week, memberId, itemId: v.itemId });
        A.render();
    });
    A.action('tsCell', el => {
        const it = A.item(el.dataset.id), memberId = el.dataset.m, date = el.dataset.v;
        const min = parseTime(el.value);
        if (Number.isNaN(min) || min > 24 * 60) { toast('Enter hours like 1.5, 1h 30m, or 1:30 (up to 24h).', 'warn'); A.render(); return; }
        const old = (it.time || []).filter(e => e.memberId === memberId && e.date === date);
        it.time = (it.time || []).filter(e => !old.includes(e));
        if (min) it.time.push({ id: PMT.uid('t_'), memberId, date, minutes: min, note: old.map(e => e.note).filter(Boolean).join('; ').slice(0, 200), at: new Date().toISOString() });
        A.commit(`Timesheet: ${fmtH(min)} on "${it.title}" for ${A.member(memberId)?.name || 'someone'} on ${D.fmt(date)}`);
    });
    A.action('tsCsv', () => {
        const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const rows = A.work().flatMap(i => (i.time || []).map(e => [e.date, A.member(e.memberId)?.name || '', A.keyOf(i), i.title, (e.minutes / 60).toFixed(2), e.note || '']));
        rows.sort((a, b) => a[0].localeCompare(b[0]));
        const csv = [['Date', 'Person', 'Task', 'Title', 'Hours', 'Note'], ...rows].map(r => r.map(q).join(',')).join('\n');
        const safe = A.P.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'project';
        PMT.ui.download(`${safe}-timesheet.csv`, csv, 'text/csv');
        toast(`Exported ${rows.length} time entr${rows.length === 1 ? 'y' : 'ies'}`, 'good');
    });
})();
