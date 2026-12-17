/* ===================================================================
   View: Gantt chart, Jira-style.
   Left: a simple issue list (key, summary, status, assignee, start, due, ✓).
   Right: bars on the calendar.
     • drag a bar to move it, drag its ends to change start/due
     • drag across an empty row to set dates (a click gives 3 working days)
     • drag the ● at a bar's end onto another bar to add a dependency
     • click an arrow to remove a dependency (red = broken)
   Subtasks nest under their parent; ＋ adds one. TeamGantt-style adding:
   "＋ Add task" rows under each deliverable, "＋ Add deliverable" and
   "＋ Add milestone" rows, drag across an empty row to draw its dates,
   and drag a milestone ◆ to move it.
   =================================================================== */
(function () {
    const A = PMT.app;
    const { esc, toast, STATUS } = PMT.ui;
    const D = PMT.dates;
    const ROW = 44;
    const ZOOM = { days: 34, weeks: 18, months: 6 };
    const TYPE_ICON = { group: 't-epic', story: 't-story', bug: 't-bug', task: 't-task' };

    A.state.ganttZoom = A.state.ganttZoom || 'weeks';
    A.state.collapsed = A.state.collapsed || {};
    // Table columns: width is adjustable by dragging the header edge; remembered per browser
    const COLS = [
        { k: 'key', label: 'Key', min: 44, max: 160, def: 66 },
        { k: 'sum', label: 'Summary', min: 100, max: 900, def: 280 },
        { k: 'status', label: 'Status', min: 70, max: 200, def: 112, field: true },
        { k: 'who', label: 'Assignee', min: 56, max: 220, def: 100, field: true },
        { k: 'start', label: 'Start', min: 52, max: 160, def: 76, field: true },
        { k: 'due', label: 'Due', min: 52, max: 160, def: 76, field: true }
    ];
    const PREFS = 'pmt_gantt_prefs';
    const prefs = (() => { try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch (e) { return {}; } })();
    const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify({ cols: A.state.gCols, mode: A.state.gMode, color: A.state.gColor, avail: A.state.gAvail, ms: A.state.gMs })); } catch (e) {} };
    // TeamGantt-style options: colour bars by status / deliverable / person; availability strip under the chart
    A.state.gColor = prefs.color || 'status';
    A.state.gAvail = prefs.avail !== false;
    A.state.gMs = prefs.ms !== false;
    A.state.gCols = Object.assign(Object.fromEntries(COLS.map(c => [c.k, c.def])), prefs.cols || {});
    // 'list' = table only (like Jira's list), 'both' = table + chart, 'chart' = key + summary + chart
    A.state.gMode = prefs.mode || (window.innerWidth < 900 ? 'list' : 'chart');
    // Width of the table: fixed bits (expand, type, ＋, done, gaps, padding) + the columns
    function leftWidth(showFields) {
        const c = A.state.gCols;
        return (showFields ? 205 : 172) + c.key + c.sum + (showFields ? c.status + c.who + c.start + c.due : 0);
    }
    A.state.gSearch = '';
    A.state.addSubFor = null;
    A.state.gScroll = null;

    const mondayOf = iso => D.addDays(iso, -((D.toDate(iso).getUTCDay() + 6) % 7));
    let ctx = null; // geometry of the last render, used by drag handlers

    // ─── Rows: groups → items → subtasks, plus inline "create" rows ───
    function buildRows() {
        const rows = [];
        const q = A.state.gSearch.trim().toLowerCase();
        const who = A.state.who;
        const matches = i => (!q || `${A.keyOf(i)} ${i.title}`.toLowerCase().includes(q)) && (!who || (who === 'none' ? !i.assigneeId : i.assigneeId === who));
        const visible = i => matches(i) || A.subtasksOf(i.id).some(visible);
        const filtering = !!(q || who);
        const pushItem = (i, depth) => {
            if (!visible(i)) return;
            const kids = A.subtasksOf(i.id);
            const open = !A.state.collapsed[i.id] || filtering;
            rows.push({ kind: 'item', item: i, depth, kids: kids.length, open });
            if (open) kids.forEach(k => pushItem(k, depth + 1));
            if (A.state.addSubFor === i.id) rows.push({ kind: 'create', parentId: i.id, depth: depth + 1, label: `Add a subtask to ${A.keyOf(i)}` });
        };
        A.groups().forEach(g => {
            const kids = A.childrenOf(g.id);
            if (filtering && !kids.some(visible)) return;
            const open = !A.state.collapsed[g.id] || filtering;
            rows.push({ kind: 'group', item: g, depth: 0, kids: kids.length, open });
            if (open) {
                kids.forEach(k => pushItem(k, 1));
                if (!filtering && !A.readOnly) rows.push({ kind: 'create', parentId: g.id, depth: 1, label: 'Add task' });
            }
        });
        const loose = A.ranked().filter(i => !i.parentId || !A.item(i.parentId));
        if (A.groups().length && loose.some(visible)) rows.push({ kind: 'label', text: `Not in a ${A.groupWord().toLowerCase()}` });
        loose.forEach(i => pushItem(i, 0));
        if (!filtering && !A.readOnly) {
            rows.push({ kind: 'create', parentId: null, depth: 0, label: A.groups().length ? `Add task (not in a ${A.F.wbs ? 'deliverable' : 'epic'})` : 'Add task' });
            rows.push({ kind: 'createGroup', depth: 0, label: `Add ${A.F.wbs ? 'deliverable' : 'epic'}` });
        }
        return rows;
    }

    // Milestones as their own rows (like MS Project): each sits right after the
    // deliverable holding the last piece of work it waits for; the rest go at the end.
    function placeMilestones(rows) {
        const list = A.P.milestones.filter(m => m.targetDate).sort((a, b) => a.targetDate.localeCompare(b.targetDate));
        const at = {};
        const idxOf = {};
        rows.forEach((r, k) => { if (r.item) idxOf[r.item.id] = k; });
        const blockEnd = k => {
            const top = rows[k];
            if (top.kind === 'item' && top.depth === 0) { while (rows[k + 1] && rows[k + 1].depth > 0 && rows[k + 1].kind !== 'group') k++; return k; }
            while (rows[k + 1] && !['group', 'createGroup', 'label'].includes(rows[k + 1].kind) && !(rows[k + 1].kind === 'create' && rows[k + 1].depth <= 1) && !(rows[k + 1].kind === 'item' && rows[k + 1].depth === 0)) k++;
            return k;
        };
        const tail = [];
        list.forEach(m => {
            const ks = m.itemIds.map(id => idxOf[id]).filter(k => k != null);
            if (!ks.length) { tail.push(m); return; }
            const k = blockEnd(Math.max(...ks));
            (at[k] = at[k] || []).push(m);
        });
        Object.keys(at).map(Number).sort((a, b) => b - a).forEach(k => rows.splice(k + 1, 0, ...at[k].map(ms => ({ kind: 'ms', ms, depth: rows[k].depth > 0 ? 1 : 0 }))));
        // End of the list: milestones with no visible work, then the add row
        let end = rows.length;
        while (end > 0 && ['create', 'createGroup'].includes(rows[end - 1].kind) && rows[end - 1].depth === 0) end--;
        rows.splice(end, 0, ...tail.map(ms => ({ kind: 'ms', ms, depth: 0 })));
        if (!A.readOnly) rows.push({ kind: 'msCreate', depth: 0 });
    }

    // Every work item under a group or item (for roll-ups)
    function descendants(id) {
        const out = [];
        const walk = pid => A.work().filter(i => i.parentId === pid).forEach(c => { out.push(c); walk(c.id); });
        walk(id);
        return out;
    }

    // Bar colour: status (default, by CSS class), the deliverable it belongs to, or the person doing it
    function topGroup(i) { let p = A.item(i.parentId); while (p && p.kind !== 'group') p = A.item(p.parentId); return p; }
    function barColor(i) {
        if (A.state.gColor === 'group') { const g = topGroup(i); return g ? PMT.ui.colorFor(g.id) : '#9B9A97'; }
        if (A.state.gColor === 'person') return i.assigneeId ? PMT.ui.colorFor(i.assigneeId) : '#9B9A97';
        return '';
    }

    // Availability (like TeamGantt): per person and week, how many working days of tasks overlap that week
    function availability(s, start, total, dayW, x) {
        const weeks = [];
        for (let k = 0; k < total; k += 7) weeks.push(D.addDays(start, k));
        const open = A.work().filter(i => i.status !== 'done' && s.byId[i.id]);
        const rows = A.P.members.map(m => {
            const mine = open.filter(i => A.isAssigned(i, m.id));
            const cells = weeks.map(w => {
                const wEnd = D.addDays(w, 4);   // Monday–Friday
                let days = 0, n = 0;
                mine.forEach(i => {
                    const t = s.byId[i.id];
                    const a = t.startDate > w ? t.startDate : w, b = t.endDate < wEnd ? t.endDate : wEnd;
                    if (a <= b) { n++; days += D.workdaysInRange ? D.workdaysInRange(a, b).length : D.daysBetween(a, b) + 1; }
                });
                return { w, n, load: days / 5 };
            });
            return { m, cells };
        });
        return rows.map(({ m, cells }) => `<div class="jt-row jt-av-row"><div class="jt-left"><span class="jt-chev"></span>${PMT.ui.avatar(m, 22)}<span class="jt-av-name">${esc(m.name)}</span></div>
            <div class="jt-track" style="width:${total * dayW}px">${cells.filter(c => c.n).map(c => `<span class="jt-av ${c.load > 1.2 ? 'over' : c.load > 0.8 ? 'full' : ''}" style="left:${x(c.w) + 2}px; width:${7 * dayW - 4}px" title="${esc(m.name)}, week of ${D.fmt(c.w)}: ${c.n} task${c.n === 1 ? '' : 's'}, ${Math.round(c.load * 100)}% of the week${c.load > 1.2 ? ' (overloaded)' : ''}">${dayW * 7 >= 60 ? `${c.n} · ${Math.round(c.load * 100)}%` : c.n}</span>`).join('')}</div></div>`).join('');
    }

    // Milestones on the Gantt: two lanes, and each name stops before the next diamond in its lane
    function msLanes(list, x, dayW) {
        const sorted = list.slice().sort((a, b) => a.targetDate.localeCompare(b.targetDate));
        const end = [-Infinity, -Infinity], out = [];
        sorted.forEach(m => {
            const mx = x(m.targetDate) + dayW / 2;
            const lane = mx - 10 > end[0] ? 0 : mx - 10 > end[1] ? 1 : (end[0] <= end[1] ? 0 : 1);
            const w = Math.min(190, 8 + m.name.length * 6.6);
            end[lane] = mx + 20 + w;
            out.push({ m, lane, mx });
        });
        out.forEach(o => {
            const next = out.filter(n => n.lane === o.lane && n.mx > o.mx).sort((a, b) => a.mx - b.mx)[0];
            o.room = Math.max(40, Math.min(190, (next ? next.mx - o.mx - 30 : 190)));
        });
        return out;
    }

    // Critical path summary + table of early/late dates and float (the CPM numbers)
    function cpmSummary(s) {
        const list = A.work().filter(i => s.byId[i.id]).map(i => ({ i, t: s.byId[i.id] }));
        const crit = list.filter(x => x.t.critical).sort((a, b) => a.t.es - b.t.es);
        const days = Math.max(0, s.end - Math.min(0, ...list.map(x => x.t.es)));
        return `<div class="cpm-card">
            <div class="cpm-head"><span class="cpm-dot" aria-hidden="true"></span><strong>Critical path</strong>
                <span class="muted small">${crit.length} of ${list.length} tasks have no float · finish ${D.fmt(s.finishDate, { day: 'numeric', month: 'short', year: 'numeric' })} · ${days} working days</span>
                ${A.F.cpm ? '<a class="jt-link-btn cpm-go" href="#cpm">Network diagram, float and paths →</a>' : A.readOnly ? '' : '<button class="jt-link-btn cpm-go" data-act="cpmEnable">＋ Add the Critical path tab</button>'}</div>
            ${crit.length ? `<div class="cpm-chain">${crit.map(({ i }) => `<button class="cpm-step" data-act="openItem" data-id="${i.id}"><span class="key">${A.keyOf(i)}</span> ${esc(i.title)}</button>`).join('<span aria-hidden="true">→</span>')}</div>` : ''}
        </div>`;
    }

    // Float table from the dates on the Gantt chart
    function floatTable(s) {
        const list = A.work().filter(i => s.byId[i.id]).map(i => ({ i, t: s.byId[i.id] })).sort((a, b) => a.t.es - b.t.es || a.t.float - b.t.float);
        if (!list.length) return '<p class="muted small">Give tasks dates or durations first.</p>';
        return `<div class="table-wrap"><table class="tbl cpm-tbl"><thead><tr><th>Task</th><th>Duration</th><th title="Early start">ES</th><th title="Early finish">EF</th><th title="Late start">LS</th><th title="Late finish">LF</th><th title="Total float: slip without moving the project finish">Total float</th><th title="Free float: slip without delaying the next task">Free float</th><th>Waits for</th></tr></thead><tbody>
            ${list.map(({ i, t }) => `<tr class="${t.critical ? 'is-crit' : ''}"><td><button class="linklike" data-act="openItem" data-id="${i.id}"><span class="key">${A.keyOf(i)}</span> ${esc(i.title)}</button></td><td>${t.duration}d</td><td>${D.fmt(t.startDate)}</td><td>${D.fmt(t.endDate)}</td><td>${D.fmt(t.lateStart)}</td><td>${D.fmt(t.lateFinish)}</td>
                <td><b class="${t.critical ? 'fl-crit' : ''}">${t.float}d</b></td><td>${t.freeFloat}d</td>
                <td class="small">${t.preds.map(p => `${A.keyOf(A.item(p.id))} <span class="pill">${p.type}${p.lag ? (p.lag > 0 ? '+' : '') + p.lag : ''}</span>`).join(' ') || '<span class="muted">—</span>'}</td></tr>`).join('')}
        </tbody></table></div>
        <p class="muted small" style="margin-top: 0.6rem;">From the dates on the Gantt chart. <b>Total float</b> = late start − early start: how many working days a task can slip before the project finish moves. <b>Free float</b>: how far it can slip before the next task is delayed. 0 or negative total float = critical.</p>`;
    }

    // ═══ The Critical path tab ═══
    A.register('cpm', {
        render() {
            const tab = A.state.cpmView || 'net', basis = A.state.cpmBasis || 'days';
            const r = PMT.schedule.network(A.P), s = PMT.schedule.buildSchedule(A.P);
            const crit = r.order.filter(id => r.byId[id].critical);
            const linked = A.work().some(i => (i.deps || []).length);
            return {
                sub: r.order.length ? `${r.order.length} activities · critical path ${r.end} working days · ${crit.length} critical` : 'Network diagram, float, and paths',
                html: `<div class="view-head"><div class="toolbar">
                        <div class="jt-zoom" role="tablist" aria-label="Critical path view">${[['net', 'Network diagram'], ['float', 'Float table'], ['paths', 'All paths']].map(([k, l]) => `<button role="tab" aria-checked="${tab === k}" aria-selected="${tab === k}" data-act="cpmView" data-v="${k}">${l}</button>`).join('')}</div>
                    </div><div class="toolbar">
                        ${tab === 'net' ? `<div class="jt-zoom" role="radiogroup" aria-label="Show times as">${[['days', 'Day numbers'], ['dates', 'Dates']].map(([k, l]) => `<button role="radio" aria-checked="${basis === k}" data-act="cpmBasis" data-v="${k}">${l}</button>`).join('')}</div>
                        <button class="btn btn-ghost btn-sm" data-act="cpmPng" ${r.order.length ? '' : 'disabled'}>⬇ Download PNG</button>` : ''}
                    </div></div>
                    ${!linked && r.order.length ? `<div class="note" style="margin-bottom: 1rem;">No dependencies yet, so every task is its own path. Open a task and add what it <b>waits for</b> (FS, SS, FF, SF), or drag the ● from one Gantt bar to another.</div>` : ''}
                    ${crit.length ? `<div class="cpm-chain" style="margin: 0 0 1rem;"><span class="cpm-dot" aria-hidden="true"></span>${crit.map(id => `<button class="cpm-step" data-act="openItem" data-id="${id}"><span class="key">${A.keyOf(A.item(id))}</span> ${esc(A.item(id).title)}</button>`).join('<span aria-hidden="true">→</span>')}</div>` : ''}
                    ${tab === 'net' ? networkView(basis) : tab === 'float' ? floatTable(s) : pathsView()}`
            };
        }
    });
    A.action('cpmView', el => { A.state.cpmView = el.dataset.v; A.render(); });
    A.action('cpmBasis', el => { A.state.cpmBasis = el.dataset.v; A.render(); });
    A.action('cpmEnable', () => {
        A.P.settings.tools = { ...(A.P.settings.tools || {}), cpm: true };
        A.P.settings.hiddenViews = (A.P.settings.hiddenViews || []).filter(v => v !== 'cpm');
        A.refreshFeatures(); A.fillForFeatures();
        A.commit('Switched on the Critical path tab', 'Critical path tab added next to the Gantt chart', 'good');
    });
    // Download the network diagram as a PNG (the SVG carries its own styles)
    A.action('cpmPng', async () => {
        const svg = document.querySelector('.nd-svg');
        if (!svg) return;
        const w = Number(svg.getAttribute('width')), h = Number(svg.getAttribute('height'));
        const xml = new XMLSerializer().serializeToString(svg);
        const img = new Image();
        const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
        try {
            await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; });
            const scale = Math.max(1, Math.min(2, 12000 / w, 12000 / h));
            const cv = document.createElement('canvas');
            cv.width = Math.ceil(w * scale); cv.height = Math.ceil((h + 56) * scale);
            const g = cv.getContext('2d');
            g.scale(scale, scale);
            g.fillStyle = '#fff'; g.fillRect(0, 0, w, h + 56);
            g.fillStyle = '#37352F'; g.font = '700 16px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
            g.fillText(`${A.P.name} · Critical path network`, 16, 26);
            g.fillStyle = '#787774'; g.font = '400 11px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
            g.fillText(`Each box: ES · Duration · EF on top, LS · Float · LF below. Red = critical path. Made with PM Ready`, 16, 44);
            g.drawImage(img, 0, 56, w, h);
            if (await PMT.exporter.png(cv, `${safeName()}-critical-path.png`)) toast('Network diagram downloaded', 'good');
        } catch (e) { toast('Could not create the image.', 'bad'); }
        finally { URL.revokeObjectURL(url); }
    });

    // Step "Identify all paths" + "Calculate path durations": every start-to-end route, longest first
    function pathsView() {
        const r = PMT.schedule.network(A.P), ps = PMT.schedule.paths(r);
        if (!ps.list.length) return '<p class="muted small" style="margin-top: 0.8rem;">Link tasks with dependencies to see the paths through the project.</p>';
        const name = id => A.item(id);
        const shown = ps.list.slice(0, 40);
        return `<div class="cpm-paths">
            <p class="muted small">${ps.list.length}${ps.truncated ? '+' : ''} path${ps.list.length === 1 ? '' : 's'} from start to finish, using durations and links (not the dates on the chart). The longest is the <b>critical path</b>: it sets the shortest possible project length, <b>${ps.longest} working days</b>.</p>
            <ol class="cpm-plist">${shown.map((p, n) => `<li class="${p.critical ? 'crit' : ''}">
                <span class="cpm-pn">Path ${n + 1}</span>
                <span class="cpm-pchain">${p.ids.map(id => `<button class="cpm-pnode" data-act="openItem" data-id="${id}" title="${esc(name(id).title)} · ${r.byId[id].duration}d"><span class="key">${A.keyOf(name(id))}</span></button>`).join('<span aria-hidden="true">→</span>')}</span>
                <span class="cpm-psum">${p.ids.map(id => r.byId[id].duration).join(' + ')}${p.length !== p.ids.reduce((n, id) => n + r.byId[id].duration, 0) ? ' (with link rules)' : ''} = <b>${p.length} days</b></span>
                <span class="cpm-pfl">${p.critical ? '<b class="fl-crit">Critical</b>' : `${p.float}d float`}</span></li>`).join('')}</ol>
            ${ps.list.length > shown.length ? `<p class="muted small">Showing the ${shown.length} longest paths.</p>` : ''}
        </div>`;
    }

    // Step "Draw a network diagram": activity-on-node, the classic box with ES · Duration · EF over LS · Float · LF
    // Styles inside the SVG, so the downloaded image looks the same as the page
    const ND_STYLE = `.nd-edge{fill:none;stroke:#C4C3BF;stroke-width:1.5}.nd-edge.crit{stroke:#D44C47;stroke-width:2.2}
        .nd-tag{font:600 9px -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;fill:#787774}
        .nd-node rect{fill:#fff;stroke:#D3D1CB;stroke-width:1.2}.nd-node line{stroke:#E9E9E7}.nd-node.crit rect{stroke:#D44C47;stroke-width:2}
        .nd-n{font:500 11px -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;fill:#37352F}.nd-n.dur{font-weight:700}.nd-n.fl0{fill:#D44C47;font-weight:700}
        .nd-key{font:600 9px 'IBM Plex Mono',Menlo,monospace;fill:#9B9A97}.nd-t{font:500 11.5px -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;fill:#37352F}`;
    function networkView(basis = 'days') {
        const r = PMT.schedule.network(A.P);
        const start = PMT.dates.nextWorkday(A.P.startDate);
        const when = (n, finish) => basis === 'dates' ? D.fmt(D.addWorkdays(start, Math.max(0, finish ? n - 1 : n))) : n;
        const ids = r.order;
        if (!ids.length) return '<p class="muted small" style="margin-top: 0.8rem;">Give tasks durations to draw the network.</p>';
        const level = {};
        ids.forEach(id => { const t = r.byId[id]; level[id] = t.preds.length ? Math.max(...t.preds.map(p => (level[p.id] ?? 0) + 1)) : 0; });
        const cols = [];
        ids.forEach(id => { (cols[level[id]] = cols[level[id]] || []).push(id); });
        const NW = basis === 'dates' ? 196 : 168, NH = 86, GX = 64, GY = 22, PAD = 16;
        const pos = {};
        cols.forEach((col, c) => col.forEach((id, k) => { pos[id] = { x: PAD + c * (NW + GX), y: PAD + k * (NH + GY) }; }));
        const W = PAD * 2 + cols.length * (NW + GX) - GX, H = PAD * 2 + Math.max(...cols.map(c => c.length)) * (NH + GY) - GY;
        const edges = ids.flatMap(id => r.byId[id].preds.map(p => {
            const a = pos[p.id], b = pos[id], pt = r.byId[p.id], t = r.byId[id];
            const tight = pt.critical && t.critical && Math.max(0, (p.type === 'SS' ? pt.es : p.type === 'FF' ? pt.ef - t.duration : p.type === 'SF' ? pt.es - t.duration : pt.ef) + p.lag) === t.es;
            const x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x, y2 = b.y + NH / 2, mx = (x1 + x2) / 2;
            const tag = p.type !== 'FS' || p.lag ? `<text class="nd-tag" x="${mx}" y="${(y1 + y2) / 2 - 5}" text-anchor="middle">${p.type}${p.lag ? (p.lag > 0 ? '+' : '') + p.lag : ''}</text>` : '';
            return `<path class="nd-edge ${tight ? 'crit' : ''}" d="M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2 - 2} ${y2}" marker-end="url(#${tight ? 'ndArrC' : 'ndArr'})"/>${tag}`;
        })).join('');
        const node = id => {
            const t = r.byId[id], it = A.item(id), { x, y } = pos[id];
            const c = (v, cx, cy, cls = '') => `<text class="nd-n ${cls}" x="${cx}" y="${cy}" text-anchor="middle">${v}</text>`;
            const title = it.title.length > 22 ? it.title.slice(0, 21) + '…' : it.title;
            return `<g class="nd-node ${t.critical ? 'crit' : ''}" data-act="openItem" data-id="${id}" tabindex="0" role="button" aria-label="${esc(A.keyOf(it))} ${esc(it.title)}: early start ${t.es}, duration ${t.duration}, early finish ${t.ef}, late start ${t.ls}, float ${t.float}, late finish ${t.lf}">
                <title>${esc(A.keyOf(it))} ${esc(it.title)}</title>
                <rect x="${x}" y="${y}" width="${NW}" height="${NH}" rx="6"/>
                <line x1="${x}" y1="${y + 24}" x2="${x + NW}" y2="${y + 24}"/><line x1="${x}" y1="${y + NH - 24}" x2="${x + NW}" y2="${y + NH - 24}"/>
                <line x1="${x + NW / 3}" y1="${y}" x2="${x + NW / 3}" y2="${y + 24}"/><line x1="${x + 2 * NW / 3}" y1="${y}" x2="${x + 2 * NW / 3}" y2="${y + 24}"/>
                <line x1="${x + NW / 3}" y1="${y + NH - 24}" x2="${x + NW / 3}" y2="${y + NH}"/><line x1="${x + 2 * NW / 3}" y1="${y + NH - 24}" x2="${x + 2 * NW / 3}" y2="${y + NH}"/>
                ${c(when(t.es), x + NW / 6, y + 16)}${c(t.duration, x + NW / 2, y + 16, 'dur')}${c(when(t.ef, true), x + 5 * NW / 6, y + 16)}
                <text class="nd-key" x="${x + NW / 2}" y="${y + 39}" text-anchor="middle">${esc(A.keyOf(it))}</text>
                <text class="nd-t" x="${x + NW / 2}" y="${y + 54}" text-anchor="middle">${esc(title)}</text>
                ${c(when(t.ls), x + NW / 6, y + NH - 8)}${c(t.float, x + NW / 2, y + NH - 8, t.critical ? 'fl0' : 'fl')}${c(when(t.lf, true), x + 5 * NW / 6, y + NH - 8)}
            </g>`;
        };
        return `<div class="cpm-net">
            <div class="nd-legend small muted"><span class="nd-key-box"><b>ES</b><b>Dur</b><b>EF</b><i>Activity</i><b>LS</b><b>Float</b><b>LF</b></span>
                <span>${basis === 'dates' ? 'Working-day dates from the project start' : 'Days counted from the project start (day 0)'}, from durations and links only. Duration and float in working days. <span class="nd-sw crit"></span> critical path · click a box to open the task.</span></div>
            <div class="nd-scroll"><svg class="nd-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Network diagram of ${ids.length} activities, critical path ${r.end} days">
                <style>${ND_STYLE}</style>
                <defs><marker id="ndArr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#9B9A97"/></marker>
                <marker id="ndArrC" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#D44C47"/></marker></defs>
                ${edges}${ids.map(node).join('')}</svg></div>
            <p class="muted small">Project length: <b>${r.end} working days</b>. Forward pass: ES = latest EF of its predecessors, EF = ES + duration. Backward pass: LF = earliest LS of its successors, LS = LF − duration. Float = LS − ES.</p>
        </div>`;
    }

    A.register('schedule', {
        render() {
            const P = A.P, F = A.F;
            const s = PMT.schedule.buildSchedule(P);
            const today = D.todayISO();
            const dayW = ZOOM[A.state.ganttZoom];
            const rows = buildRows();
            const showMs = F.milestones && A.state.gMs;
            if (showMs) placeMilestones(rows);

            // Calendar range around everything that has a date
            const dates = [P.startDate, today, ...Object.values(s.byId).flatMap(t => [t.startDate, t.endDate]), ...P.milestones.map(m => m.targetDate).filter(Boolean)].sort();
            const start = mondayOf(D.addDays(dates[0], -7));
            let end = D.addDays(dates[dates.length - 1], 28);
            const minDays = A.state.ganttZoom === 'months' ? 200 : 70;
            if (D.daysBetween(start, end) < minDays) end = D.addDays(start, minDays);
            const total = D.daysBetween(start, end) + 1;
            const trackW = total * dayW;
            const x = iso => D.daysBetween(start, iso) * dayW;
            const mode = A.state.gMode, showFields = mode !== 'chart';
            const leftW = leftWidth(showFields);
            ctx = { start, dayW, rows, leftW };

            // Header: months on top, days/weeks below
            let months = '', days = '', weekends = '';
            for (let k = 0; k < total; k++) {
                const iso = D.addDays(start, k), d = D.toDate(iso), dow = d.getUTCDay();
                if (d.getUTCDate() === 1 || k === 0) months += `<span class="jt-month" style="left:${k * dayW}px">${d.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>`;
                if (A.state.ganttZoom === 'days') days += `<span class="jt-day ${iso === today ? 'is-today' : ''}" style="left:${k * dayW}px; width:${dayW}px">${d.getUTCDate()}</span>`;
                else if (A.state.ganttZoom === 'weeks' && dow === 1) days += `<span class="jt-day wk ${iso <= today && D.addDays(iso, 6) >= today ? 'is-today' : ''}" style="left:${k * dayW}px">${d.getUTCDate()}</span>`;
                if (A.state.ganttZoom !== 'months' && (dow === 0 || dow === 6)) weekends += `<span style="left:${k * dayW}px; width:${dayW}px"></span>`;
            }

            const statusSelect = i => `<select class="jt-status s-${i.status}" data-change="jtStatus" data-id="${i.id}" aria-label="Status of ${A.keyOf(i)}">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${i.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
            const whoSelect = i => `<select class="jt-who" data-change="jtWho" data-id="${i.id}" aria-label="Assignee of ${A.keyOf(i)}"><option value="">Unassigned</option>${P.members.map(m => `<option value="${m.id}" ${i.assigneeId === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`;
            // Compact date: shows "14 Oct", click opens the date picker (hidden native input)
            const dateInput = (i, field, t) => {
                const val = i[field] || (t ? (field === 'startDate' ? t.startDate : t.endDate) : '');
                const label = `${field === 'startDate' ? 'Start' : 'Due'} date of ${A.keyOf(i)}`;
                const wide = A.state.gCols[field === 'startDate' ? 'start' : 'due'] >= 96;   // wider column → show the year too
                const shown = val ? D.fmt(val, wide ? { day: 'numeric', month: 'short', year: 'numeric' } : undefined) : '—';
                return `<span class="jt-date jt-${field === 'startDate' ? 'start' : 'due'}"><button type="button" class="jt-dbtn ${val ? '' : 'empty'}" data-act="jtPickDate" aria-label="${label}: ${val ? D.fmt(val, { day: 'numeric', month: 'long', year: 'numeric' }) : 'not set'}" title="${val ? D.fmt(val, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'Set a date'}">${shown}</button>
                    <input type="date" tabindex="-1" aria-hidden="true" data-change="jtDate" data-id="${i.id}" data-field="${field}" value="${val}"></span>`;
            };

            let body = '';
            const paths = [];
            const rowIndex = {};
            rows.forEach((r, idx) => { if (r.item) rowIndex[r.item.id] = idx; });

            rows.forEach((r, idx) => {
                const indent = `<span style="width:${r.depth * 18}px; flex: none;"></span>`;
                const chev = r.kids ? `<button class="jt-chev" data-act="jtToggle" data-id="${r.item.id}" aria-expanded="${r.open}" aria-label="${r.open ? 'Collapse' : 'Expand'} ${esc(r.item.title)}">${r.open ? '▾' : '▸'}</button>` : '<span class="jt-chev"></span>';

                if (r.kind === 'label') {
                    body += `<div class="jt-row jt-label-row"><div class="jt-left"><span class="muted small" style="padding-left: 0.6rem;">${esc(r.text)}</span></div><div class="jt-track" style="width:${trackW}px"></div></div>`;
                    return;
                }
                if (r.kind === 'msCreate') {
                    body += `<div class="jt-row jt-create-row jt-ms-create"><div class="jt-left"><form class="jt-create" data-form="jtMsAdd"><span class="jt-chev"></span><span class="jt-msi" aria-hidden="true"></span>
                        <input name="name" maxlength="80" placeholder="＋ Add milestone" aria-label="Add milestone" autocomplete="off"></form></div><div class="jt-track" style="width:${trackW}px"></div></div>`;
                    return;
                }
                if (r.kind === 'ms') {
                    const m = r.ms;
                    const items = m.itemIds.map(A.item).filter(Boolean);
                    const reached = items.length && items.every(i => i.status === 'done');
                    const f = PMT.schedule.milestoneForecast(P, m, s);
                    const late = !reached && f && f > m.targetDate;
                    const state = reached ? 'reached' : late ? 'late' : '';
                    const full = D.fmt(m.targetDate, { day: 'numeric', month: 'short', year: 'numeric' });
                    body += `<div class="jt-row jt-msrow ${state}" data-ms-row="${m.id}">
                        <div class="jt-left">${`<span style="width:${r.depth * 18}px; flex: none;"></span>`}<span class="jt-chev"></span><span class="jt-msi ${state}" aria-hidden="true"></span>
                            <a class="jt-sum jt-ms-name" href="#milestones" title="${esc(m.name)}">${esc(m.name)}</a>
                            <span class="jt-ms-when ${state}">${reached ? '✓ ' : ''}${full}${late ? ` · forecast ${D.fmt(f)}` : ''}</span>
                        </div>
                        <div class="jt-track" style="width:${trackW}px">
                            <span class="tl-ms jt-msd ${state} ${A.readOnly ? '' : 'drag'}" data-ms="${m.id}" style="left:${x(m.targetDate) + dayW / 2}px" title="◆ ${esc(m.name)}: target ${full}${f ? `, forecast ${D.fmt(f)}` : ''}${items.length ? ` · reached when ${items.length} item${items.length === 1 ? ' is' : 's are'} done` : ''}${A.readOnly ? '' : ' · drag to move'}"><i></i><b>${full}</b><small>${esc(m.name)}${late ? ` · ${D.daysBetween(m.targetDate, f)}d late` : ''}</small></span>
                        </div></div>`;
                    // Arrows: the work this milestone waits for → the diamond (finish-to-milestone)
                    const mx = x(m.targetDate) + dayW / 2 - 9, my = idx * ROW + ROW / 2;
                    items.forEach(i => {
                        const t = s.byId[i.id];
                        if (!t || rowIndex[i.id] == null) return;
                        const x1 = x(t.endDate) + dayW - 2, y1 = rowIndex[i.id] * ROW + ROW / 2;
                        const bad = i.status !== 'done' && t.endDate > m.targetDate;
                        const out1 = x1 + 8, cx = mx + 9;
                        // Work finishing after the diamond comes down onto its top point
                        const d = out1 <= mx - 10 ? `M${x1} ${y1} H${mx - 10} V${my} H${mx}`
                            : `M${x1} ${y1} H${out1} V${my - 16} H${cx} V${my - 10}`;
                        paths.push(`<g class="jt-dep jt-dep-ms ${bad ? 'bad' : ''}"><path d="${d}" marker-end="url(#${bad ? 'jtArrBad' : 'jtArrMs'})"/><title>${A.keyOf(i)} → ◆ ${esc(m.name)}${bad ? ` (finishes ${D.fmt(t.endDate)}, after the milestone)` : ''}</title></g>`);
                    });
                    return;
                }
                if (r.kind === 'createGroup') {
                    body += `<div class="jt-row jt-create-row jt-create-group"><div class="jt-left"><form class="jt-create" data-form="jtGroup"><span class="jt-chev"></span>
                        <input name="title" maxlength="100" placeholder="＋ ${esc(r.label)}" aria-label="${esc(r.label)}" autocomplete="off"></form></div><div class="jt-track" style="width:${trackW}px"></div></div>`;
                    return;
                }
                if (r.kind === 'create') {
                    body += `<div class="jt-row jt-create-row"><div class="jt-left"><form class="jt-create" data-form="jtCreate" data-parent="${r.parentId || ''}">${indent}<span class="jt-chev"></span>
                        <input name="title" maxlength="140" placeholder="＋ ${esc(r.label)}" aria-label="${esc(r.label)}" autocomplete="off"></form></div><div class="jt-track" style="width:${trackW}px"></div></div>`;
                    return;
                }
                const i = r.item;
                if (r.kind === 'group') {
                    const all = descendants(i.id);
                    const done = all.filter(x => x.status === 'done').length;
                    const spans = all.map(x => s.byId[x.id]).filter(Boolean);
                    const gs = spans.length ? spans.map(t => t.startDate).sort()[0] : null;
                    const ge = spans.length ? spans.map(t => t.endDate).sort().pop() : null;
                    body += `<div class="jt-row jt-group" data-row-id="${i.id}">
                        <div class="jt-left">${chev}<span class="jt-type t-epic" aria-hidden="true"></span>
                            <button class="jt-sum strong" data-act="openItem" data-id="${i.id}">${A.code(i) ? `<span class="mono muted">${A.code(i)}</span> ` : ''}${esc(i.title)}</button>
                            ${showFields ? `<span class="jt-roll">${gs ? `${D.fmt(gs)} – ${D.fmt(ge)}` : 'No dates'}</span>` : ''}
                            <span class="jt-progress" title="${done} of ${all.length} done"><span class="jt-pbar"><span style="width:${all.length ? done / all.length * 100 : 0}%"></span></span>${done}/${all.length}</span>
                        </div>
                        <div class="jt-track" style="width:${trackW}px">${gs ? `<span class="jt-rollup" style="left:${x(gs)}px; width:${(D.daysBetween(gs, ge) + 1) * dayW - 2}px"><span style="width:${all.length ? done / all.length * 100 : 0}%"></span></span>` : ''}</div>
                    </div>`;
                    return;
                }

                const t = s.byId[i.id];
                const subs = A.subtasksOf(i.id);
                const subsDone = subs.filter(x => x.status === 'done').length;
                const crit = A.state.showCritical && t && t.critical && i.status !== 'done';
                const tick = `<button class="jt-tick ${i.status === 'done' ? 'on' : ''}" data-act="jtTick" data-id="${i.id}" aria-pressed="${i.status === 'done'}" aria-label="${i.status === 'done' ? 'Mark not done' : 'Mark done'}: ${A.keyOf(i)}">✓</button>`;
                body += `<div class="jt-row ${i.status === 'done' ? 'is-done' : ''}" data-row-id="${i.id}">
                    <div class="jt-left">${indent}${chev}<span class="jt-type ${A.isSubtask(i) ? 't-sub' : TYPE_ICON[i.type] || 't-task'}" title="${A.isSubtask(i) ? 'Subtask' : i.type}" aria-hidden="true"></span>
                        <button class="jt-key" data-act="openItem" data-id="${i.id}">${A.keyOf(i)}</button>
                        <button class="jt-sum" data-act="openItem" data-id="${i.id}" title="${esc(i.title)}">${esc(i.title)}</button>
                        ${!A.isSubtask(i) ? `<button class="jt-add" data-act="jtAddSub" data-id="${i.id}" aria-label="Add subtask to ${A.keyOf(i)}" title="Add subtask">＋</button>` : '<span class="jt-add-sp"></span>'}
                        ${showFields ? statusSelect(i) + whoSelect(i) + dateInput(i, 'startDate', t) + dateInput(i, 'dueDate', t) : ''}
                        <span class="jt-done">${subs.length ? `<span class="small muted" title="${subsDone} of ${subs.length} subtasks done">${subsDone}/${subs.length}</span>` : ''}${tick}</span>
                    </div>
                    <div class="jt-track" style="width:${trackW}px" ${t || A.readOnly ? '' : 'data-empty="1" title="Drag to set dates, or click for a 3-day task"'}>
                        ${t ? (() => {
                            const pct = A.progressOf ? A.progressOf(i) : (i.status === 'done' ? 100 : 0);
                            const w = Math.max(dayW - 2, (D.daysBetween(t.startDate, t.endDate) + 1) * dayW - 2);
                            const color = barColor(i);
                            return `<div class="jt-bar s-${i.status} ${crit ? 'crit' : ''} ${color ? 'tinted' : ''}" data-bar="${i.id}" data-drag="move" style="left:${x(t.startDate)}px; width:${w}px;${color ? ` --bc:${color};` : ''}"
                                title="${A.keyOf(i)} ${esc(i.title)}: ${D.fmt(t.startDate)} – ${D.fmt(t.endDate)}${t.fixed ? '' : ' (auto)'} · ${pct}% complete">
                                <span class="jt-pf" style="width:${pct}%"></span>
                                <span class="jt-h l" data-drag="start" title="Drag to change the start date"></span>
                                <span class="jt-bl">${w > 44 ? (i.status === 'done' ? '✓' : `${pct}%`) : ''}</span>
                                <span class="jt-h r" data-drag="end" title="Drag to change the due date"></span>
                                <span class="jt-link" data-link="${i.id}" title="Drag onto another bar: that item waits for this one"></span>
                                <span class="jt-out">${A.avatars(i, 2)}<span>${esc(i.title)}</span>${subs.length ? `<small>${subsDone}/${subs.length}</small>` : ''}${A.state.showCritical && i.status !== 'done' ? `<small class="jt-fl ${t.critical ? 'crit' : ''}">${t.critical ? (t.float < 0 ? `${-t.float}d late` : 'critical') : `${t.float}d float`}</small>` : ''}</span>
                            </div>${A.state.showCritical && i.status !== 'done' && t.float > 0 ? `<span class="jt-slack" style="left:${x(t.endDate) + dayW}px; width:${D.daysBetween(t.endDate, t.lateFinish) * dayW}px" title="Total float: ${t.float} working day${t.float === 1 ? '' : 's'} (can finish as late as ${D.fmt(t.lateFinish)}) · free float ${t.freeFloat}d"></span>` : ''}`;
                        })() : '<span class="jt-ghost">Drag across the days to set dates</span>'}
                    </div>
                </div>`;

                // Dependency arrows into this item
                if (t) (i.deps || []).forEach(dep => {
                    const pt = s.byId[dep];
                    if (!pt || rowIndex[dep] == null) return;
                    const link = PMT.schedule.linkOf(i, dep);
                    // FS: end → start · SS: start → start · FF: end → end · SF: start → end
                    const fromEnd = link.type === 'FS' || link.type === 'FF', toEnd = link.type === 'FF' || link.type === 'SF';
                    const x1 = fromEnd ? x(pt.endDate) + dayW - 2 : x(pt.startDate), y1 = rowIndex[dep] * ROW + ROW / 2;
                    const x2 = toEnd ? x(t.endDate) + dayW - 2 : x(t.startDate), y2 = idx * ROW + ROW / 2;
                    const bad = s.conflicts.some(c => c.from === dep && c.to === i.id);
                    // Leave the bar on its outside edge, come into the target from its outside edge
                    const out1 = fromEnd ? x1 + 8 : x1 - 8, in2 = toEnd ? x2 + 8 : x2 - 8;
                    const d = `M${x1} ${y1} H${out1} V${(y1 + y2) / 2} H${in2} V${y2} H${x2}`;
                    const lagTxt = link.lag ? `${link.lag > 0 ? '+' : ''}${link.lag}d` : '';
                    const tag = link.type !== 'FS' || link.lag ? `<text class="jt-dep-tag" x="${in2 + (toEnd ? 4 : -4)}" y="${y2 - 6}" text-anchor="${toEnd ? 'start' : 'end'}">${link.type}${lagTxt ? ' ' + lagTxt : ''}</text>` : '';
                    paths.push(`<g class="jt-dep ${bad ? 'bad' : ''}"><path d="${d}" marker-end="url(#${bad ? 'jtArrBad' : 'jtArr'})"/>${tag}
                        <path class="hit" d="${d}" data-act="jtLinkEdit" data-from="${dep}" data-to="${i.id}"><title>${A.keyOf(A.item(dep))} → ${A.keyOf(i)}: ${PMT.schedule.LINK_TYPES[link.type]}${lagTxt ? `, lag ${lagTxt}` : ''}${bad ? ' (broken by the dates)' : ''}. Click to change or remove.</title></path></g>`);
                });
            });

            const msLines = showMs ? P.milestones.filter(m => m.targetDate).map(m => `<span class="jt-ms-line" style="left:calc(var(--jl) + ${x(m.targetDate) + dayW / 2}px)" title="◆ ${esc(m.name)}"></span>`).join('') : '';

            const conflicts = s.conflicts.length;
            const scheduled = Object.keys(s.byId).length;
            return {
                sub: scheduled ? `${D.fmt(s.start, { day: 'numeric', month: 'short' })} → ${D.fmt(s.finishDate, { day: 'numeric', month: 'short', year: 'numeric' })} · ${scheduled} scheduled item${scheduled === 1 ? '' : 's'}` : 'Set dates on your work to see it on the chart',
                html: `<div class="view-head jt-toolbar">
                        <div class="toolbar jt-tb-l">
                            <div class="jt-zoom" role="radiogroup" aria-label="Zoom">${['days', 'weeks', 'months'].map(z => `<button role="radio" aria-checked="${A.state.ganttZoom === z}" data-act="jtZoom" data-v="${z}">${z[0].toUpperCase() + z.slice(1)}</button>`).join('')}</div>
                            <button class="jt-link-btn" data-act="jtToday">Today</button>
                            <span class="jt-sep" aria-hidden="true"></span>
                            <button class="jt-toggle" data-act="jtCritToggle" aria-pressed="${!!A.state.showCritical}" title="Show the critical path, total float and free float">⚡ Critical path</button>
                            <button class="jt-toggle" data-act="jtMsToggle" aria-pressed="${!!(F.milestones && A.state.gMs)}" title="Show milestones on the chart">◆ Milestones</button>
                            ${conflicts ? `<button class="btn btn-danger btn-sm" data-act="jtFix" title="Move items so every dependency is respected">⚠ ${conflicts} broken · Fix</button>` : ''}
                        </div>
                        <div class="toolbar jt-tb-r">
                            <input class="input jt-search" type="search" id="gSearch" placeholder="Search" value="${esc(A.state.gSearch)}" aria-label="Search work items">
                            <select class="select jt-plain" data-change="filterWho" aria-label="Filter by person"><option value="">Everyone</option><option value="none" ${A.state.who === 'none' ? 'selected' : ''}>Unassigned</option>${P.members.map(m => `<option value="${m.id}" ${A.state.who === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
                            <details class="dl-menu jt-opts" ${A.state.gOpts ? 'open' : ''}><summary class="btn btn-ghost btn-sm" data-act="jtOpts">⚙ View</summary>
                                <div class="dl-pop jt-opts-pop">
                                    <div class="jt-opt"><span>Layout</span><div class="seg small" role="radiogroup" aria-label="Layout">${[['list', 'List'], ['both', 'Both'], ['chart', 'Chart']].map(([k, l]) => `<button role="radio" aria-checked="${mode === k}" data-act="jtMode" data-v="${k}">${l}</button>`).join('')}</div></div>
                                    <div class="jt-opt"><span>Colour bars by</span><div class="seg small" role="radiogroup" aria-label="Colour bars by">${[['status', 'Status'], ['group', A.F.wbs ? 'Deliverable' : 'Epic'], ['person', 'Person']].map(([k, l]) => `<button role="radio" aria-checked="${A.state.gColor === k}" data-act="jtColor" data-v="${k}">${l}</button>`).join('')}</div></div>
                                    <label class="jt-opt"><span>Availability under the chart</span><input type="checkbox" class="switch" data-change="jtAvail" ${A.state.gAvail ? 'checked' : ''}></label>
                                    <div class="jt-opt"><span>Rows</span><span><button class="btn btn-ghost btn-sm" data-act="jtFold" data-v="1">Collapse all</button> <button class="btn btn-ghost btn-sm" data-act="jtFold" data-v="0">Expand all</button></span></div>
                                    <p class="jt-help">Type in a <b>＋ Add task</b> row and press Enter · drag across an empty row to set dates · drag a bar to move it, its ends to change dates · drag the ● to another bar to link them · drag a ◆ to move a milestone.</p>
                                </div></details>
                            ${PMT.exporter.menu('gantt')}
                            <button class="btn btn-ghost btn-sm jt-fs" data-act="jtFull" aria-pressed="${isFull()}" title="${isFull() ? 'Exit full screen (Esc)' : 'Full screen'}">${isFull() ? '✕ Exit full screen' : '⛶ Full screen'}</button>
                        </div>
                    </div>
                    ${A.state.showCritical ? cpmSummary(s) : ''}
                    <div class="jt ${mode}" style="--jl:${leftW}px; --row:${ROW}px; ${COLS.map(c => `--c-${c.k}:${A.state.gCols[c.k]}px`).join('; ')}">
                        <div class="jt-scroll" id="jtScroll">
                            <div class="jt-body" style="${mode === 'list' ? '' : `width:calc(var(--jl) + ${trackW}px)`}">
                                <div class="jt-row jt-head">
                                    <div class="jt-left jt-cols"><span class="jt-indent-sp"></span><span class="jt-chev"></span><span class="jt-type-sp"></span>${COLS.filter(c => showFields || !c.field).map(c => `<span class="jt-hc h-${c.k}">${c.label}<span class="jt-rz" data-col="${c.k}" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize ${c.label} column (use arrow keys)" aria-valuenow="${A.state.gCols[c.k]}" aria-valuemin="${c.min}" aria-valuemax="${c.max}" title="Drag to resize · double-click to reset"></span></span>${c.k === 'sum' ? '<span class="jt-add-sp"></span>' : ''}`).join('')}<span class="h-done">Done</span>${mode !== 'list' ? '<span class="jt-rz jt-split" data-col="sum" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Widen or narrow the table (use arrow keys)" title="Drag to widen or narrow the table"></span>' : ''}</div>
                                    <div class="jt-track jt-time" style="width:${trackW}px"><div class="jt-months">${months}</div><div class="jt-days">${days}</div></div>
                                </div>
                                <div class="jt-rows" style="height:${rows.length * ROW}px">
                                    <div class="jt-weekends" style="width:${trackW}px">${weekends}</div>
                                    ${msLines}
                                    ${today >= start && today <= end ? `<span class="jt-today" style="left:calc(var(--jl) + ${x(today) + dayW / 2}px)"></span>` : ''}
                                    ${body}
                                    <svg class="jt-deps" width="${trackW}" height="${rows.length * ROW}" style="left:var(--jl)">
                                        <defs><marker id="jtArr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#6B7A90"/></marker>
                                        <marker id="jtArrMs" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#37352F"/></marker>
                                        <marker id="jtArrBad" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#E5484D"/></marker></defs>
                                        ${paths.join('')}<path id="jtTemp" class="jt-temp" d=""/>
                                    </svg>
                                </div>
                                ${''}${A.state.gAvail && mode !== 'list' && P.members.length ? `<div class="jt-row jt-av-head"><div class="jt-left"><span class="jt-chev"></span><strong class="small">Availability</strong><span class="muted small">open work per week</span></div><div class="jt-track" style="width:${trackW}px"></div></div>${availability(s, start, total, dayW, x)}` : ''}
                            </div>
                        </div>
                    </div>
                    `
            };
        },

        mount(root) {
            const scroller = root.querySelector('#jtScroll');
            if (!scroller) return;
            // Keep the horizontal position across re-renders; start near today the first time
            if (A.state.gScroll == null) {
                const todayX = D.daysBetween(ctx.start, D.todayISO()) * ctx.dayW;
                scroller.scrollLeft = Math.max(0, todayX - 3 * 7 * ctx.dayW);
            } else scroller.scrollLeft = A.state.gScroll;
            scroller.addEventListener('scroll', () => { A.state.gScroll = scroller.scrollLeft; });

            const search = root.querySelector('#gSearch');
            search.addEventListener('input', () => {
                A.state.gSearch = search.value;
                const pos = search.selectionStart;
                A.render();
                const again = document.getElementById('gSearch');
                again.focus();
                again.setSelectionRange(pos, pos);
            });
            if (A.state.addSubFor) root.querySelector(`[data-form="jtCreate"][data-parent="${A.state.addSubFor}"] input`)?.focus();
            root.querySelectorAll('.jt-create input').forEach(inp => inp.addEventListener('keydown', ev => { if (ev.key === 'Escape') { inp.value = ''; inp.blur(); } }));

            const body = root.querySelector('.jt-body');
            body.addEventListener('pointerdown', onPointerDown);
        }
    });

    // ─── Dragging ───
    function onPointerDown(e) {
        if (e.button !== 0) return;
        const rz = e.target.closest('.jt-rz');
        if (rz) return startResize(e, rz);
        const link = e.target.closest('[data-link]');
        const handle = e.target.closest('[data-drag]');
        const emptyTrack = e.target.closest('.jt-track[data-empty]');
        const ms = e.target.closest('.tl-ms.drag');
        if (link) return startLink(e, link.dataset.link);
        if (handle) return startDrag(e, handle);
        if (ms) return startMsDrag(e, ms);
        if (emptyTrack) return drawDates(e, emptyTrack);
    }

    function setColWidth(k, w) {
        const c = COLS.find(x => x.k === k);
        A.state.gCols[k] = Math.round(Math.max(c.min, Math.min(c.max, w)));
        const jt = document.querySelector('.jt');
        jt.style.setProperty(`--c-${k}`, `${A.state.gCols[k]}px`);
        jt.style.setProperty('--jl', `${leftWidth(A.state.gMode !== 'chart')}px`);
        jt.querySelectorAll(`.jt-rz[data-col="${k}"]`).forEach(h => h.setAttribute('aria-valuenow', A.state.gCols[k]));
    }
    function startResize(e, rz) {
        e.preventDefault();
        const k = rz.dataset.col, x0 = e.clientX, w0 = A.state.gCols[k];
        document.body.classList.add('jt-resizing');
        const move = ev => setColWidth(k, w0 + ev.clientX - x0);
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            document.body.classList.remove('jt-resizing');
            savePrefs();
            A.render();   // date labels switch format with the column width
            document.querySelector(`.jt-rz[data-col="${k}"]`)?.focus({ preventScroll: true });
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    }
    document.addEventListener('keydown', e => {
        const rz = e.target.closest && e.target.closest('.jt-rz');
        if (!rz || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        e.preventDefault();
        const k = rz.dataset.col;
        setColWidth(k, A.state.gCols[k] + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 40 : 10));
        savePrefs();
    });
    document.addEventListener('dblclick', e => {
        const rz = e.target.closest && e.target.closest('.jt-rz');
        if (!rz) return;
        setColWidth(rz.dataset.col, COLS.find(c => c.k === rz.dataset.col).def);
        savePrefs();
        A.render();
    });

    function startDrag(e, handle) {
        e.preventDefault();
        const bar = handle.closest('.jt-bar');
        const it = A.item(bar.dataset.bar);
        const t = PMT.schedule.buildSchedule(A.P).byId[it.id];
        const mode = handle.dataset.drag;
        const x0 = e.clientX, left0 = parseFloat(bar.style.left), width0 = parseFloat(bar.style.width);
        let delta = 0;
        try { bar.setPointerCapture(e.pointerId); } catch (_) { /* window listeners below still track the drag */ }
        bar.classList.add('dragging');
        const move = ev => {
            delta = Math.round((ev.clientX - x0) / ctx.dayW);
            const len = Math.round((width0 + 2) / ctx.dayW);
            if (mode === 'move') bar.style.left = `${left0 + delta * ctx.dayW}px`;
            if (mode === 'start') {
                const d = Math.min(delta, len - 1);
                bar.style.left = `${left0 + d * ctx.dayW}px`;
                bar.style.width = `${width0 - d * ctx.dayW}px`;
            }
            if (mode === 'end') bar.style.width = `${Math.max(ctx.dayW - 2, width0 + delta * ctx.dayW)}px`;
        };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            bar.classList.remove('dragging');
            if (delta === 0) { if (mode === 'move') A.openItem(it.id); return; }
            let s0 = t.startDate, e0 = t.endDate;
            if (mode === 'move') { s0 = D.addDays(s0, delta); e0 = D.addDays(e0, delta); }
            if (mode === 'start') s0 = D.addDays(s0, Math.min(delta, D.daysBetween(s0, e0)));
            if (mode === 'end') e0 = D.addDays(e0, Math.max(delta, -D.daysBetween(s0, e0)));
            it.startDate = s0; it.dueDate = e0; it.duration = D.spanDays(s0, e0);
            A.commit(`${A.keyOf(it)} dates set to ${D.fmt(s0)} – ${D.fmt(e0)}`);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    }

    function startLink(e, fromId) {
        e.preventDefault();
        e.stopPropagation();
        const svg = document.querySelector('.jt-deps');
        const temp = document.getElementById('jtTemp');
        const bar = document.querySelector(`[data-bar="${fromId}"]`);
        const svgBox = svg.getBoundingClientRect(), barBox = bar.getBoundingClientRect();
        const x1 = barBox.right - svgBox.left, y1 = barBox.top + barBox.height / 2 - svgBox.top;
        document.body.classList.add('jt-linking');
        const move = ev => { temp.setAttribute('d', `M${x1} ${y1} L${ev.clientX - svgBox.left} ${ev.clientY - svgBox.top}`); };
        const up = ev => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            temp.setAttribute('d', '');
            document.body.classList.remove('jt-linking');
            const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-row-id]');
            const toId = target?.dataset.rowId;
            const to = toId && A.item(toId);
            if (!to || to.kind === 'group' || toId === fromId) return;
            if ((to.deps || []).includes(fromId)) return toast('That dependency already exists.');
            if (PMT.schedule.wouldCycle(A.P.items, toId, fromId)) return toast('That would create a loop of dependencies.', 'warn');
            to.deps = [...(to.deps || []), fromId];
            const from = A.item(fromId);
            if (!to.startDate && !to.duration) to.duration = 1;
            A.commit(`${A.keyOf(to)} now waits for ${A.keyOf(from)}`, `${A.keyOf(to)} now waits for ${A.keyOf(from)}`, 'good');
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    }

    // Drag across an empty row to draw the task's bar (a click gives it 3 working days)
    function drawDates(e, track) {
        e.preventDefault();
        const row = track.closest('[data-row-id]');
        const it = A.item(row.dataset.rowId);
        const box = track.getBoundingClientRect();
        const dayAt = clientX => Math.max(0, Math.floor((clientX - box.left) / ctx.dayW));
        const d0 = dayAt(e.clientX);
        let d1 = d0, moved = false;
        const ghost = document.createElement('div');
        ghost.className = 'jt-bar jt-drawing';
        track.appendChild(ghost);
        const paint = () => {
            const lo = Math.min(d0, d1), hi = Math.max(d0, d1);
            ghost.style.left = `${lo * ctx.dayW}px`;
            ghost.style.width = `${(hi - lo + 1) * ctx.dayW - 2}px`;
            ghost.textContent = moved ? `${D.fmt(D.addDays(ctx.start, lo))} – ${D.fmt(D.addDays(ctx.start, hi))}` : '';
        };
        paint();
        const move = ev => { const d = dayAt(ev.clientX); if (d !== d0) moved = true; d1 = d; paint(); };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            ghost.remove();
            let startDate, dueDate;
            if (moved) {
                startDate = D.addDays(ctx.start, Math.min(d0, d1));
                dueDate = D.addDays(ctx.start, Math.max(d0, d1));
            } else {
                startDate = D.nextWorkday(D.addDays(ctx.start, d0));
                dueDate = D.addWorkdays(startDate, Math.max(1, Number(it.duration) || 3) - 1);
            }
            it.startDate = startDate; it.dueDate = dueDate; it.duration = D.spanDays(startDate, dueDate);
            A.commit(`Scheduled ${A.keyOf(it)} for ${D.fmt(startDate)} – ${D.fmt(dueDate)}`, `${A.keyOf(it)}: ${D.fmt(startDate)} – ${D.fmt(dueDate)}`, 'good');
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    }

    // Drag a milestone diamond to change its target date (a click opens the Milestones page)
    function startMsDrag(e, el) {
        e.preventDefault();
        const m = A.P.milestones.find(x => x.id === el.dataset.ms);
        const x0 = e.clientX, left0 = parseFloat(el.style.left);
        let delta = 0;
        el.classList.add('dragging');
        const move = ev => { delta = Math.round((ev.clientX - x0) / ctx.dayW); el.style.left = `${left0 + delta * ctx.dayW}px`; el.querySelector('b').textContent = D.fmt(D.addDays(m.targetDate, delta), { day: 'numeric', month: 'short', year: 'numeric' }); };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            el.classList.remove('dragging');
            if (!delta) { location.hash = '#milestones'; return; }
            m.targetDate = D.addDays(m.targetDate, delta);
            A.commit(`Moved milestone "${m.name}" to ${D.fmt(m.targetDate)}`, `◆ ${m.name}: ${D.fmt(m.targetDate)}`, 'good');
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    }

    // ════════════════ Download: PNG image, CSV spreadsheet, print / PDF ════════════════
    const safeName = () => A.P.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'project';
    const BAR = { backlog: '#A5B4C8', todo: '#A5B4C8', doing: '#2383E2', review: '#9065D0', done: '#4DAB7A' };

    // Draw the chart on a canvas: table + timeline, independent of screen size
    function ganttCanvas() {
        const P = A.P, s = PMT.schedule.buildSchedule(P);
        const rows = buildRows().filter(r => ['group', 'item', 'label'].includes(r.kind));
        const today = D.todayISO();
        const dates = [P.startDate, ...Object.values(s.byId).flatMap(t => [t.startDate, t.endDate]), ...P.milestones.map(m => m.targetDate).filter(Boolean)].sort();
        const start = mondayOf(D.addDays(dates[0], -3));
        const end = D.addDays(dates[dates.length - 1], 7);
        const total = D.daysBetween(start, end) + 1;
        const dayW = Math.max(4, Math.min(22, Math.floor(2400 / total)));
        const COLS = [['Key', 74], ['Summary', 300], ['Status', 92], ['Assignee', 110], ['Start', 86], ['Due', 86]];
        const tableW = COLS.reduce((a, c) => a + c[1], 0);
        const RH = 28, TOP = 70, HEAD = 42;
        const msRow = P.milestones.some(m => m.targetDate);
        const MSH = RH + 16;   // milestone row: two lanes so close labels don't overlap
        const W = tableW + total * dayW + 280, H = TOP + HEAD + (msRow ? MSH : 0) + rows.length * RH + 34;
        const scale = Math.max(1, Math.min(2, 16000 / W, 16000 / H));
        const cv = document.createElement('canvas');
        cv.width = Math.ceil(W * scale); cv.height = Math.ceil(H * scale);
        const g = cv.getContext('2d');
        g.scale(scale, scale);
        const font = (w, px) => `${w} ${px}px ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif`;
        const fit = (text, max) => { text = String(text || ''); if (g.measureText(text).width <= max) return text; while (text && g.measureText(text + '…').width > max) text = text.slice(0, -1); return text + '…'; };
        const x0 = tableW, x = iso => x0 + D.daysBetween(start, iso) * dayW;
        const y0 = TOP + HEAD + (msRow ? MSH : 0);

        g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, W, H);
        // Title block
        g.fillStyle = '#1F2A37'; g.font = font(700, 20); g.fillText(fit(P.name, W - 40), 14, 30);
        g.fillStyle = '#6B7280'; g.font = font(400, 12);
        g.fillText(`Gantt chart · ${PMT.methodName(P.method)} · ${D.fmt(s.start, { day: 'numeric', month: 'short', year: 'numeric' })} → ${D.fmt(s.finishDate, { day: 'numeric', month: 'short', year: 'numeric' })} · exported ${D.fmt(today, { day: 'numeric', month: 'short', year: 'numeric' })}`, 14, 52);

        // Weekend shading + month/week header
        for (let k = 0; k < total; k++) {
            const iso = D.addDays(start, k), dw = D.toDate(iso).getUTCDay();
            if (dayW >= 8 && (dw === 0 || dw === 6)) { g.fillStyle = '#F4F6F8'; g.fillRect(x0 + k * dayW, TOP + HEAD, dayW, H - TOP - HEAD - 34); }
        }
        g.fillStyle = '#FAFBFC'; g.fillRect(0, TOP, W, HEAD);
        g.strokeStyle = '#E2E5E9'; g.lineWidth = 1;
        g.beginPath(); g.moveTo(0, TOP + HEAD + 0.5); g.lineTo(W, TOP + HEAD + 0.5); g.stroke();
        g.font = font(700, 11); g.fillStyle = '#6B7280';
        let cx = 8;
        COLS.forEach(([label, w]) => { g.fillText(label.toUpperCase(), cx, TOP + 26); cx += w; });
        for (let k = 0; k < total; k++) {
            const iso = D.addDays(start, k), d = D.toDate(iso);
            if (d.getUTCDate() === 1 || k === 0) {
                g.fillStyle = '#1F2A37'; g.font = font(700, 11);
                g.fillText(d.toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' }), x0 + k * dayW + 4, TOP + 16);
                g.strokeStyle = '#D5D9DE'; g.beginPath(); g.moveTo(x0 + k * dayW + 0.5, TOP); g.lineTo(x0 + k * dayW + 0.5, TOP + HEAD); g.stroke();
            }
            if (d.getUTCDay() === 1) {
                g.fillStyle = '#6B7280'; g.font = font(400, 10);
                g.fillText(String(d.getUTCDate()), x0 + k * dayW + 3, TOP + 34);
                g.strokeStyle = '#EEF0F2'; g.beginPath(); g.moveTo(x0 + k * dayW + 0.5, TOP + 22); g.lineTo(x0 + k * dayW + 0.5, H - 34); g.stroke();
            }
        }
        g.strokeStyle = '#E2E5E9'; g.beginPath(); g.moveTo(x0 + 0.5, TOP); g.lineTo(x0 + 0.5, H - 34); g.stroke();

        // Milestones row
        if (msRow) {
            const my = TOP + HEAD;
            g.fillStyle = '#1F2A37'; g.font = font(700, 12); g.fillText('◆ Milestones', 8, my + 18);
            const laneEnd = [-Infinity, -Infinity];
            P.milestones.filter(m => m.targetDate).sort((a, b) => a.targetDate.localeCompare(b.targetDate)).forEach(m => {
                const items = m.itemIds.map(A.item).filter(Boolean);
                const reached = items.length && items.every(i => i.status === 'done');
                const f = PMT.schedule.milestoneForecast(P, m, s);
                const late = !reached && f && f > m.targetDate;
                const mx = x(m.targetDate) + dayW / 2;
                g.font = font(600, 10);
                const label = fit(m.name, 140), lw = g.measureText(label).width + 22;
                // First lane with room; when both are full the diamond still shows, without a name
                const free = mx - 8 > laneEnd[0] ? 0 : mx - 8 > laneEnd[1] ? 1 : -1;
                const lane = free < 0 ? 1 : free;
                if (free >= 0) laneEnd[lane] = mx + lw;
                const myc = my + 12 + lane * 18;
                g.fillStyle = reached ? '#4DAB7A' : late ? '#D44C47' : '#37352F';
                g.beginPath(); g.moveTo(mx, myc - 6); g.lineTo(mx + 6, myc); g.lineTo(mx, myc + 6); g.lineTo(mx - 6, myc); g.closePath(); g.fill();
                if (free >= 0) { g.fillStyle = '#37352F'; g.fillText(label, mx + 10, myc + 4); }
            });
            g.strokeStyle = '#E2E5E9'; g.beginPath(); g.moveTo(0, y0 - 0.5); g.lineTo(W, y0 - 0.5); g.stroke();
        }

        // Rows: table cells + bars
        const rowY = {};
        rows.forEach((r, n) => {
            const y = y0 + n * RH;
            if (r.item) rowY[r.item.id] = y + RH / 2;
            if (r.kind === 'group' || r.kind === 'label') { g.fillStyle = '#FBFBFA'; g.fillRect(0, y, W, RH); }
            g.strokeStyle = '#EEF0F2'; g.beginPath(); g.moveTo(0, y + RH - 0.5); g.lineTo(W, y + RH - 0.5); g.stroke();
            if (r.kind === 'label') { g.fillStyle = '#6B7280'; g.font = font(400, 11); g.fillText(r.text, 8, y + 18); return; }
            const i = r.item, indent = r.depth * 14;
            if (r.kind === 'group') {
                const all = descendants(i.id), done = all.filter(z => z.status === 'done').length;
                const sp = all.map(z => s.byId[z.id]).filter(Boolean);
                g.fillStyle = '#904EE2'; g.fillRect(8, y + 8, 12, 12);
                g.fillStyle = '#1F2A37'; g.font = font(700, 12);
                g.fillText(fit(`${A.code(i) ? A.code(i) + ' ' : ''}${i.title}`, COLS[0][1] + COLS[1][1] - 30), 26, y + 18);
                g.font = font(400, 11); g.fillStyle = '#6B7280';
                g.fillText(`${done}/${all.length} done`, COLS[0][1] + COLS[1][1] + 8, y + 18);
                if (sp.length) {
                    const gs = sp.map(t => t.startDate).sort()[0], ge = sp.map(t => t.endDate).sort().pop();
                    g.fillText(`${D.fmt(gs)} – ${D.fmt(ge)}`, tableW - COLS[5][1] - COLS[4][1] + 8, y + 18);
                    const bx = x(gs), bw = (D.daysBetween(gs, ge) + 1) * dayW - 2;
                    g.fillStyle = '#D9C8F7'; g.fillRect(bx, y + 11, bw, 7);
                    g.fillStyle = '#904EE2'; g.fillRect(bx, y + 11, bw * (all.length ? done / all.length : 0), 7);
                }
                return;
            }
            const t = s.byId[i.id], m = A.member(i.assigneeId);
            let cx2 = 8;
            g.font = font(600, 11); g.fillStyle = '#4B6584'; g.fillText(fit(A.keyOf(i), COLS[0][1] - 10), cx2, y + 18); cx2 += COLS[0][1];
            g.font = font(400, 12); g.fillStyle = i.status === 'done' ? '#9AA0A6' : '#1F2A37';
            g.fillText(fit(`${A.isSubtask(i) ? '↳ ' : ''}${i.title}`, COLS[1][1] - 12 - indent), cx2 + indent, y + 18); cx2 += COLS[1][1];
            g.font = font(700, 10); g.fillStyle = BAR[i.status]; g.fillText(STATUS[i.status].toUpperCase(), cx2, y + 18); cx2 += COLS[2][1];
            g.font = font(400, 11); g.fillStyle = '#2D3748'; g.fillText(fit(m ? m.name : '—', COLS[3][1] - 10), cx2, y + 18); cx2 += COLS[3][1];
            g.fillText(t ? D.fmt(t.startDate) : '—', cx2, y + 18); cx2 += COLS[4][1];
            g.fillText(t ? D.fmt(t.endDate) : '—', cx2, y + 18);
            if (t) {
                const bx = x(t.startDate), bw = Math.max(dayW - 2, (D.daysBetween(t.startDate, t.endDate) + 1) * dayW - 2);
                const pct = A.progressOf ? A.progressOf(i) : (i.status === 'done' ? 100 : 0);
                const pill = (w) => { g.beginPath(); (g.roundRect ? g.roundRect(bx, y + 7, w, 14, 7) : g.rect(bx, y + 7, w, 14)); };
                g.fillStyle = barColor(i) || BAR[i.status];
                pill(bw); g.fill();
                if (pct > 0 && pct < 100) { g.save(); pill(bw); g.clip(); g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(bx, y + 7, bw * pct / 100, 14); g.restore(); }
                if (A.state.showCritical && t.critical && i.status !== 'done') { pill(bw); g.strokeStyle = '#E5484D'; g.lineWidth = 2; g.stroke(); g.lineWidth = 1; }
                if (bw > 34) { g.fillStyle = '#FFFFFF'; g.font = font(600, 9); const lab = i.status === 'done' ? '✓' : `${pct}%`; g.fillText(lab, bx + bw / 2 - g.measureText(lab).width / 2, y + 17.5); }
                // Name and person beside the bar, like on screen
                g.font = font(400, 11); g.fillStyle = '#37352F';
                g.fillText(fit(`${i.title}${m ? ` · ${m.name}` : ''}`, 260), bx + bw + 8, y + 18);
            }
        });

        // Dependency arrows
        rows.forEach(r => {
            if (!r.item || r.kind !== 'item') return;
            const t = s.byId[r.item.id];
            if (!t) return;
            (r.item.deps || []).forEach(dep => {
                const pt = s.byId[dep];
                if (!pt || rowY[dep] == null) return;
                const bad = s.conflicts.some(c => c.from === dep && c.to === r.item.id);
                const link = PMT.schedule.linkOf(r.item, dep);
                const fromEnd = link.type === 'FS' || link.type === 'FF', toEnd = link.type === 'FF' || link.type === 'SF';
                const x1 = fromEnd ? x(pt.endDate) + dayW - 2 : x(pt.startDate), y1 = rowY[dep];
                const x2 = toEnd ? x(t.endDate) + dayW - 2 : x(t.startDate), y2 = rowY[r.item.id];
                const o1 = fromEnd ? x1 + 6 : x1 - 6, i2 = toEnd ? x2 + 6 : x2 - 6;
                g.strokeStyle = bad ? '#E5484D' : '#6B7A90'; g.fillStyle = g.strokeStyle; g.lineWidth = bad ? 1.8 : 1.3;
                g.beginPath(); g.moveTo(x1, y1); g.lineTo(o1, y1); g.lineTo(o1, (y1 + y2) / 2); g.lineTo(i2, (y1 + y2) / 2); g.lineTo(i2, y2); g.lineTo(x2 + (toEnd ? 1 : -1), y2); g.stroke();
                const dir = toEnd ? -1 : 1;
                g.beginPath(); g.moveTo(x2, y2); g.lineTo(x2 - 6 * dir, y2 - 4); g.lineTo(x2 - 6 * dir, y2 + 4); g.closePath(); g.fill();
                if (link.type !== 'FS' || link.lag) { g.font = font(600, 9); g.fillText(`${link.type}${link.lag ? (link.lag > 0 ? ' +' : ' ') + link.lag + 'd' : ''}`, i2 + (toEnd ? 3 : -28), y2 - 5); }
                g.lineWidth = 1;
            });
        });

        // Today line + legend
        if (today >= start && today <= end) { g.fillStyle = '#D44C47'; g.fillRect(x(today) + dayW / 2 - 1, TOP + HEAD, 2, H - TOP - HEAD - 34); }
        let lx = 14; const ly = H - 14;
        g.font = font(400, 11);
        (A.state.gColor === 'status' ? [['To do', BAR.todo], ['In progress', BAR.doing], ['Review', BAR.review], ['Done', BAR.done]] : []).concat([['Today', '#D44C47'], ['Darker part = % complete', '#777']]).forEach(([label, c]) => {
            g.fillStyle = c; g.fillRect(lx, ly - 9, 14, 10); g.fillStyle = '#2D3748'; g.fillText(label, lx + 19, ly); lx += g.measureText(label).width + 40;
        });
        g.fillStyle = '#9AA0A6'; g.fillText('Made with PM Ready', W - 120, ly);
        return cv;
    }

    const closeMenu = () => PMT.exporter.closeMenus();

    A.action('ganttPng', async () => {
        closeMenu();
        if (await PMT.exporter.png(ganttCanvas(), `${safeName()}-gantt.png`)) toast('Gantt chart downloaded as an image', 'good');
        else toast('Could not create the image. Try collapsing some rows.', 'bad');
    });
    A.action('ganttPdf', async () => {
        closeMenu();
        if (await PMT.exporter.pdf(ganttCanvas(), `${safeName()}-gantt.pdf`, `${A.P.name} - Gantt chart`)) toast('Gantt chart downloaded as a PDF', 'good');
        else toast('Could not create the PDF. Try collapsing some rows.', 'bad');
    });

    A.action('ganttCsv', () => {
        closeMenu();
        const s = PMT.schedule.buildSchedule(A.P);
        const q = v => { const t = String(v ?? ''); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
        const head = ['Key', 'WBS', 'Type', 'Summary', A.groupWord(), 'Parent', 'Status', 'Assignee', 'Assignee email', 'Start', 'Due', 'Working days', 'Depends on', 'Milestones'];
        if (A.F.points) head.push('Estimate (points)');
        if (A.F.moscow) head.push('Priority');
        if (A.F.iterations) head.push(A.F.iterName);
        const lines = [head.map(q).join(',')];
        const ordered = [];
        const walk = (i, depth) => { ordered.push(i); A.subtasksOf(i.id).forEach(c => walk(c, depth + 1)); };
        A.groups().forEach(g => A.childrenOf(g.id).forEach(i => walk(i, 1)));
        A.ranked().filter(i => !i.parentId || !A.item(i.parentId)).forEach(i => walk(i, 0));
        ordered.forEach(i => {
            const t = s.byId[i.id], m = A.member(i.assigneeId);
            let grp = A.item(i.parentId); while (grp && grp.kind !== 'group') grp = A.item(grp.parentId);
            const row = [A.keyOf(i), A.code(i), A.isSubtask(i) ? 'Subtask' : ({ task: 'Task', story: 'Story', bug: 'Bug' }[i.type] || 'Task'), i.title, grp ? grp.title : '', A.isSubtask(i) ? A.keyOf(A.item(i.parentId)) : '', STATUS[i.status], m ? m.name : '', m ? m.email || '' : '',
                t ? t.startDate : '', t ? t.endDate : '', t ? t.duration : '', (i.deps || []).map(d => A.item(d)).filter(Boolean).map(A.keyOf).join(' '), A.P.milestones.filter(x => x.itemIds.includes(i.id)).map(x => x.name).join('; ')];
            if (A.F.points) row.push(i.estimate ?? '');
            if (A.F.moscow) row.push(i.moscow ? ({ M: 'Must', S: 'Should', C: 'Could', W: "Won't" })[i.moscow] : '');
            if (A.F.iterations) row.push(A.P.iterations.find(x => x.id === i.iterationId)?.name || '');
            lines.push(row.map(q).join(','));
        });
        // BOM so Excel opens UTF-8 correctly
        PMT.ui.download(`${safeName()}-gantt.csv`, '﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8');
        toast(`Exported ${ordered.length} items as a spreadsheet`, 'good');
    });

    // ─── List actions ───
    A.action('jtToggle', el => { A.state.collapsed[el.dataset.id] = !A.state.collapsed[el.dataset.id]; A.render(); document.querySelector(`[data-act="jtToggle"][data-id="${el.dataset.id}"]`)?.focus(); });
    A.action('jtZoom', el => { A.state.ganttZoom = el.dataset.v; A.state.gScroll = null; A.render(); });
    A.action('jtMode', el => { A.state.gMode = el.dataset.v; savePrefs(); A.render(); });
    A.action('jtToday', () => { A.state.gScroll = null; A.render(); });
    A.action('jtCritical', el => { A.state.showCritical = el.checked; A.render(); });
    A.action('jtOpts', el => { const d = el.parentElement; d.open = !d.open; A.state.gOpts = d.open; });
    // Full screen: the whole view (toolbar + chart) fills the screen; Esc leaves
    function isFull() { return document.body.classList.contains('gantt-full'); }
    function setFull(on) {
        document.body.classList.toggle('gantt-full', on);
        // The whole page goes full screen (so messages and the task window still show); CSS makes the chart fill it
        const root = document.documentElement;
        try {
            if (on && root.requestFullscreen && !document.fullscreenElement) root.requestFullscreen().catch(() => {});
            if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
        } catch (e) { /* the CSS version still fills the window */ }
        A.render();
        document.querySelector('[data-act="jtFull"]')?.focus();
    }
    A.action('jtFull', () => setFull(!isFull()));
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && isFull()) setFull(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && isFull() && !document.fullscreenElement && !document.querySelector('dialog[open]')) setFull(false); });
    window.addEventListener('hashchange', () => { if (isFull() && location.hash !== '#schedule') setFull(false); });
    A.action('jtColor', el => { A.state.gColor = el.dataset.v; savePrefs(); A.render(); });
    A.action('jtAvail', el => { A.state.gAvail = el.checked; savePrefs(); A.render(); });
    A.action('jtFold', el => {
        const fold = el.dataset.v === '1';
        [...A.groups(), ...A.work().filter(i => A.subtasksOf(i.id).length)].forEach(i => { A.state.collapsed[i.id] = fold; });
        A.render();
    });
    A.action('jtAddSub', el => {
        A.state.addSubFor = A.state.addSubFor === el.dataset.id ? null : el.dataset.id;
        A.state.collapsed[el.dataset.id] = false;
        A.render();
    });
    A.action('jtStatus', el => { const it = A.item(el.dataset.id); if (A.setStatus(it, el.value)) A.commit(); else el.value = it.status; });
    A.action('jtWho', el => { const it = A.item(el.dataset.id); it.assigneeId = el.value || null; A.commit(`${A.keyOf(it)} assigned to ${A.member(it.assigneeId)?.name || 'nobody'}`); });
    A.action('jtTick', el => {
        const it = A.item(el.dataset.id);
        const next = it.status === 'done' ? 'todo' : 'done';
        if (A.setStatus(it, next)) A.commit(null, next === 'done' ? `${A.keyOf(it)} done ✓` : null, 'good');
    });
    A.action('jtDate', el => {
        const it = A.item(el.dataset.id);
        const s = PMT.schedule.buildSchedule(A.P).byId[it.id];
        let start = it.startDate || s?.startDate || null, due = it.dueDate || s?.endDate || null;
        if (el.dataset.field === 'startDate') {
            if (!el.value) { it.startDate = null; it.dueDate = null; return A.commit(`Cleared dates of ${A.keyOf(it)}`); }
            const len = start && due ? D.daysBetween(start, due) : Math.max(0, (Number(it.duration) || 1) - 1);
            start = el.value;
            if (!due || due < start) due = D.addDays(start, len);
        } else {
            if (!el.value) { it.startDate = null; it.dueDate = null; return A.commit(`Cleared dates of ${A.keyOf(it)}`); }
            due = el.value;
            if (!start || start > due) start = due;
        }
        it.startDate = start; it.dueDate = due; it.duration = D.spanDays(start, due);
        A.commit(`${A.keyOf(it)} dates set to ${D.fmt(start)} – ${D.fmt(due)}`);
    });
    A.action('jtPickDate', el => {
        const input = el.nextElementSibling;
        try { input.showPicker(); }
        catch (_) { A.openItem(input.dataset.id); }   // browsers without showPicker: edit in the dialog
    });
    A.action('jtCritToggle', () => { A.state.showCritical = !A.state.showCritical; A.render(); });
    A.action('jtMsToggle', () => {
        if (!A.F.milestones) {
            A.P.settings.tools = { ...(A.P.settings.tools || {}), milestones: true };
            A.refreshFeatures();
            A.state.gMs = true;
            savePrefs();
            return A.commit('Switched on Milestones', 'Milestones switched on. Add one in the ◆ row.', 'good');
        }
        A.state.gMs = !A.state.gMs; savePrefs(); A.render();
    });
    // Click a dependency arrow: change its type and lag, or remove it
    A.action('jtLinkEdit', (el, e) => {
        document.getElementById('jtLinkPop')?.remove();
        const to = A.item(el.dataset.to), from = A.item(el.dataset.from);
        const link = PMT.schedule.linkOf(to, from.id);
        const pop = document.createElement('div');
        pop.id = 'jtLinkPop';
        pop.className = 'jt-linkpop';
        pop.setAttribute('role', 'dialog');
        pop.setAttribute('aria-label', 'Dependency');
        pop.innerHTML = `<div class="jlp-h"><span class="key">${A.keyOf(from)}</span> → <span class="key">${A.keyOf(to)}</span></div>
            <div class="jlp-types">${Object.entries(PMT.schedule.LINK_TYPES).map(([k, l]) => `<button type="button" data-t="${k}" aria-pressed="${link.type === k}"><b>${k}</b><small>${l}</small></button>`).join('')}</div>
            <label class="jlp-lag">Lag <input class="input" type="number" min="-60" max="60" step="1" value="${link.lag}"> working days <span class="muted small">(negative = lead)</span></label>
            <div class="jlp-foot"><button type="button" class="btn btn-danger btn-sm" data-x="del">Remove</button><span><button type="button" class="btn btn-ghost btn-sm" data-x="close">Cancel</button> <button type="button" class="btn btn-primary btn-sm" data-x="save">Save</button></span></div>`;
        document.body.appendChild(pop);
        const r = { left: e.clientX, top: e.clientY };
        pop.style.left = `${Math.min(r.left, innerWidth - pop.offsetWidth - 12)}px`;
        pop.style.top = `${Math.min(r.top + 10, innerHeight - pop.offsetHeight - 12)}px`;
        let type = link.type;
        pop.querySelectorAll('[data-t]').forEach(b => b.addEventListener('click', () => { type = b.dataset.t; pop.querySelectorAll('[data-t]').forEach(x => x.setAttribute('aria-pressed', x === b)); }));
        const close = () => { pop.remove(); document.removeEventListener('pointerdown', outside, true); };
        const outside = ev => { if (!pop.contains(ev.target)) close(); };
        setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
        pop.addEventListener('keydown', ev => { if (ev.key === 'Escape') close(); });
        pop.querySelector('[data-x="close"]').addEventListener('click', close);
        pop.querySelector('[data-x="del"]').addEventListener('click', () => {
            close();
            to.deps = (to.deps || []).filter(d => d !== from.id);
            if (to.depTypes) delete to.depTypes[from.id];
            if (to.depLags) delete to.depLags[from.id];
            A.commit(`Removed dependency ${A.keyOf(from)} → ${A.keyOf(to)}`, 'Dependency removed');
        });
        pop.querySelector('[data-x="save"]').addEventListener('click', () => {
            const lag = Math.max(-60, Math.min(60, Math.round(Number(pop.querySelector('.jlp-lag input').value) || 0)));
            close();
            to.depTypes = { ...(to.depTypes || {}) }; to.depLags = { ...(to.depLags || {}) };
            if (type === 'FS') delete to.depTypes[from.id]; else to.depTypes[from.id] = type;
            if (!lag) delete to.depLags[from.id]; else to.depLags[from.id] = lag;
            A.commit(`${A.keyOf(from)} → ${A.keyOf(to)} is now ${PMT.schedule.LINK_TYPES[type]}${lag ? `, lag ${lag}d` : ''}`, `${type}${lag ? ` ${lag > 0 ? '+' : ''}${lag}d` : ''}: ${A.keyOf(from)} → ${A.keyOf(to)}`, 'good');
        });
        pop.querySelector(`[data-t="${type}"]`).focus();
    });
    A.action('jtUnlink', el => {
        const to = A.item(el.dataset.to), from = A.item(el.dataset.from);
        if (!confirm(`Remove the dependency: ${A.keyOf(to)} waits for ${A.keyOf(from)}?`)) return;
        to.deps = (to.deps || []).filter(d => d !== from.id);
        A.commit(`Removed dependency ${A.keyOf(from)} → ${A.keyOf(to)}`, 'Dependency removed');
    });
    A.action('jtFix', () => {
        const moved = PMT.schedule.resolveConflicts(A.P);
        A.work().forEach(i => { if (i.startDate && i.dueDate) i.duration = D.spanDays(i.startDate, i.dueDate); });
        A.commit(`Fixed dependency conflicts (${moved} move${moved === 1 ? '' : 's'})`, `Moved ${moved} item${moved === 1 ? '' : 's'} so every dependency is respected`, 'good');
    });
    A.action('jtGroup', (form, v) => {
        const title = (v.title || '').trim();
        if (!title) return;
        const g = { id: PMT.uid('g_'), kind: 'group', title, order: A.groups().length, raci: {} };
        A.P.items.push(g);
        A.log(`Added ${A.groupWord().toLowerCase()} "${title}"`);
        A.commit(null, `Added ${title}. Add its tasks below it.`, 'good');
        document.querySelector(`[data-form="jtCreate"][data-parent="${g.id}"] input`)?.focus();
    });
    A.action('jtMsAdd', (form, v) => {
        const name = (v.name || '').trim();
        if (!name) return;
        // Starts at the end of the work scheduled so far (or in two weeks); drag the ◆ to move it
        const s = PMT.schedule.buildSchedule(A.P);
        const target = Object.keys(s.byId).length ? s.finishDate : D.addWorkdays(D.todayISO(), 10);
        A.P.milestones.push({ id: PMT.uid('ms_'), name, itemIds: [], targetDate: target });
        A.commit(`Added milestone "${name}"`, `Added ◆ ${name} on ${D.fmt(target)}. Drag it to move it.`, 'good');
        document.querySelector('[data-form="jtMsAdd"] input')?.focus();
    });
    A.action('jtCreate', (form, v) => {
        const title = (v.title || '').trim();
        if (!title) return;
        const parentId = form.dataset.parent || null;
        const parent = parentId ? A.item(parentId) : null;
        const it = A.newItem({ title, parentId, order: A.work().filter(x => x.parentId === parentId).length, status: 'todo' });
        if (parent && parent.kind !== 'group') {
            it.iterationId = parent.iterationId || null;
            it.assigneeId = parent.assigneeId || null;
        }
        A.P.items.push(it);
        A.log(`Created ${A.keyOf(it)} "${title}"`);
        A.commit(null, `Created ${A.keyOf(it)}`, 'good');
        document.querySelector(`[data-form="jtCreate"][data-parent="${parentId || ''}"] input`)?.focus();
    });
})();
