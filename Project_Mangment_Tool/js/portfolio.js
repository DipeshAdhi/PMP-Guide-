/* ===================================================================
   Dashboard across all projects (projects page → Dashboard tab)
   Health of every project, work due soon or overdue, people's load
   across projects, and hours logged this week.
   =================================================================== */
(function () {
    const { esc, avatar } = PMT.ui;
    const D = PMT.dates;
    const state = { scope: 'all', mine: false, loaded: null };

    const assignees = i => { const ids = Object.entries(i.raci || {}).filter(([, v]) => v === 'R').map(([k]) => k); if (i.assigneeId && !ids.includes(i.assigneeId)) ids.unshift(i.assigneeId); return ids; };
    const reached = (P, m) => m.itemIds?.length && m.itemIds.every(id => P.items.find(x => x.id === id)?.status === 'done');
    const weekStart = iso => { const d = D.toDate(iso); return D.addDays(iso, -((d.getUTCDay() + 6) % 7)); };
    const fmtH = min => !min ? '0h' : `${Math.round(min / 6) / 10}h`;
    const personKey = m => (m.email && !/@example\.com$/i.test(m.email) ? m.email.toLowerCase() : `name:${(m.name || '').trim().toLowerCase()}`);

    function analyse(P, summary) {
        const today = D.todayISO(), wk = weekStart(today), wkEnd = D.addDays(wk, 6), soon = D.addDays(today, 7);
        const work = (P.items || []).filter(i => i.kind !== 'group');
        const open = work.filter(i => i.status !== 'done');
        const done = work.length - open.length;
        const pct = work.length ? Math.round(done / work.length * 100) : 0;
        const overdue = open.filter(i => i.dueDate && i.dueDate < today);
        const dueSoon = open.filter(i => i.dueDate && i.dueDate >= today && i.dueDate <= soon);
        const ms = (P.milestones || []).filter(m => m.targetDate && !reached(P, m)).sort((a, b) => a.targetDate.localeCompare(b.targetDate));
        const lateMs = ms.filter(m => m.targetDate < today);
        const nextMs = ms.find(m => m.targetDate >= today) || null;
        const risks = (P.risks || []).filter(r => r.status === 'open').length;
        const hours = work.reduce((n, i) => n + (i.time || []).filter(e => e.date >= wk && e.date <= wkEnd).reduce((a, e) => a + (e.minutes || 0), 0), 0);
        let expected = null;
        if (P.endDate && P.startDate && P.endDate > P.startDate) expected = Math.max(0, Math.min(100, Math.round(D.daysBetween(P.startDate, today) / D.daysBetween(P.startDate, P.endDate) * 100)));
        const why = [];
        let health = 'green';
        const flag = (lvl, text) => { why.push(text); if (lvl === 'red' || health === 'green') health = lvl; };
        if (P.endDate && P.endDate < today && open.length) flag('red', `Past the target date (${D.fmt(P.endDate)})`);
        if (lateMs.length) flag('red', `${lateMs.length} milestone${lateMs.length > 1 ? 's' : ''} late`);
        if (overdue.length >= 3) flag('red', `${overdue.length} tasks overdue`);
        else if (overdue.length) flag('amber', `${overdue.length} task${overdue.length > 1 ? 's' : ''} overdue`);
        if (expected != null && expected - pct > 15) flag('amber', `${pct}% done, ${expected}% of the time used`);
        if (!work.length) { health = 'none'; why.push('No work yet'); }
        if (health === 'green') why.push('On track');
        return { P, s: summary, work, open, done, pct, overdue, dueSoon, nextMs, lateMs, risks, hours, expected, health, why };
    }

    async function load() {
        const list = await PMT.store.list();
        const docs = await Promise.all(list.slice(0, 60).map(s => PMT.store.get(s.id).then(P => P ? analyse(normalize(P), s) : null).catch(() => null)));
        return docs.filter(Boolean);
    }
    function normalize(P) {
        ['items', 'members', 'milestones', 'risks'].forEach(k => { if (!Array.isArray(P[k])) P[k] = []; });
        return P;
    }

    const myEmail = () => (PMT.cloud && PMT.user?.email ? PMT.user.email.toLowerCase() : null);
    const isMine = (a, i) => { const e = myEmail(); return !!e && assignees(i).some(id => (a.P.members.find(m => m.id === id)?.email || '').toLowerCase() === e); };
    const keyOf = (P, i) => `${P.key || 'TASK'}-${i.number || ''}`;
    const link = (a, i) => `project.html?id=${encodeURIComponent(a.P.id)}${i ? `&item=${encodeURIComponent(i.id)}` : ''}`;

    function render(el) {
        const all = state.loaded;
        const companies = [...new Map(all.filter(a => a.s.companyId).map(a => [a.s.companyId, a.s.companyName])).entries()];
        const shown = all.filter(a => state.scope === 'all' || (state.scope === 'personal' ? !a.s.companyId : a.s.companyId === state.scope));
        if (!all.length) { el.innerHTML = '<div class="card empty"><div class="big">📊</div><h3>No projects yet</h3><p>Create a project and the dashboard fills in by itself.</p></div>'; return; }
        const sum = f => shown.reduce((n, a) => n + f(a), 0);
        const today = D.todayISO();
        const RANK = { red: 0, amber: 1, green: 2, none: 3 };
        const rows = shown.slice().sort((a, b) => RANK[a.health] - RANK[b.health] || b.overdue.length - a.overdue.length);
        // Work due: overdue first, then the next 7 days
        let due = shown.flatMap(a => [...a.overdue, ...a.dueSoon].map(i => ({ a, i })));
        if (state.mine) due = due.filter(x => isMine(x.a, x.i));
        due.sort((x, y) => x.i.dueDate.localeCompare(y.i.dueDate));
        // People across projects
        const people = new Map();
        shown.forEach(a => {
            const wk = weekStart(today), wkEnd = D.addDays(wk, 6);
            a.P.members.forEach(m => {
                const k = personKey(m);
                const p = people.get(k) || { name: m.name, id: k, projects: new Set(), open: 0, overdue: 0, min: 0 };
                p.projects.add(a.P.id);
                a.open.forEach(i => { if (assignees(i).includes(m.id)) { p.open++; if (i.dueDate && i.dueDate < today) p.overdue++; } });
                a.work.forEach(i => (i.time || []).forEach(e => { if (e.memberId === m.id && e.date >= wk && e.date <= wkEnd) p.min += e.minutes || 0; }));
                people.set(k, p);
            });
        });
        const ppl = [...people.values()].filter(p => p.open || p.min).sort((a, b) => b.open - a.open || b.min - a.min);
        const maxOpen = Math.max(1, ...ppl.map(p => p.open));
        const tiles = [
            ['Projects', shown.length, `${shown.filter(a => a.health === 'red').length} off track · ${shown.filter(a => a.health === 'amber').length} at risk`],
            ['Open tasks', sum(a => a.open.length), `${sum(a => a.done)} done in total`],
            ['Overdue', sum(a => a.overdue.length), 'across all projects', sum(a => a.overdue.length) ? 'bad' : ''],
            ['Due in 7 days', sum(a => a.dueSoon.length), 'not done yet'],
            ['Hours this week', fmtH(sum(a => a.hours)), 'from timesheets']
        ];
        el.innerHTML = `
            ${companies.length ? `<div class="seg small" role="radiogroup" aria-label="Which projects" style="margin-bottom: 1rem;">
                ${[['all', 'All projects'], ['personal', '👤 Personal'], ...companies.map(([id, n]) => [id, `🏢 ${n}`])].map(([k, l]) => `<button role="radio" aria-checked="${state.scope === k}" data-scope="${esc(k)}">${esc(l)}</button>`).join('')}</div>` : ''}
            <div class="pf-tiles">${tiles.map(([l, v, sub, cls]) => `<div class="pf-tile ${cls || ''}"><span class="pf-l">${l}</span><b>${v}</b><span class="muted small">${sub}</span></div>`).join('')}</div>
            <div class="card" style="padding: 0; overflow: hidden; margin-top: 1rem;"><div class="sh-wrap"><table class="sheet pf-table">
                <thead><tr><th class="sh-h">Health</th><th>Project</th><th>Progress</th><th>Overdue</th><th>Due 7 days</th><th>Next milestone</th><th>Target date</th><th>Open risks</th><th>Hours (week)</th></tr></thead>
                <tbody>${rows.map(a => `<tr>
                    <td class="sh-h"><span class="hdot ${a.health === 'none' ? '' : a.health}" role="img" aria-label="${esc(a.why.join('; '))}" title="${esc(a.why.join(' · '))}"></span></td>
                    <td><a href="${link(a)}"><strong>${esc(a.P.name)}</strong></a><div class="muted small">${PMT.methodIcon(a.P.method)} ${esc(PMT.methodName(a.P.method))}${a.s.companyName ? ` · 🏢 ${esc(a.s.companyName)}` : ''} · ${esc(a.why[0])}</div></td>
                    <td style="min-width: 9rem;"><span class="pf-bar" title="${a.pct}% of tasks done"><span style="width:${a.pct}%"></span>${a.expected != null ? `<i style="left:${a.expected}%" title="Time used"></i>` : ''}</span> <span class="small">${a.pct}%${a.expected != null ? ` <span class="muted">/ ${a.expected}% time</span>` : ''}</span></td>
                    <td>${a.overdue.length ? `<b style="color: var(--bad)">${a.overdue.length}</b>` : '<span class="muted">0</span>'}</td>
                    <td>${a.dueSoon.length || '<span class="muted">0</span>'}</td>
                    <td class="small">${a.lateMs.length ? `<span style="color: var(--bad)">◆ ${esc(a.lateMs[0].name)} (late)</span>` : a.nextMs ? `◆ ${esc(a.nextMs.name)} <span class="muted">${D.fmt(a.nextMs.targetDate)}</span>` : '<span class="muted">—</span>'}</td>
                    <td class="small">${a.P.endDate ? D.fmt(a.P.endDate, { day: 'numeric', month: 'short', year: 'numeric' }) : '<span class="muted">—</span>'}</td>
                    <td>${a.risks || '<span class="muted">0</span>'}</td>
                    <td>${a.hours ? fmtH(a.hours) : '<span class="muted">—</span>'}</td></tr>`).join('')}</tbody></table></div></div>
            <div class="grid grid-2" style="margin-top: 1rem; align-items: start;">
                <div class="card"><div class="pf-cardhead"><h3>⏰ Overdue and due this week</h3>${myEmail() ? `<label class="small check-row"><input type="checkbox" id="pfMine" ${state.mine ? 'checked' : ''}> <span>Only mine</span></label>` : ''}</div>
                    ${due.length ? `<ul class="pf-due">${due.slice(0, 40).map(({ a, i }) => `<li><a href="${link(a, i)}"><span class="key">${esc(keyOf(a.P, i))}</span> ${esc(i.title)}</a>
                        <span class="muted small">${esc(a.P.name)}</span>
                        <span class="small" style="${i.dueDate < today ? 'color: var(--bad); font-weight: 700' : ''}">${i.dueDate < today ? `${D.daysBetween(i.dueDate, today)}d late` : i.dueDate === today ? 'Today' : D.fmt(i.dueDate)}</span>
                        <span class="pf-who">${assignees(i).slice(0, 2).map(id => avatar(a.P.members.find(m => m.id === id), 20)).join('')}</span></li>`).join('')}</ul>${due.length > 40 ? `<p class="muted small">…and ${due.length - 40} more</p>` : ''}` : `<p class="muted small">${state.mine ? 'Nothing of yours is overdue or due this week. 🎉' : 'Nothing overdue or due this week.'}</p>`}
                </div>
                <div class="card"><h3>👥 People across projects</h3>
                    ${ppl.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Person</th><th>Open tasks</th><th>Overdue</th><th>Projects</th><th>Hours</th></tr></thead><tbody>${ppl.slice(0, 30).map(p => `<tr>
                        <td style="white-space: nowrap;">${avatar({ id: p.id, name: p.name }, 22)} ${esc(p.name)}</td>
                        <td><span class="bar" style="display: inline-block; width: 4rem; vertical-align: middle;"><span style="display: block; height: 100%; width:${p.open / maxOpen * 100}%; background: ${p.open > 8 ? 'var(--bad)' : 'var(--accent)'}"></span></span> ${p.open}</td>
                        <td>${p.overdue ? `<b style="color: var(--bad)">${p.overdue}</b>` : '<span class="muted">0</span>'}</td><td>${p.projects.size}</td><td>${p.min ? fmtH(p.min) : '<span class="muted">—</span>'}</td></tr>`).join('')}</tbody></table></div>
                        <p class="muted small" style="margin-top: 0.5rem;">People are matched across projects by email (or by name when there is no email).</p>` : '<p class="muted small">Assign work to people to see their load here.</p>'}
                </div></div>`;
        el.querySelectorAll('[data-scope]').forEach(b => b.addEventListener('click', () => { state.scope = b.dataset.scope; render(el); }));
        el.querySelector('#pfMine')?.addEventListener('change', e => { state.mine = e.target.checked; render(el); });
    }

    PMT.renderPortfolio = async el => {
        el.innerHTML = '<div class="card"><p class="muted">Loading every project…</p></div>';
        try { state.loaded = await load(); render(el); }
        catch (e) { el.innerHTML = `<div class="card empty"><h3>Could not load the dashboard</h3><p>${esc(e.userMessage || e.message || 'Try again in a moment.')}</p></div>`; }
    };
})();
