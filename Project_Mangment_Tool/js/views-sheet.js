/* ===================================================================
   Three views:
   • Sheet      a spreadsheet-style grid of all work, in coloured sections
                (by deliverable/epic, status, or person), editable in place
   • Files      every file and link: uploads and links on tasks, plus links for the whole project
   • Org chart  who reports to whom (drag a person onto their manager)
   =================================================================== */
(function () {
    const A = PMT.app;
    const { esc, toast, avatar, colorFor, STATUS } = PMT.ui;
    const D = PMT.dates;

    // ══════════════════════════ Sheet ══════════════════════════
    const STATUS_COLORS = { backlog: '#6B7280', todo: '#2F6FD0', doing: '#C98A06', review: '#7A5CD6', done: '#1F9D6B' };
    const S = () => (A.state.sheet = A.state.sheet || { by: 'group', q: '', done: true, closed: {} });

    // Red / amber / green, like a status column in a project sheet
    function health(i) {
        if (i.status === 'done') return ['done', 'Done'];
        const today = D.todayISO(), r = A.taskRisk(i);
        if (i.dueDate && i.dueDate < today) return ['red', `Overdue since ${D.fmt(i.dueDate)}`];
        if (r.level === 'high') return ['red', r.reasons.join(' · ')];
        if (r.level) return ['amber', r.reasons.join(' · ')];
        if (i.dueDate && D.daysBetween(today, i.dueDate) <= 3) return ['amber', 'Due within 3 days'];
        return ['green', 'On track'];
    }
    const RANK = { red: 3, amber: 2, green: 1, done: 0 };
    const worst = items => items.map(i => health(i)[0]).sort((a, b) => RANK[b] - RANK[a])[0] || 'green';
    const STEP = { backlog: 0, todo: 0, doing: 50, review: 80, done: 100 };
    function progress(i) {
        if (i.status === 'done') return 100;
        const subs = A.subtasksOf(i.id);
        if (subs.length) return Math.round(subs.reduce((n, s) => n + progress(s), 0) / subs.length);
        const cl = i.checklist || [];
        if (cl.length) return Math.round(cl.filter(c => c.done).length / cl.length * 100);
        return STEP[i.status] ?? 0;
    }
    A.progressOf = progress;   // also used by the Gantt bars
    const avg = items => items.length ? Math.round(items.reduce((n, i) => n + progress(i), 0) / items.length) : 0;

    function sections() {
        const s = S(), F = A.F;
        if (s.by === 'status') return Object.keys(STATUS).map(k => ({ key: 's:' + k, title: STATUS[k], color: STATUS_COLORS[k], items: A.ranked().filter(i => i.status === k), add: { status: k } }));
        if (s.by === 'person') {
            const list = A.P.members.map(m => ({ key: 'p:' + m.id, title: m.name, sub: m.role, color: colorFor(m.id), items: A.ranked().filter(i => A.isAssigned(i, m.id)), add: { assigneeId: m.id } }));
            return list.concat([{ key: 'p:none', title: 'Unassigned', color: '#6B7280', items: A.ranked().filter(i => !A.assignees(i).length), add: {} }]);
        }
        const groups = A.groups().map(g => ({ key: 'g:' + g.id, group: g, title: `${F.wbs ? A.code(g) + ' ' : ''}${g.title}`, color: colorFor(g.id), items: A.childrenOf(g.id).filter(i => !A.isSubtask(i)), add: { parentId: g.id }, tree: true }));
        const loose = A.topItems().filter(i => !i.parentId || !A.item(i.parentId));
        return groups.concat(loose.length || !groups.length ? [{ key: 'g:none', title: groups.length ? `Not in a ${F.wbs ? 'deliverable' : 'epic'}` : 'All work', color: '#6B7280', items: loose, add: {}, tree: true }] : []);
    }

    function matches(i) {
        const s = S(), q = s.q.trim().toLowerCase();
        if (!s.done && i.status === 'done') return false;
        if (!q) return true;
        return [i.title, A.keyOf(i), ...A.assignees(i).map(id => A.member(id).name)].some(t => String(t).toLowerCase().includes(q));
    }

    const COLS = 9;
    function row(i, sec, depth) {
        const [h, why] = health(i);
        const n = A.commentCounts[i.id] || 0, att = (i.files || []).length + (i.links || []).length;
        const today = D.todayISO();
        const bell = i.status !== 'done' && i.dueDate && D.daysBetween(today, i.dueDate) <= 2 && A.assignees(i).length;
        const pct = progress(i), ro = A.readOnly ? 'disabled' : '';
        const who = A.assignees(i).map(id => A.member(id));
        return `<tr class="sh-row ${i.status === 'done' ? 'is-done' : ''}" data-vt="${i.id}">
            <td class="sh-ind">${att ? `<span title="${att} link${att === 1 ? '' : 's'} or file${att === 1 ? '' : 's'}">📎</span>` : ''}${n ? `<span title="${A.commentOpen[i.id] || 0} open of ${n} comments">💬</span>` : ''}${A.mentionsMine[i.id] ? '<span title="You are mentioned">@</span>' : ''}${bell ? `<span title="Reminder: due ${D.fmt(i.dueDate)}">🔔</span>` : ''}</td>
            <td class="sh-chk"><input type="checkbox" ${i.status === 'done' ? 'checked' : ''} data-change="shDone" data-id="${i.id}" aria-label="Done: ${esc(i.title)}" ${ro}></td>
            <td class="sh-name"><div style="padding-left: ${depth * 1.3}rem">${depth ? '<span class="sh-sub" aria-hidden="true">↳</span>' : ''}<span class="key">${A.keyOf(i)}</span>
                <input class="sh-in" value="${esc(i.title)}" maxlength="140" data-change="shTitle" data-id="${i.id}" aria-label="Title of ${A.keyOf(i)}" ${ro}>
                <button class="icon-btn sh-open" data-act="openItem" data-id="${i.id}" aria-label="Open ${A.keyOf(i)}" title="Open">↗</button></div></td>
            <td class="sh-band" style="--g:${sec.color}"><span class="sh-pct"><span style="width:${pct}%"></span></span><span class="sh-pctn">${pct}%</span></td>
            <td class="sh-h"><span class="hdot ${h}" title="${esc(why)}" role="img" aria-label="${esc(why)}"></span></td>
            <td class="sh-who">${A.avatars(i, 2)}<span class="small">${who.length ? esc(who[0].name.split(' ')[0]) + (who.length > 1 ? ` +${who.length - 1}` : '') : '<span class="muted">—</span>'}</span></td>
            <td><select class="sh-st s-${i.status}" data-change="shStatus" data-id="${i.id}" aria-label="Status of ${A.keyOf(i)}" ${ro}>${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${i.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
            <td><input class="sh-in sh-date ${i.status !== 'done' && i.dueDate && i.dueDate < today ? 'late' : ''}" type="date" value="${i.dueDate || ''}" data-change="shDue" data-id="${i.id}" aria-label="Due date of ${A.keyOf(i)}" ${ro}></td>
            <td>${A.prioBadge(i, true)}</td></tr>`;
    }

    A.register('sheet', {
        render() {
            const s = S(), secs = sections();
            const rowsOf = (sec) => {
                if (!sec.tree) return sec.items.filter(matches).map(i => row(i, sec, A.isSubtask(i) ? 1 : 0)).join('');
                const walk = (i, d) => (matches(i) ? row(i, sec, d) : '') + A.subtasksOf(i.id).map(st => walk(st, d + 1)).join('');
                return sec.items.map(i => walk(i, 0)).join('');
            };
            const all = A.work();
            const body = secs.map(sec => {
                const closed = !!s.closed[sec.key];
                const everything = sec.tree ? sec.items.flatMap(i => [i, ...A.subtasksOf(i.id)]) : sec.items;
                const done = everything.filter(i => i.status === 'done').length;
                const w = worst(everything);
                const rows = closed ? '' : rowsOf(sec);
                const dues = everything.map(i => i.dueDate).filter(Boolean).sort();
                return `<tbody class="sh-sec" style="--g:${sec.color}">
                    <tr class="sh-head">
                        <td class="sh-ind"><button class="icon-btn sh-fold" data-act="shFold" data-k="${esc(sec.key)}" aria-expanded="${!closed}" aria-label="${closed ? 'Expand' : 'Collapse'} ${esc(sec.title)}">${closed ? '▸' : '▾'}</button></td>
                        <td class="sh-chk"><span class="sh-count" title="Done of total">${done}/${everything.length}</span></td>
                        <td class="sh-name"><strong>${esc(sec.title)}</strong>${sec.sub ? ` <span class="muted small">${esc(sec.sub)}</span>` : ''}${sec.group ? ` <button class="icon-btn" data-act="openItem" data-id="${sec.group.id}" aria-label="Edit ${esc(sec.group.title)}">✎</button>` : ''}</td>
                        <td class="sh-band solid"><span class="sh-pct"><span style="width:${avg(sec.items)}%"></span></span><span class="sh-pctn">${avg(sec.items)}%</span></td>
                        <td class="sh-h"><span class="hdot ${everything.length ? w : 'none'}" title="Worst health in this section"></span></td>
                        <td colspan="4" class="muted small">${dues.length ? `${D.fmt(dues[0])} → ${D.fmt(dues[dues.length - 1])}` : ''}</td></tr>
                    ${rows}
                    ${!closed && !A.readOnly ? `<tr class="sh-add"><td></td><td></td><td colspan="${COLS - 2}"><form data-form="shAdd" data-k="${esc(sec.key)}"><label class="sr-only" for="shAdd-${esc(sec.key)}">New task in ${esc(sec.title)}</label><input class="sh-in" id="shAdd-${esc(sec.key)}" name="title" maxlength="140" placeholder="＋ Add a task to ${esc(sec.title)}" autocomplete="off"></form></td></tr>` : ''}
                </tbody>`;
            }).join('');
            const by = [['group', A.F.wbs ? 'Deliverable' : 'Epic'], ['status', 'Status'], ['person', 'Person']];
            const anyClosed = Object.values(s.closed).some(Boolean);
            return {
                sub: `${all.length} item${all.length === 1 ? '' : 's'} · edit cells in place · ↗ opens the full item`,
                html: `<div class="view-head"><div class="toolbar">
                        <input class="input" type="search" id="shSearch" placeholder="Search the sheet" value="${esc(s.q)}" aria-label="Search the sheet" style="max-width: 16rem;">
                        <label class="small" style="display: flex; gap: 0.35rem; align-items: center;"><input type="checkbox" data-change="shShowDone" ${s.done ? 'checked' : ''}> Show done</label>
                    </div><div class="toolbar">
                        <span class="small muted">Sections by</span>
                        <div class="seg small" role="radiogroup" aria-label="Sections by">${by.map(([k, l]) => `<button role="radio" aria-checked="${s.by === k}" data-act="shBy" data-v="${k}">${l}</button>`).join('')}</div>
                        <button class="btn btn-ghost btn-sm" data-act="shFoldAll">${anyClosed ? 'Expand all' : 'Collapse all'}</button>
                    </div></div>
                    <div class="sh-legend small muted"><span><span class="hdot green"></span> On track</span><span><span class="hdot amber"></span> At risk / due soon</span><span><span class="hdot red"></span> Overdue / high risk</span><span>📎 files &amp; links · 💬 comments · 🔔 due in 2 days</span></div>
                    <div class="sh-wrap"><table class="sheet">
                        <thead><tr><th class="sh-ind"><span class="sr-only">Indicators</span></th><th class="sh-chk">Done</th><th>Task</th><th>Progress</th><th class="sh-h">Health</th><th>Assigned</th><th>Status</th><th>Due</th><th>Priority</th></tr></thead>
                        ${body}
                    </table></div>`
            };
        },
        mount(root) {
            const q = root.querySelector('#shSearch');
            if (q) q.addEventListener('input', () => { S().q = q.value; const pos = q.selectionStart; A.render(); const again = document.getElementById('shSearch'); again.focus(); again.setSelectionRange(pos, pos); });
        }
    });
    A.action('shBy', el => { S().by = el.dataset.v; S().closed = {}; A.render(); });
    A.action('shShowDone', el => { S().done = el.checked; A.render(); });
    A.action('shFold', el => { const c = S().closed; c[el.dataset.k] = !c[el.dataset.k]; A.render(); document.querySelector(`[data-act="shFold"][data-k="${CSS.escape(el.dataset.k)}"]`)?.focus(); });
    A.action('shFoldAll', () => {
        const s = S(), any = Object.values(s.closed).some(Boolean);
        s.closed = {};
        if (!any) sections().forEach(x => { s.closed[x.key] = true; });
        A.render();
    });
    A.action('shDone', el => {
        const i = A.item(el.dataset.id);
        if (!A.setStatus(i, el.checked ? 'done' : 'todo')) return A.render();
        A.commit('', el.checked ? `✓ ${A.keyOf(i)} done` : '', 'good');
    });
    A.action('shStatus', el => {
        const i = A.item(el.dataset.id);
        if (!A.setStatus(i, el.value)) return A.render();
        A.commit();
    });
    A.action('shTitle', el => {
        const i = A.item(el.dataset.id), t = el.value.trim();
        if (!t) { el.value = i.title; return; }
        if (t === i.title) return;
        const old = i.title;
        i.title = t;
        A.commit(`Renamed "${old}" to "${t}"`);
    });
    A.action('shDue', el => {
        const i = A.item(el.dataset.id);
        i.dueDate = el.value || null;
        if (i.dueDate && i.startDate && i.startDate > i.dueDate) i.startDate = i.dueDate;
        A.commit(`Due date of "${i.title}" set to ${i.dueDate ? D.fmt(i.dueDate) : 'none'}`);
    });
    A.action('shAdd', (form, v) => {
        const title = (v.title || '').trim();
        if (!title) return;
        const sec = sections().find(x => x.key === form.dataset.k);
        if (!sec) return;
        const fields = { title, status: 'todo', ...sec.add };
        if (fields.parentId) fields.order = A.childrenOf(fields.parentId).length;
        A.P.items.push(A.newItem(fields));
        A.fillForFeatures();
        const id = form.querySelector('input').id;
        A.commit(`Added "${title}"`, `Added "${title}"`, 'good');
        document.getElementById(id)?.focus();
    });

    // ══════════════════════════ Files ══════════════════════════
    const KINDS = [
        ['all', 'All', () => true],
        ['image', '🖼 Images', t => /^image\//.test(t)],
        ['pdf', '📕 PDFs', t => /pdf/.test(t)],
        ['doc', '📄 Documents', t => /word|document|text\/|rtf|presentation|powerpoint|opendocument\.text/.test(t) && !/sheet|csv/.test(t)],
        ['sheet', '📊 Spreadsheets', t => /sheet|excel|csv/.test(t)],
        ['other', '📎 Other', t => t !== 'link' && !/^image\/|pdf|word|document|text\/|rtf|presentation|powerpoint|sheet|excel|csv/.test(t)],
        ['link', '🔗 Links', t => t === 'link']
    ];
    const FS = () => (A.state.files = A.state.files || { k: 'all', q: '', sort: 'new', layout: 'grid' });
    const ext = name => (String(name).match(/\.([a-z0-9]{1,5})$/i) || [, 'file'])[1].toUpperCase();
    const allFiles = () => A.work().flatMap(i => [
        ...(PMT.cloud ? (i.files || []).map(f => ({ f, i, type: f.type || '' })) : []),
        ...(i.links || []).map(l => ({ f: { id: l.id, name: l.title || l.url, url: l.url, uploadedAt: l.addedAt }, i, type: 'link', link: A.linkKind(l.url) }))
    ]).concat((A.P.resources || []).map(r => ({ f: { id: r.id, name: r.title || r.url, url: r.url, uploadedAt: r.addedAt, note: r.note }, i: null, type: 'link', link: A.linkKind(r.url) })));

    A.register('files', {
        render() {
            const s = FS();
            const list = allFiles();
            const total = list.reduce((n, x) => n + (x.f.size || 0), 0);
            const q = s.q.trim().toLowerCase();
            const kind = KINDS.find(k => k[0] === s.k) || KINDS[0];
            const sorts = { new: (a, b) => String(b.f.uploadedAt || '').localeCompare(String(a.f.uploadedAt || '')), name: (a, b) => a.f.name.localeCompare(b.f.name), size: (a, b) => (b.f.size || 0) - (a.f.size || 0), task: (a, b) => (a.i?.number || 0) - (b.i?.number || 0) };
            const shown = list.filter(x => kind[2](x.type)).filter(x => !q || [x.f.name, x.f.by, x.i?.title, x.i && A.keyOf(x.i), x.link?.label].some(t => String(t || '').toLowerCase().includes(q))).sort(sorts[s.sort] || sorts.new);
            const when = iso => iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
            const card = ({ f, i, type, link }) => {
                if (link) return `<article class="fcard">
                    <a class="f-prev" href="${esc(f.url)}" target="_blank" rel="noopener noreferrer" tabindex="-1" aria-hidden="true"><span class="f-ico">${link.icon}</span><span class="f-ext">${esc(link.label)}</span></a>
                    <div class="f-body">
                        <a class="f-name" href="${esc(f.url)}" target="_blank" rel="noopener noreferrer" title="${esc(f.url)}">${s.layout === 'list' ? link.icon + ' ' : ''}${esc(f.name)}</a>
                        <div class="muted small">${esc(link.label)}${f.uploadedAt ? ` · ${when(f.uploadedAt)}` : ''}</div>
                        ${i ? `<button class="f-task" data-act="openItem" data-id="${i.id}" title="Open the task"><span class="key">${A.keyOf(i)}</span> ${esc(i.title)}</button>` : '<span class="f-task" style="cursor: default;">📌 Whole project</span>'}
                    </div>
                    <span class="f-acts"><a class="icon-btn" href="${esc(f.url)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${esc(f.name)}" title="Open">↗</a>${A.readOnly ? '' : `<button class="icon-btn" data-act="fLinkDel" data-id="${f.id}" data-i="${i ? i.id : ''}" aria-label="Remove link ${esc(f.name)}" title="Remove">✕</button>`}</span>
                </article>`;
                const img = /^image\/(png|jpe?g|gif|webp|avif|bmp)/.test(type);
                const open = A.fileUrl(f, /^image\/|pdf/.test(type));
                return `<article class="fcard">
                    <a class="f-prev" href="${open}" target="_blank" rel="noopener" tabindex="-1" aria-hidden="true"><span class="f-ico">${A.fileIcon(type)}</span><span class="f-ext">${esc(ext(f.name))}</span>${img ? `<img src="${A.fileUrl(f, true)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</a>
                    <div class="f-body">
                        <a class="f-name" href="${open}" target="_blank" rel="noopener" title="${esc(f.name)}">${s.layout === 'list' ? A.fileIcon(type) + ' ' : ''}${esc(f.name)}</a>
                        <div class="muted small">${A.fmtSize(f.size || 0)}${f.by ? ` · ${esc(f.by)}` : ''}${f.uploadedAt ? ` · ${when(f.uploadedAt)}` : ''}</div>
                        <button class="f-task" data-act="openItem" data-id="${i.id}" title="Open the task"><span class="key">${A.keyOf(i)}</span> ${esc(i.title)}</button>
                    </div>
                    <a class="icon-btn f-dl" href="${A.fileUrl(f)}" download aria-label="Download ${esc(f.name)}" title="Download">⬇</a>
                </article>`;
            };
            const tasks = A.work().filter(i => i.status !== 'done' || (i.files || []).length);
            return {
                sub: `${list.filter(x => !x.link).length} file${list.filter(x => !x.link).length === 1 ? '' : 's'} (${A.fmtSize(total)}) · ${list.filter(x => x.link).length} link${list.filter(x => x.link).length === 1 ? '' : 's'} · from tasks and the whole project`,
                html: `<div class="view-head"><div class="toolbar">
                        <input class="input" type="search" id="fSearch" placeholder="Search files, tasks, people" value="${esc(s.q)}" aria-label="Search files" style="max-width: 18rem;">
                        <select class="select" data-change="fSort" aria-label="Sort files" style="width: auto;">${[['new', 'Newest first'], ['name', 'Name'], ['size', 'Largest first'], ['task', 'By task']].map(([k, l]) => `<option value="${k}" ${s.sort === k ? 'selected' : ''}>Sort: ${l}</option>`).join('')}</select>
                    </div><div class="toolbar">
                        <div class="seg small" role="radiogroup" aria-label="Layout"><button role="radio" aria-checked="${s.layout === 'grid'}" data-act="fLayout" data-v="grid">▦ Grid</button><button role="radio" aria-checked="${s.layout === 'list'}" data-act="fLayout" data-v="list">☰ List</button></div>
                    </div></div>
                    <div class="f-kinds" role="radiogroup" aria-label="File type">${KINDS.map(([k, l, test]) => { const n = list.filter(x => test(x.type)).length; return `<button role="radio" aria-checked="${s.k === k}" data-act="fKind" data-v="${k}" ${n || k === 'all' ? '' : 'disabled'}>${l} <span>${n}</span></button>`; }).join('')}</div>
                    ${!A.readOnly ? `<form class="f-up" data-form="fLink"><span class="small"><strong>Add to</strong></span>
                        <label class="sr-only" for="fUpTask">Task</label><select class="select" id="fUpTask" name="itemId" required><option value="__project" ${!A.state.fUpTask || A.state.fUpTask === '__project' ? 'selected' : ''}>📌 Whole project</option><optgroup label="A task">${tasks.map(i => `<option value="${i.id}" ${A.state.fUpTask === i.id ? 'selected' : ''}>${A.keyOf(i)} ${esc(i.title)}</option>`).join('')}</optgroup></select>
                        ${PMT.cloud ? '<label class="btn btn-ghost btn-sm" for="fUpIn">📎 Upload files</label><input type="file" id="fUpIn" multiple hidden><span class="muted small">or drop here · 10 MB each</span><span class="muted small">·</span>' : ''}
                        <label class="sr-only" for="fLinkUrl">Link</label><input class="input" id="fLinkUrl" name="url" placeholder="Paste a Google Drive, Docs, or GitHub link" style="flex: 1 1 16rem; width: auto;">
                        <button class="btn btn-ghost btn-sm" type="submit">🔗 Add link</button></form>` : ''}
                    ${shown.length ? `<div class="fgrid ${s.layout}">${shown.map(card).join('')}</div>`
                        : `<div class="card empty"><div class="big">📁</div><h3>${list.length ? 'No files match' : 'No files yet'}</h3><p>${list.length ? 'Try another type or search.' : 'Files attached to any task are collected here, so the team never hunts for them.'}</p></div>`}`
            };
        },
        mount(root) {
            const q = root.querySelector('#fSearch');
            if (q) q.addEventListener('input', () => { FS().q = q.value; const pos = q.selectionStart; A.render(); const again = document.getElementById('fSearch'); again.focus(); again.setSelectionRange(pos, pos); });
            const form = root.querySelector('.f-up');
            if (!form) return;
            const sel = form.querySelector('#fUpTask'), input = form.querySelector('#fUpIn');
            sel.addEventListener('change', () => { A.state.fUpTask = sel.value; });
            if (!input) return;
            const send = async files => {
                const it = A.item(sel.value);
                if (!it) { toast('Uploaded files belong to a task. Choose the task first (links can go on the whole project).', 'warn'); sel.focus(); return; }
                if (!files.length) return;
                toast(`Uploading ${files.length} file${files.length === 1 ? '' : 's'}…`);
                let ok = 0;
                for (const file of files) {
                    try { (it.files = it.files || []).push(await A.uploadFile(it, file)); ok++; }
                    catch (e) { toast(e.message || 'Upload failed.', 'bad'); }
                }
                if (ok) A.commit(`Attached ${ok} file${ok === 1 ? '' : 's'} to "${it.title}"`, `${ok} file${ok === 1 ? '' : 's'} added to ${A.keyOf(it)}`, 'good');
            };
            input.addEventListener('change', () => { send([...input.files]); input.value = ''; });
            form.addEventListener('dragover', e => { e.preventDefault(); form.classList.add('drop'); });
            form.addEventListener('dragleave', () => form.classList.remove('drop'));
            form.addEventListener('drop', e => { e.preventDefault(); form.classList.remove('drop'); send([...e.dataTransfer.files]); });
        }
    });
    A.action('fKind', el => { FS().k = el.dataset.v; A.render(); });
    A.action('fLayout', el => { FS().layout = el.dataset.v; A.render(); });
    A.action('fSort', el => { FS().sort = el.value; A.render(); });
    A.action('fLink', (form, v) => {
        const it = A.item(v.itemId), whole = v.itemId === '__project';
        let url = (v.url || '').trim();
        if (!it && !whole) { toast('Choose where the link belongs first.', 'warn'); return; }
        if (!url) { toast('Paste a link first.', 'warn'); document.getElementById('fLinkUrl')?.focus(); return; }
        if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
        try { new URL(url); } catch (e) { toast('That doesn\'t look like a web address.', 'warn'); return; }
        if (whole) {
            (A.P.resources = A.P.resources || []).push({ id: PMT.uid('rs_'), url, title: '', addedAt: new Date().toISOString() });
            A.commit(`Added a ${A.linkKind(url).label} link to the project`, `${A.linkKind(url).icon} Link added to the project`, 'good');
            return;
        }
        (it.links = it.links || []).push({ id: PMT.uid('l_'), url, title: '', addedAt: new Date().toISOString() });
        A.commit(`Added a ${A.linkKind(url).label} link to "${it.title}"`, `${A.linkKind(url).icon} Link added to ${A.keyOf(it)}`, 'good');
    });
    A.action('fLinkDel', el => {
        const it = el.dataset.i ? A.item(el.dataset.i) : null;
        const list = it ? (it.links || []) : (A.P.resources || []);
        const l = list.find(x => x.id === el.dataset.id);
        if (!l || !confirm(`Remove the link "${l.title || l.url}"?`)) return;
        if (it) it.links = list.filter(x => x !== l); else A.P.resources = list.filter(x => x !== l);
        A.commit(`Removed link "${l.title || l.url}"`, 'Link removed');
    });

    // ══════════════════════════ Org chart ══════════════════════════
    const boss = m => (m.reportsTo && m.reportsTo !== m.id && A.member(m.reportsTo)) ? m.reportsTo : null;
    const reportsOf = id => A.P.members.filter(m => boss(m) === id);
    // Everyone below a person (to stop someone reporting to their own report)
    function below(id, acc = new Set()) {
        reportsOf(id).forEach(m => { if (!acc.has(m.id)) { acc.add(m.id); below(m.id, acc); } });
        return acc;
    }
    const OS = () => (A.state.org = A.state.org || { closed: {} });

    A.register('org', {
        render() {
            const P = A.P, edit = A.canEditTeam(), s = OS();
            if (!P.members.length) return { sub: 'Who reports to whom', html: `<div class="card empty"><div class="big">🧭</div><h3>No one on the team yet</h3><p>Add people on the Team page, then arrange them here.</p><p style="margin-top: 0.8rem;"><a class="btn btn-primary" href="#team">Go to Team</a></p></div>` };
            const roles = A.teamRoles();
            const roleColor = name => (roles.find(r => r.name === name) || {}).color || '#6B7280';
            const drawn = new Set();
            const node = m => {
                if (drawn.has(m.id)) return '';
                drawn.add(m.id);
                const kids = reportsOf(m.id).filter(k => !drawn.has(k.id));
                const mine = A.work().filter(i => A.isAssigned(i, m.id));
                const open = mine.filter(i => i.status !== 'done').length;
                const closed = !!s.closed[m.id];
                const no = below(m.id);
                const options = P.members.filter(o => o.id !== m.id && !no.has(o.id));
                return `<li>
                    <div class="org-card" style="--rc:${roleColor(m.role)}" data-org="${m.id}" ${edit ? 'draggable="true"' : ''}>
                        ${avatar(m, 40)}
                        <div class="org-who"><strong>${esc(m.name)}</strong><span class="role-tag" style="--rc:${roleColor(m.role)}">${esc(m.role || 'No role')}</span>
                            <span class="muted small">${open} open · ${mine.length - open} done${m.capacity ? ` · ${m.capacity} h/wk` : ''}</span></div>
                        ${edit ? `<label class="org-boss"><span class="sr-only">${esc(m.name)} reports to</span><select data-change="orgBoss" data-id="${m.id}" title="Reports to"><option value="">⤒ Top level</option>${options.map(o => `<option value="${o.id}" ${boss(m) === o.id ? 'selected' : ''}>↑ ${esc(o.name)}</option>`).join('')}</select></label>` : boss(m) ? '' : ''}
                        ${kids.length ? `<button class="org-fold" data-act="orgFold" data-id="${m.id}" aria-expanded="${!closed}" aria-label="${closed ? 'Show' : 'Hide'} ${kids.length} report${kids.length === 1 ? '' : 's'} of ${esc(m.name)}">${closed ? `+${below(m.id).size}` : '−'}</button>` : ''}
                    </div>
                    ${kids.length && !closed ? `<ul>${kids.map(node).join('')}</ul>` : ''}
                </li>`;
            };
            const roots = P.members.filter(m => !boss(m));
            let trees = roots.map(node).join('');
            // Anyone stuck in a loop (shouldn't happen) is still shown
            P.members.filter(m => !drawn.has(m.id)).forEach(m => { trees += node(m); });
            const managers = P.members.filter(m => reportsOf(m.id).length);
            const depth = m => { let d = 0, cur = m, guard = 0; while (boss(cur) && guard++ < 50) { cur = A.member(boss(cur)); d++; } return d; };
            const levels = Math.max(0, ...P.members.map(depth)) + 1;
            return {
                sub: `${P.members.length} people · ${levels} level${levels === 1 ? '' : 's'} · ${managers.length} manager${managers.length === 1 ? '' : 's'}`,
                html: `<div class="view-head"><div class="toolbar org-legend">${roles.map(r => `<span class="role-tag" style="--rc:${r.color}">${esc(r.name)} <b>${P.members.filter(m => m.role === r.name).length}</b></span>`).join('')}</div>
                    <div class="toolbar"><a class="btn btn-ghost btn-sm" href="#team">👥 Edit people</a></div></div>
                    ${edit ? `<p class="muted small org-hint">Drag a person onto their manager, or pick “Reports to” on the card. Drop on the strip below to make someone top level.</p>
                        <div class="org-top" data-org-top>⤒ Drop here for top level</div>` : ''}
                    <div class="org-wrap"><ul class="org">${trees}</ul></div>`
            };
        },
        mount(root) {
            if (!A.canEditTeam()) return;
            let dragId = null;
            const valid = target => dragId && target !== dragId && !below(dragId).has(target);
            root.addEventListener('dragstart', e => {
                const c = e.target.closest('.org-card');
                if (!c) return;
                dragId = c.dataset.org;
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', dragId);
                requestAnimationFrame(() => c.classList.add('dragging'));
                root.querySelector('[data-org-top]')?.classList.add('show');
            });
            root.addEventListener('dragend', () => {
                dragId = null;
                root.querySelectorAll('.dragging, .drop-ok').forEach(x => x.classList.remove('dragging', 'drop-ok'));
                root.querySelector('[data-org-top]')?.classList.remove('show');
            });
            root.addEventListener('dragover', e => {
                const c = e.target.closest('.org-card'), top = e.target.closest('[data-org-top]');
                root.querySelectorAll('.drop-ok').forEach(x => x.classList.remove('drop-ok'));
                if ((c && valid(c.dataset.org)) || (top && dragId)) { e.preventDefault(); (c || top).classList.add('drop-ok'); }
            });
            root.addEventListener('drop', e => {
                const c = e.target.closest('.org-card'), top = e.target.closest('[data-org-top]');
                if (!dragId) return;
                e.preventDefault();
                const m = A.member(dragId);
                if (top) setBoss(m, null);
                else if (c && valid(c.dataset.org)) setBoss(m, c.dataset.org);
            });
        }
    });
    function setBoss(m, id) {
        if ((boss(m) || null) === (id || null)) return;
        if (id && below(m.id).has(id)) return toast(`${A.member(id).name} already reports to ${m.name}.`, 'warn');
        m.reportsTo = id || null;
        A.commit(id ? `${m.name} now reports to ${A.member(id).name}` : `${m.name} moved to the top level`, id ? `${m.name} → reports to ${A.member(id).name}` : `${m.name} is top level`, 'good');
    }
    A.action('orgBoss', el => setBoss(A.member(el.dataset.id), el.value));
    A.action('orgFold', el => { const c = OS().closed; c[el.dataset.id] = !c[el.dataset.id]; A.render(); });
})();
