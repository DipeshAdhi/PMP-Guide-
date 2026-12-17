/* ===================================================================
   Project app core: loading/saving, routing, shell, shared helpers,
   event delegation, and the work-item editor.
   Views register themselves with PMT.app.register(key, { render, mount }).
   Actions register with PMT.app.action(name, fn) and are triggered by
   data-act (click), data-change (change), and data-form (submit).
   =================================================================== */
(function () {
    const { esc, toast, avatar, STATUS, MOSCOW } = PMT.ui;
    const D = PMT.dates;
    const A = PMT.app = { P: null, F: null, view: 'overview', views: {}, actions: {}, state: {} };

    A.register = (key, def) => { A.views[key] = def; };
    A.action = (name, fn) => { A.actions[name] = fn; };

    // ─── Data helpers ───
    A.member = id => A.P.members.find(m => m.id === id) || null;
    A.item = id => A.P.items.find(i => i.id === id) || null;
    A.groups = () => A.P.items.filter(i => i.kind === 'group').sort((a, b) => a.order - b.order);
    A.work = () => A.P.items.filter(i => i.kind !== 'group');
    A.childrenOf = gid => A.work().filter(i => i.parentId === gid).sort((a, b) => a.order - b.order);
    A.ranked = () => A.work().sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
    // Subtasks: work items whose parent is another work item (not a deliverable/epic)
    A.isSubtask = i => !!(i.parentId && A.item(i.parentId) && A.item(i.parentId).kind !== 'group');
    A.subtasksOf = id => A.work().filter(i => i.parentId === id).sort((a, b) => a.order - b.order);
    A.topItems = () => A.ranked().filter(i => !A.isSubtask(i));   // backlog, planning: subtasks follow their parent
    A.syncSubtasks = parent => A.subtasksOf(parent.id).forEach(st => { st.iterationId = parent.iterationId || null; });
    A.keyOf = i => i.kind === 'group' ? '' : `${A.P.key}-${i.number}`;
    // Create a work item with an issue number; caller pushes it
    A.newItem = (fields = {}) => ({
        id: PMT.uid('i_'), kind: 'item', type: 'task', title: '', description: '', status: 'backlog',
        rank: A.nextRank(), order: 0, deps: [], parentId: null, assigneeId: null, estimate: null, duration: null,
        moscow: A.F.moscow ? 'S' : null, priority: 'medium', iterationId: null, number: A.P.nextNumber++, createdAt: new Date().toISOString(), ...fields
    });
    // Older projects: add keys/numbers and dates where missing
    A.migrate = () => {
        const P = A.P;
        if (!P.key) P.key = PMT.projectKey(P.name);
        if (!P.nextNumber) P.nextNumber = 1;
        if (!Array.isArray(P.events)) P.events = [];
        A.ranked().forEach(i => { if (!i.number) i.number = P.nextNumber++; });
        if (A.F.schedule) PMT.schedule.fillDates(P);
    };
    A.activeIteration = () => A.P.iterations.find(i => i.status === 'active') || null;
    // Several sprints can be planned ahead; the planning screen works on the selected one
    A.plannedIterations = () => A.P.iterations.filter(i => i.status === 'planned').sort((a, b) => a.start.localeCompare(b.start));
    A.plannedIteration = () => {
        const list = A.plannedIterations();
        return list.find(i => i.id === A.state.planIterId) || list[0] || null;
    };
    // Pages the project manager hid from the sidebar (Settings → Sidebar); their data is kept
    A.ALWAYS_SHOWN = ['overview', 'work', 'team', 'settings'];
    A.refreshFeatures = () => {
        A.F = PMT.features(A.P.method, A.P.settings.tools || {});
        const hidden = A.P.settings.hiddenViews || [];
        A.F.allViews = A.F.views;
        A.F.views = A.F.views.filter(v => A.views[v] && (A.ALWAYS_SHOWN.includes(v) || !hidden.includes(v)));
        A.F.allViews = A.F.allViews.filter(v => A.views[v]);
    };
    A.hooks = [];   // run after every render (e.g. the running-timer chip)
    // When a tool is switched on, give existing items the fields it needs
    A.fillForFeatures = () => {
        const P = A.P, F = A.F;
        if (F.iterations && !P.settings.iterationDays) P.settings.iterationDays = F.defaultIterationDays;
        if (F.flow && !P.settings.wipLimit) P.settings.wipLimit = 3;
        A.work().forEach(i => {
            if (F.moscow && !i.moscow) i.moscow = 'S';
            if (F.points && (i.estimate == null || i.estimate === '') && i.duration) i.estimate = PMT.pointsFor(Number(i.duration));
            if ((F.schedule || F.cpm) && !i.duration) i.duration = i.estimate ? Math.max(1, Math.round(Number(i.estimate))) : 1;
        });
        if (F.schedule) PMT.schedule.fillDates(P);
    };
    A.groupWord = () => A.F.wbs ? (A.F.hierarchy ? 'Deliverable (WBS)' : 'Deliverable / epic') : 'Epic';
    A.code = item => {
        if (!A.F.wbs) return '';
        const gs = A.groups();
        if (item.kind === 'group') return String(gs.indexOf(item) + 1);
        const parent = A.item(item.parentId);
        if (!parent) return '';
        const siblings = parent.kind === 'group' ? A.childrenOf(parent.id).filter(x => !A.isSubtask(x)) : A.subtasksOf(parent.id);
        const base = parent.kind === 'group' ? String(gs.indexOf(parent) + 1) : A.code(parent);
        return base ? `${base}.${siblings.indexOf(item) + 1}` : '';
    };
    A.groupName = item => A.item(item.parentId)?.title || '';
    A.nextRank = () => Math.max(-1, ...A.work().map(i => i.rank ?? 0)) + 1;
    A.log = text => {
        A.P.activity.push({ at: new Date().toISOString(), text });
        if (A.P.activity.length > 300) A.P.activity.splice(0, A.P.activity.length - 300);
    };

    // Status changes keep timestamps for flow metrics and burndowns
    A.setStatus = (item, status) => {
        if (item.status === status) return true;
        if (A.F.flow && status === 'doing' && item.status !== 'doing') {
            const limit = Number(A.P.settings.wipLimit) || 3;
            const inProgress = A.work().filter(i => i.status === 'doing').length;
            if (inProgress >= limit) {
                toast(`WIP limit reached: ${limit} items already in progress. Finish one first.`, 'warn');
                return false;
            }
        }
        const now = new Date().toISOString();
        if (status === 'doing' && !item.startedAt) item.startedAt = now;
        if (status === 'done') { item.doneAt = now; if (!item.startedAt) item.startedAt = now; }
        else delete item.doneAt;
        A.log(`"${item.title}" moved from ${STATUS[item.status]} to ${STATUS[status]}`);
        item.status = status;
        return true;
    };

    // ─── Saving ───
    function setSaved(error) {
        const el = document.getElementById('saved');
        if (!el) return;
        el.className = `saved ${error ? 'err' : ''}`;
        el.textContent = error ? 'Not saved' : `Saved ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    }
    A.saving = 0;
    A.save = async () => {
        A.saving++;
        try { await PMT.store.save(A.P); setSaved(false); }
        catch (e) {
            setSaved(true);
            if (e.code === 'conflict') showBanner('conflict', `⚠️ ${PMT.ui.esc(e.userMessage)} Your latest change was not saved.`, 'Reload');
            else if (e.code === 'team_locked') showBanner('conflict', `🔒 ${PMT.ui.esc(e.userMessage)} Reload to undo your change.`, 'Reload');
            else toast(e.userMessage || 'Could not save: browser storage is full or blocked.', 'bad');
        }
        finally { A.saving--; }
    };
    // Banner above the view: view-only notice or "someone else saved" conflict
    function showBanner(kind, html, button) {
        let el = document.getElementById('banner');
        if (!el) {
            el = document.createElement('div');
            el.id = 'banner';
            document.querySelector('.topbar').after(el);
        }
        el.className = `banner ${kind}`;
        el.setAttribute('role', kind === 'conflict' ? 'alert' : 'status');
        el.innerHTML = `<span>${html}</span>${button ? `<button class="btn btn-ghost btn-sm" type="button" data-act="reloadProject">${button}</button>` : ''}`;
    }
    A.action('reloadProject', () => location.reload());
    // Re-render keeps keyboard focus on the control that was used
    function focusKey(el) {
        if (!el || el === document.body) return null;
        if (el.id) return `#${CSS.escape(el.id)}`;
        const attrs = ['data-act', 'data-change', 'data-id', 'data-dir', 'data-col', 'data-m', 'data-v', 'data-to', 'data-tool'];
        const parts = attrs.filter(a => el.hasAttribute(a)).map(a => `[${a}="${CSS.escape(el.getAttribute(a))}"]`);
        return parts.length ? el.tagName.toLowerCase() + parts.join('') : null;
    }
    A.commit = async (logText, toastMsg, kind) => {
        // View-only access: undo the change on screen; the server would refuse it anyway
        if (A.readOnly) {
            A.P = JSON.parse(A.snapshot);
            A.refreshFeatures();
            render();
            toast('You have view-only access to this project.', 'warn');
            return;
        }
        if (logText) A.log(logText);
        const key = focusKey(document.activeElement);
        render();
        if (key) document.querySelector(key)?.focus();
        if (toastMsg) toast(toastMsg, kind);
        await A.save();
    };

    // ─── Shell ───
    // Pages that show the same data in different ways are one page with tabs (like a Notion database)
    A.GROUPS = { work: ['work', 'sheet', 'board', 'calendar', 'schedule', 'cpm', 'timeline'], team: ['team', 'org', 'resources'] };
    A.groupOf = v => Object.keys(A.GROUPS).find(g => A.GROUPS[g].includes(v)) || null;
    A.state.lastIn = {};
    // Sidebar: one entry per page (a group counts once)
    A.NAV_SECTIONS = [
        ['Plan', ['overview', 'srs', 'work', 'iterations', 'milestones']],
        ['Control', ['changes', 'risks']],
        ['Team', ['team', 'time', 'files']]
    ];
    const ICONS = A.ICONS = { cpm: '🧮', time: '⏱', sheet: '🧾', files: '📁', org: '🧭', srs: '📐', resources: '📌', overview: '🏠', work: '📋', board: '🗂️', calendar: '📅', iterations: '🔁', timeline: '🗓️', schedule: '📊', milestones: '🏁', team: '👥', changes: '📝', risks: '⚠️', settings: '⚙️' };
    A.viewLabel = key => key === 'work' ? A.F.workLabel : key === 'iterations' ? `${A.F.iterName}s` : PMT.VIEW_LABELS[key];
    // Page title (a group's name) and tab label (the view inside it)
    A.pageLabel = key => { const g = A.groupOf(key); return g === 'team' ? 'People' : g === 'work' ? A.F.workLabel : A.viewLabel(key); };
    A.pageIcon = key => { const g = A.groupOf(key); return g === 'team' ? '👥' : g === 'work' ? '📋' : ICONS[key]; };
    A.tabLabel = key => key === 'work' ? (A.F.hierarchy ? 'WBS' : 'List') : key === 'team' ? 'Team' : key === 'sheet' ? 'Table' : A.viewLabel(key);
    const TAB_ICONS = { cpm: '🧮', work: '☰', sheet: '▦', board: '▥', calendar: '📅', schedule: '📊', timeline: '🗓️', team: '👥', org: '🧭', resources: '💼' };

    function renderShell() {
        const P = A.P, F = A.F;
        const counts = {
            work: A.work().filter(i => i.status !== 'done').length,
            board: A.work().filter(i => i.status === 'doing').length,
            changes: P.changes.filter(c => c.status === 'proposed').length,
            risks: P.risks.filter(r => r.status === 'open').length
        };
        document.getElementById('sidebar').innerHTML = `
            <a class="ws" href="index.html" title="All projects"><span class="ws-ico" aria-hidden="true">${esc((P.name.trim()[0] || 'P').toUpperCase())}</span><span class="ws-t"><strong>${esc(P.name)}</strong><small>${PMT.methodIcon(P.method)} ${esc(PMT.methodName(P.method))}</small></span><span class="ws-sw" aria-hidden="true">⇅</span></a>
            ${A.meta ? `<div class="ws-role" title="${esc(PMT.ROLE_HELP[A.meta.role])}">${A.meta.companyName ? `🏢 ${esc(A.meta.companyName)} · ` : ''}${PMT.ROLE_LABELS[A.meta.role]}</div>` : ''}
            <nav aria-label="Project">${navHtml(counts)}</nav>
            <div class="foot">${PMT.cloud ? PMT.userMenuHtml() : ''}<a href="index.html">📁 All projects</a><a href="../index.html">🎓 PM Ready home</a></div>`;
        const crumbs = document.getElementById('crumbs');
        if (crumbs) crumbs.innerHTML = `<a href="index.html">Projects</a><span aria-hidden="true">/</span><span class="c-proj">${esc(P.name)}</span><span aria-hidden="true">/</span><span class="c-page">${A.pageIcon(A.view)} ${esc(A.pageLabel(A.view))}</span>`;
    }

    function navHtml(counts) {
        const F = A.F, placed = new Set();
        // A group's entry opens the tab used last (or its first visible tab)
        const target = v => { const g = A.groupOf(v); if (!g) return v; const vis = A.GROUPS[g].filter(x => F.views.includes(x)); return vis.includes(A.state.lastIn[g]) ? A.state.lastIn[g] : (vis[0] || v); };
        const current = v => A.view === v || (A.groupOf(v) && A.groupOf(v) === A.groupOf(A.view));
        const link = v => `<a href="#${target(v)}" ${current(v) ? 'aria-current="page"' : ''}><span class="nav-i" aria-hidden="true">${A.pageIcon(v)}</span><span class="nav-l">${esc(A.groupOf(v) ? A.pageLabel(v) : A.viewLabel(v))}</span>${counts[v] ? `<span class="count">${counts[v]}</span>` : ''}</a>`;
        Object.values(A.GROUPS).flat().forEach(v => { if (!['work', 'team'].includes(v)) placed.add(v); });
        const secs = A.NAV_SECTIONS.map(([title, keys]) => {
            const list = keys.filter(v => F.views.includes(v));
            list.forEach(v => placed.add(v));
            return list.length ? `<div class="nav-sec"><span class="nav-h">${esc(title)}</span>${list.map(link).join('')}</div>` : '';
        }).join('');
        const rest = F.views.filter(v => !placed.has(v) && v !== 'settings');
        const hiddenN = F.allViews.length - F.views.length;
        return `${secs}${rest.length ? `<div class="nav-sec">${rest.map(link).join('')}</div>` : ''}
            <div class="nav-sec">${link('settings')}${A.readOnly ? '' : `<button type="button" class="nav-custom" data-act="customiseSidebar"><span class="nav-i" aria-hidden="true">＋</span><span class="nav-l">Pages &amp; tools${hiddenN ? ` <span class="muted">· ${hiddenN} off</span>` : ''}</span></button>`}</div>`;
    }
    A.action('customiseSidebar', () => {
        A.state.scrollTo = 'pagesCard';
        if (A.view === 'settings') { document.getElementById('pagesCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); A.state.scrollTo = null; }
        else location.hash = '#settings';
    });

    function render() {
        if (!A.F.views.includes(A.view)) A.view = 'overview';
        renderShell();
        renderSwitcher();
        const def = A.views[A.view];
        const g = A.groupOf(A.view);
        if (g) A.state.lastIn[g] = A.view;
        const out = def.render();
        document.getElementById('viewTitle').textContent = A.pageLabel(A.view);
        const ico = document.getElementById('viewIcon');
        if (ico) ico.textContent = A.pageIcon(A.view);
        document.body.classList.remove('side-open');
        document.body.dataset.view = A.view;   // wide views (Gantt, timeline, table) use more of the width
        document.getElementById('viewSub').textContent = out.sub || '';
        document.getElementById('view').innerHTML = out.html;
        if (def.mount) def.mount(document.getElementById('view'));
        A.hooks.forEach(h => h());
    }
    A.render = render;

    // ─── View switcher: the same work shown as a sheet, list, board, calendar, Gantt… ───
    const SAME_DATA = ['sheet', 'work', 'board', 'calendar', 'schedule', 'timeline'];
    function renderSwitcher() {
        const el = document.getElementById('vswitch');
        if (!el) return;
        const g = A.groupOf(A.view);
        const list = g ? A.GROUPS[g].filter(v => A.F.views.includes(v)) : [];
        el.hidden = list.length < 2;
        el.setAttribute('aria-label', `${A.pageLabel(A.view)} views`);
        el.innerHTML = list.map(v => `<a href="#${v}" ${A.view === v ? 'aria-current="page"' : ''}>${A.view === v ? '<span class="vs-ind" aria-hidden="true"></span>' : ''}<span class="vs-t"><span aria-hidden="true">${TAB_ICONS[v] || ICONS[v]}</span><span class="vs-l">${esc(A.tabLabel(v))}</span></span></a>`).join('')
            + (A.readOnly ? '' : `<button type="button" class="vs-more" data-act="customiseSidebar" title="Choose which views this project shows">＋ View</button>`);
    }

    // Each work item keeps a name across views, so it glides from a row to a card to a bar
    const ITEM_SEL = '[data-vt], .kcard[data-id], tr.clickable[data-id], .jt-row[data-row-id]';
    function nameItems(on) {
        const view = document.getElementById('view'), seen = new Set();
        view.querySelectorAll(ITEM_SEL).forEach(el => {
            const id = el.dataset.vt || el.dataset.rowId || el.dataset.id;
            const r = on && !seen.has(id) && seen.size < 120 ? el.getBoundingClientRect() : null;
            const show = r && r.bottom > 0 && r.top < innerHeight && r.width > 0;
            if (show) seen.add(id);
            el.style.viewTransitionName = show ? `vt-${id.replace(/[^\w-]/g, '_')}` : '';
        });
    }
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
    function route() {
        const v = location.hash.slice(1) || 'overview';
        const from = A.view;
        const to = A.F.views.includes(v) ? v : 'overview';
        const go = () => {
            A.view = to;
            render();
            window.scrollTo(0, 0);
            document.getElementById('view').focus({ preventScroll: true });
            if (morph) nameItems(true);
        };
        const morph = SAME_DATA.includes(from) && SAME_DATA.includes(to);
        if (!document.startViewTransition || reduceMotion.matches || from === to || !document.getElementById('view').innerHTML) {
            go();
        } else {
            const order = A.F.views;
            document.documentElement.dataset.vtDir = order.indexOf(to) < order.indexOf(from) ? 'back' : 'fwd';
            document.documentElement.dataset.vtKind = morph ? 'morph' : 'slide';
            if (morph) nameItems(true);
            const t = document.startViewTransition(go);
            t.finished.finally(() => { nameItems(false); delete document.documentElement.dataset.vtKind; });
        }
    }

    // ─── Event delegation ───
    document.addEventListener('click', e => {
        const el = e.target.closest('[data-act]');
        if (!el || el.disabled) return;
        const fn = A.actions[el.dataset.act];
        if (fn) { e.preventDefault(); fn(el, e); }
    });
    document.addEventListener('change', e => {
        const el = e.target.closest('[data-change]');
        if (el && A.actions[el.dataset.change]) A.actions[el.dataset.change](el, e);
    });
    document.addEventListener('submit', e => {
        const form = e.target.closest('[data-form]');
        if (!form || !A.actions[form.dataset.form]) return;
        e.preventDefault();
        A.actions[form.dataset.form](form, Object.fromEntries(new FormData(form)));
    });

    // ─── Work-item editor (Jira-style: content on the left, details on the right) ───
    const dlg = () => document.getElementById('itemDialog');
    const TYPES = [['task', 'Task'], ['story', 'User story'], ['bug', 'Bug']];
    // A dependency chip: in "Waits for", the link type (FS/SS/FF/SF) and lag can be changed
    const depChip = (o, removable = true, link = { type: 'FS', lag: 0 }) => `<span class="dchip" data-dep="${o.id}">${removable ? `<input type="hidden" name="dep" value="${o.id}">` : ''}<span class="key">${A.keyOf(o)}</span><span class="dchip-t">${esc(o.title)}</span>${removable
        ? `<select class="dchip-type" name="depType_${o.id}" aria-label="Link type with ${A.keyOf(o)}" title="Finish-to-start, Start-to-start, Finish-to-finish, Start-to-finish">${Object.entries(PMT.schedule.LINK_TYPES).map(([k, l]) => `<option value="${k}" ${link.type === k ? 'selected' : ''} title="${l}">${k}</option>`).join('')}</select><input class="dchip-lag" type="number" name="depLag_${o.id}" value="${link.lag || ''}" placeholder="lag" min="-60" max="60" step="1" aria-label="Lag in working days after ${A.keyOf(o)}" title="Lag in working days (negative = lead)"><button type="button" class="dchip-x" aria-label="Remove dependency on ${A.keyOf(o)}">✕</button>`
        : `<span class="pill">${link.type}${link.lag ? (link.lag > 0 ? '+' : '') + link.lag : ''}</span><span class="pill ${o.status}">${STATUS[o.status]}</span>`}</span>`;

    A.openItem = (id, defaults = {}) => {
        const F = A.F, P = A.P;
        const it = id ? A.item(id) : null;
        const isGroup = it ? it.kind === 'group' : defaults.kind === 'group';
        const groupWord = A.groupWord();
        const head = document.getElementById('dlgTitle');
        dlg().classList.toggle('wide', !isGroup);

        if (isGroup) {
            head.textContent = it ? `Edit ${groupWord.toLowerCase()}` : `New ${groupWord.toLowerCase()}`;
            document.getElementById('dlgBody').innerHTML = `
                <div class="field"><label for="fTitle">${groupWord} name</label><input class="input" id="fTitle" name="title" required maxlength="100" value="${esc(it ? it.title : '')}"></div>
                <p class="muted small">${F.wbs ? 'Deliverables group work packages in the work breakdown structure.' : 'Epics group related backlog items.'}</p>`;
        } else {
            const v = it || { title: '', description: '', type: 'task', status: defaults.status || 'backlog', parentId: defaults.parentId || null, assigneeId: null, estimate: '', moscow: F.moscow ? 'S' : null, deps: [], iterationId: defaults.iterationId || null, startDate: '', dueDate: '' };
            const parent = v.parentId ? A.item(v.parentId) : null;
            const isSub = !!(parent && parent.kind !== 'group');
            const subs = it && !isSub ? A.subtasksOf(it.id) : [];
            const subsDone = subs.filter(x => x.status === 'done').length;
            const deps = (v.deps || []).map(A.item).filter(Boolean);
            const blocks = it ? A.work().filter(x => (x.deps || []).includes(it.id)) : [];
            const linkedMs = it ? P.milestones.filter(m => m.itemIds.includes(it.id)).map(m => m.id) : (defaults.milestoneId ? [defaults.milestoneId] : []);
            const descendants = new Set();
            if (it) { const walk = pid => A.subtasksOf(pid).forEach(c => { descendants.add(c.id); walk(c.id); }); walk(it.id); }
            const parentItems = A.topItems().filter(x => !it || (x.id !== it.id && !descendants.has(x.id)));
            const iterOptions = P.iterations.filter(i => i.status !== 'closed');

            // Breadcrumb like Jira: Parent / KEY-12
            head.innerHTML = `${parent ? `<span class="crumb">${isSub ? `<span class="key">${A.keyOf(parent)}</span>` : `📁 ${esc(parent.title)}`}</span><span class="muted"> / </span>` : ''}<span class="key">${it ? A.keyOf(it) : 'New'}</span>${isSub ? ' <span class="pill">Subtask</span>' : ''}`;

            const row = (label, forId, control) => `<div class="ed-row"><label for="${forId}">${label}</label>${control}</div>`;
            document.getElementById('dlgBody').innerHTML = `<div class="ed">
                <div class="ed-main">
                    <label class="sr-only" for="fTitle">Title</label>
                    <textarea class="ed-title" id="fTitle" name="title" required maxlength="140" rows="1" placeholder="${isSub ? 'What needs to be done?' : F.hierarchy ? 'Name the deliverable, e.g. Login page' : 'e.g. As a teacher, I can mark attendance'}">${esc(v.title)}</textarea>
                    <label class="ed-label" for="fDesc">Description</label>
                    <textarea class="textarea ed-desc" id="fDesc" name="description" maxlength="2000" placeholder="Add details, acceptance criteria, links…">${esc(v.description)}</textarea>

                    ${it && !isSub ? `<section class="ed-sec" aria-labelledby="subH">
                        <div class="ed-sec-head"><h3 id="subH">Subtasks</h3>${subs.length ? `<span class="muted small">${subsDone} of ${subs.length} done</span>` : ''}</div>
                        ${subs.length ? `<div class="bar" style="margin-bottom: 0.5rem;"><div style="width:${subsDone / subs.length * 100}%; background: var(--ok)"></div></div>` : ''}
                        <ul class="ed-subs" id="edSubs">${subs.map(st => `<li>
                            <button type="button" class="jt-tick ${st.status === 'done' ? 'on' : ''}" data-subtick="${st.id}" aria-pressed="${st.status === 'done'}" aria-label="${st.status === 'done' ? 'Mark not done' : 'Mark done'}: ${A.keyOf(st)}">✓</button>
                            <span class="key">${A.keyOf(st)}</span><span class="ed-sub-t ${st.status === 'done' ? 'done' : ''}">${esc(st.title)}</span>
                            ${PMT.ui.avatar(A.member(st.assigneeId), 22)}<span class="pill ${st.status}">${STATUS[st.status]}</span></li>`).join('')}</ul>
                        <input class="input ed-addsub" id="subNew" maxlength="140" placeholder="＋ Add a subtask and press Enter" aria-label="New subtask title" autocomplete="off">
                    </section>` : ''}

                    ${F.schedule || F.cpm ? `<section class="ed-sec" aria-labelledby="depH">
                        <div class="ed-sec-head"><h3 id="depH">Dependencies</h3></div>
                        <div class="ed-sub">Waits for <span class="muted">(FS finish→start · SS start→start · FF finish→finish · SF start→finish; lag in working days)</span></div>
                        <div class="dchips" id="depChips">${deps.map(o => depChip(o, true, PMT.schedule.linkOf(v, o.id))).join('')}</div>
                        <div class="combo">
                            <input class="input" id="depSearch" role="combobox" aria-expanded="false" aria-controls="depList" aria-autocomplete="list" autocomplete="off" placeholder="＋ Add an item this waits for…">
                            <ul class="combo-list" id="depList" role="listbox" hidden></ul>
                        </div>
                        ${blocks.length ? `<div class="ed-sub" style="margin-top: 0.8rem;">Blocks <span class="muted">(these wait for this item)</span></div><div class="dchips">${blocks.map(o => depChip(o, false, PMT.schedule.linkOf(o, it.id))).join('')}</div>` : ''}
                    </section>` : ''}

                    <section class="ed-sec" aria-labelledby="raciH">
                        <div class="ed-sec-head"><h3 id="raciH">👥 People (RACI)</h3><span class="muted small">Click to cycle: R → A → C → I → none</span></div>
                        <div class="raci-pick" id="raciPick">${P.members.map(m => { const r = (v.raci || {})[m.id] || (v.assigneeId === m.id ? 'R' : ''); return `<button type="button" class="raci-p ${r ? 'r-' + r : ''}" data-raci-m="${m.id}" aria-label="${esc(m.name)}: ${({ R: 'Responsible', A: 'Accountable', C: 'Consulted', I: 'Informed' })[r] || 'not involved'}">${PMT.ui.avatar(m, 22)}<span>${esc(m.name)}</span><b>${r || '–'}</b><input type="hidden" name="raci_${m.id}" value="${r}"></button>`; }).join('') || '<span class="muted small">Add people on the Team page first.</span>'}</div>
                        <p class="small" id="raciWarn" role="status" style="color: var(--warn); margin-top: 0.3rem;"></p>
                        <p class="muted small" style="margin-top: 0.2rem;"><b>R</b> does the work (everyone marked R is an assignee and gets reminders) · <b>A</b> owns the result (one person) · <b>C</b> consulted · <b>I</b> kept informed</p>
                    </section>
                    ${A.editorExtras(it, isSub)}
                    ${F.milestones && P.milestones.length ? `<section class="ed-sec" aria-labelledby="msH">
                        <div class="ed-sec-head"><h3 id="msH">Milestones</h3><span class="muted small">Click to link or unlink</span></div>
                        <div class="tchips">${P.milestones.map(m => `<label class="tchip"><input type="checkbox" name="ms" value="${m.id}" ${linkedMs.includes(m.id) ? 'checked' : ''}><span>◆ ${esc(m.name)}${m.targetDate ? ` <small>${D.fmt(m.targetDate)}</small>` : ''}</span></label>`).join('')}</div>
                    </section>` : ''}
                </div>

                <aside class="ed-side" aria-label="Details">
                    <label class="sr-only" for="fStatus">Status</label>
                    <select class="ed-status jt-status s-${v.status}" id="fStatus" name="status">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${v.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
                    <div class="ed-fields">
                        ${row('Assignee', 'fAssignee', `<select class="select" id="fAssignee" name="assigneeId"><option value="">Unassigned</option>${P.members.map(m => `<option value="${m.id}" ${v.assigneeId === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`)}
                        ${row('Type', 'fType', `<select class="select" id="fType" name="type">${TYPES.map(([k, l]) => `<option value="${k}" ${v.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
                        ${row('Parent', 'fParent', `<select class="select" id="fParent" name="parentId"><option value="">None</option>
                            ${A.groups().length ? `<optgroup label="${esc(groupWord)}">${A.groups().map(g => `<option value="${g.id}" ${v.parentId === g.id ? 'selected' : ''}>${F.wbs ? A.code(g) + ' ' : ''}${esc(g.title)}</option>`).join('')}</optgroup>` : ''}
                            ${parentItems.length ? `<optgroup label="Subtask of">${parentItems.map(x => `<option value="${x.id}" ${v.parentId === x.id ? 'selected' : ''}>${A.keyOf(x)} ${esc(x.title)}</option>`).join('')}</optgroup>` : ''}</select>`)}
                        ${row('Start date', 'fStart', `<input class="input" type="date" id="fStart" name="startDate" value="${v.startDate || ''}">`)}
                        ${row('Due date', 'fDue', `<input class="input" type="date" id="fDue" name="dueDate" value="${v.dueDate || ''}">`)}
                        ${F.cpm && !F.schedule ? row('Duration', 'fDur', `<input class="input" type="number" min="1" max="999" step="1" id="fDur" name="duration" value="${v.duration ?? ''}" placeholder="Working days">`) : ''}
                        ${F.points ? row('Estimate', 'fEst', `<input class="input" type="number" min="0" max="100" step="1" id="fEst" name="estimate" value="${v.estimate ?? ''}" placeholder="Points">`) : ''}
                        ${row('Priority', 'fPrio', `<select class="select prio-select" id="fPrio" name="priority">${Object.entries(PMT.PRIORITY).map(([k, p]) => `<option value="${k}" ${(v.priority || 'medium') === k ? 'selected' : ''}>${p.icon}  ${p.label}</option>`).join('')}</select>`)}
                        ${row('Risk', 'fRiskP', `<span class="risk-pick"><select class="select" id="fRiskP" name="riskP" aria-label="Risk likelihood (1–5)" title="Likelihood"><option value="">Likelihood</option>${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${v.risk?.p === n ? 'selected' : ''}>L${n}</option>`).join('')}</select><select class="select" id="fRiskI" name="riskI" aria-label="Risk impact (1–5)" title="Impact"><option value="">Impact</option>${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${v.risk?.i === n ? 'selected' : ''}>I${n}</option>`).join('')}</select></span>`)}
                        ${it ? (() => { const r = A.taskRisk(it); return r.reasons.length ? `<div class="ed-risknote ${r.level || ''}">⚠ ${r.reasons.map(esc).join('<br>')}</div>` : ''; })() : ''}
                        ${F.moscow ? row('MoSCoW', 'fMos', `<select class="select" id="fMos" name="moscow">${Object.entries(MOSCOW).map(([k, l]) => `<option value="${k}" ${v.moscow === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`) : ''}
                        ${F.iterations && !isSub ? row(F.iterName, 'fIter', `<select class="select" id="fIter" name="iterationId"><option value="">Not planned</option>${iterOptions.map(i => `<option value="${i.id}" ${v.iterationId === i.id ? 'selected' : ''}>${esc(i.name)}${i.status === 'active' ? ' (active)' : ''}</option>`).join('')}</select>`) : ''}
                    </div>
                    ${it ? `<p class="ed-meta">Created ${it.createdAt ? new Date(it.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—'}${it.doneAt ? ` · Done ${new Date(it.doneAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}` : ''}</p>` : ''}
                </aside>
            </div>`;
            wireEditor(it);
        }
        document.getElementById('dlgDelete').hidden = !it || A.readOnly;
        dlg().classList.toggle('ro', !!A.readOnly);
        dlg().dataset.id = id || '';
        dlg().dataset.kind = isGroup ? 'group' : 'item';
        if (!dlg().open) dlg().showModal();
        document.getElementById('fTitle').focus();
    };

    function wireEditor(it) {
        A.wireExtras(it);
        // RACI chips: cycle the letter; the main-assignee select follows the first R
        const pick = document.getElementById('raciPick');
        const assigneeSel = document.getElementById('fAssignee');
        const NAMES = { R: 'Responsible', A: 'Accountable', C: 'Consulted', I: 'Informed' };
        if (pick) pick.addEventListener('click', e => {
            const b = e.target.closest('[data-raci-m]');
            if (!b || A.readOnly) return;
            const order = ['', 'R', 'A', 'C', 'I'];
            const input = b.querySelector('input');
            const next = order[(order.indexOf(input.value) + 1) % order.length];
            input.value = next;
            b.className = `raci-p ${next ? 'r-' + next : ''}`;
            b.querySelector('b').textContent = next || '–';
            b.setAttribute('aria-label', `${A.member(b.dataset.raciM).name}: ${NAMES[next] || 'not involved'}`);
            const rs = [...pick.querySelectorAll('input')].filter(x => x.value === 'R').map(x => x.name.slice(5));
            if (assigneeSel && !rs.includes(assigneeSel.value)) assigneeSel.value = rs[0] || '';
            // RACI rule of thumb: exactly one Accountable
            const aN = [...pick.querySelectorAll('input')].filter(x => x.value === 'A').length;
            document.getElementById('raciWarn').textContent = aN > 1 ? `⚠ ${aN} people are Accountable; keep exactly one.` : '';
        });
        if (assigneeSel && pick) assigneeSel.addEventListener('change', () => {
            // Choosing a main assignee marks them Responsible
            const chip = pick.querySelector(`[data-raci-m="${assigneeSel.value}"]`);
            if (!chip) return;
            chip.querySelector('input').value = 'R';
            chip.className = 'raci-p r-R';
            chip.querySelector('b').textContent = 'R';
        });
        const title = document.getElementById('fTitle');
        const grow = () => { title.style.height = 'auto'; title.style.height = `${title.scrollHeight}px`; };
        title.addEventListener('input', grow);
        title.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });   // titles are one paragraph
        requestAnimationFrame(grow);
        const status = document.getElementById('fStatus');
        status.addEventListener('change', () => { status.className = `ed-status jt-status s-${status.value}`; });

        // Subtasks: tick and add without leaving the editor
        const subNew = document.getElementById('subNew');
        if (subNew) {
            subNew.addEventListener('keydown', e => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                const t = subNew.value.trim();
                if (!t) return;
                const st = A.newItem({ title: t, parentId: it.id, status: 'todo', order: A.subtasksOf(it.id).length, iterationId: it.iterationId || null, assigneeId: it.assigneeId || null });
                A.P.items.push(st);
                A.commit(`Created ${A.keyOf(st)} "${t}"`);
                refreshSubtasks(it);
                document.getElementById('subNew').focus();
            });
            document.getElementById('edSubs').addEventListener('click', e => {
                const b = e.target.closest('[data-subtick]');
                if (!b) return;
                const st = A.item(b.dataset.subtick);
                if (A.setStatus(st, st.status === 'done' ? 'todo' : 'done')) { A.commit(); refreshSubtasks(it); document.querySelector(`[data-subtick="${st.id}"]`)?.focus(); }
            });
        }

        // Dependency picker: search, arrow keys, Enter to add; loops are left out
        const input = document.getElementById('depSearch');
        if (!input) return;
        const list = document.getElementById('depList'), chips = document.getElementById('depChips');
        let active = 0, options = [];
        const selected = () => [...chips.querySelectorAll('input[name="dep"]')].map(i => i.value);
        const eligible = () => A.work().filter(o => (!it || (o.id !== it.id && !PMT.schedule.wouldCycle(A.P.items, it.id, o.id))) && !selected().includes(o.id));
        const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
        const draw = () => {
            const q = input.value.trim().toLowerCase();
            options = eligible().filter(o => !q || `${A.keyOf(o)} ${o.title}`.toLowerCase().includes(q)).slice(0, 8);
            active = Math.max(0, Math.min(active, options.length - 1));
            list.innerHTML = options.map((o, k) => `<li role="option" id="depopt-${k}" aria-selected="${k === active}" data-k="${k}"><span class="key">${A.keyOf(o)}</span> ${esc(o.title)} <span class="pill ${o.status}">${STATUS[o.status]}</span></li>`).join('') || '<li class="combo-empty">No matching items</li>';
            list.hidden = false;
            input.setAttribute('aria-expanded', 'true');
            if (options.length) input.setAttribute('aria-activedescendant', `depopt-${active}`);
        };
        const add = o => { chips.insertAdjacentHTML('beforeend', depChip(o)); input.value = ''; active = 0; draw(); };
        input.addEventListener('focus', draw);
        input.addEventListener('input', () => { active = 0; draw(); });
        input.addEventListener('keydown', e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(active + 1, options.length - 1); draw(); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); draw(); }
            else if (e.key === 'Enter') { e.preventDefault(); if (options[active]) add(options[active]); }
        });
        input.addEventListener('blur', () => setTimeout(close, 120));
        list.addEventListener('mousedown', e => { const li = e.target.closest('[data-k]'); if (li) { e.preventDefault(); add(options[Number(li.dataset.k)]); } });
        chips.addEventListener('click', e => { const x = e.target.closest('.dchip-x'); if (x) { x.closest('.dchip').remove(); input.focus(); } });
    }

    function refreshSubtasks(it) {
        const subs = A.subtasksOf(it.id), done = subs.filter(x => x.status === 'done').length;
        const sec = document.getElementById('edSubs').closest('.ed-sec');
        sec.querySelector('.ed-sec-head').innerHTML = `<h3 id="subH">Subtasks</h3><span class="muted small">${done} of ${subs.length} done</span>`;
        let bar = sec.querySelector('.bar');
        if (!bar) { sec.querySelector('.ed-sec-head').insertAdjacentHTML('afterend', '<div class="bar" style="margin-bottom: 0.5rem;"><div style="background: var(--ok)"></div></div>'); bar = sec.querySelector('.bar'); }
        bar.firstElementChild.style.width = `${subs.length ? done / subs.length * 100 : 0}%`;
        document.getElementById('edSubs').innerHTML = subs.map(st => `<li>
            <button type="button" class="jt-tick ${st.status === 'done' ? 'on' : ''}" data-subtick="${st.id}" aria-pressed="${st.status === 'done'}" aria-label="${st.status === 'done' ? 'Mark not done' : 'Mark done'}: ${A.keyOf(st)}">✓</button>
            <span class="key">${A.keyOf(st)}</span><span class="ed-sub-t ${st.status === 'done' ? 'done' : ''}">${esc(st.title)}</span>
            ${PMT.ui.avatar(A.member(st.assigneeId), 22)}<span class="pill ${st.status}">${STATUS[st.status]}</span></li>`).join('');
        document.getElementById('subNew').value = '';
    }

    function saveDialog(e) {
        e.preventDefault();
        const form = document.getElementById('dlgForm');
        const fd = new FormData(form);
        const title = String(fd.get('title') || '').trim();
        if (!title) { document.getElementById('fTitle').focus(); return; }
        const id = dlg().dataset.id, kind = dlg().dataset.kind;
        const P = A.P, F = A.F, now = new Date().toISOString();

        if (kind === 'group') {
            if (id) { A.item(id).title = title; A.log(`Renamed ${A.groupWord().toLowerCase()} to "${title}"`); }
            else {
                P.items.push({ id: PMT.uid('g_'), kind: 'group', title, order: A.groups().length, raci: {} });
                A.log(`Added ${A.groupWord().toLowerCase()} "${title}"`);
            }
            dlg().close();
            A.commit(null, id ? 'Saved' : `Added "${title}"`, 'good');
            return;
        }

        let it = id ? A.item(id) : null;
        const isNew = !it;
        if (isNew) {
            it = A.newItem();
            P.items.push(it);
        }
        const parentId = fd.get('parentId') || null;
        if (isNew || it.parentId !== parentId) it.order = parentId ? A.work().filter(x => x.parentId === parentId && x.id !== it.id).length : 0;
        // Dates: keep start ≤ due; the duration follows the dates
        let startDate = fd.get('startDate') || null, dueDate = fd.get('dueDate') || null;
        if (startDate && dueDate && dueDate < startDate) [startDate, dueDate] = [dueDate, startDate];
        if (startDate && !dueDate) dueDate = D.addWorkdays(startDate, Math.max(1, Number(it.duration) || 1) - 1);
        if (dueDate && !startDate) startDate = dueDate;
        it.startDate = startDate;
        it.dueDate = dueDate;
        if (startDate && dueDate) it.duration = D.spanDays(startDate, dueDate);
        Object.assign(it, {
            title, description: String(fd.get('description') || ''), type: fd.get('type') || 'task',
            assigneeId: fd.get('assigneeId') || null, parentId
        });
        // RACI: several people can be Responsible; the main assignee is always one of them
        const raci = {};
        for (const [k, val] of fd.entries()) if (k.startsWith('raci_') && val && A.member(k.slice(5))) raci[k.slice(5)] = val;
        if (it.assigneeId) raci[it.assigneeId] = 'R';
        if (!it.assigneeId) it.assigneeId = Object.keys(raci).find(k => raci[k] === 'R') || null;
        it.raci = raci;
        if (F.cpm && !F.schedule && fd.get('duration')) it.duration = Math.max(1, Math.min(999, Math.round(Number(fd.get('duration'))) || 1));
        if (F.points) it.estimate = fd.get('estimate') === '' ? null : Number(fd.get('estimate'));
        if (F.schedule || F.cpm) {
            it.deps = fd.getAll('dep').filter(d => !PMT.schedule.wouldCycle(P.items, it.id, d));
            const types = {}, lags = {};
            it.deps.forEach(d => {
                const t = fd.get(`depType_${d}`), lag = Math.round(Number(fd.get(`depLag_${d}`)) || 0);
                if (t && t !== 'FS' && PMT.schedule.LINK_TYPES[t]) types[d] = t;
                if (lag) lags[d] = Math.max(-60, Math.min(60, lag));
            });
            it.depTypes = types; it.depLags = lags;
        }
        if (F.moscow) it.moscow = fd.get('moscow');
        it.priority = PMT.PRIORITY[fd.get('priority')] ? fd.get('priority') : 'medium';
        const rp = Number(fd.get('riskP')), ri = Number(fd.get('riskI'));
        it.risk = rp && ri ? { p: rp, i: ri } : null;
        if (F.iterations) {
            // Subtasks travel with their parent's sprint
            const parent = A.item(parentId);
            it.iterationId = parent && parent.kind !== 'group' ? (parent.iterationId || null) : (fd.get('iterationId') || null);
            A.syncSubtasks(it);
        }
        if (F.milestones) {
            const chosen = fd.getAll('ms');
            P.milestones.forEach(m => {
                const has = m.itemIds.includes(it.id);
                if (chosen.includes(m.id) && !has) m.itemIds.push(it.id);
                if (!chosen.includes(m.id) && has) m.itemIds = m.itemIds.filter(x => x !== it.id);
            });
        }
        const status = fd.get('status');
        if (status && status !== it.status && !A.setStatus(it, status)) { /* WIP limit: keep old status */ }
        A.log(isNew ? `Added "${title}"` : `Updated "${title}"`);
        dlg().close();
        A.commit(null, isNew ? `Added "${title}"` : 'Saved', 'good');
    }

    function deleteFromDialog() {
        const id = dlg().dataset.id;
        const it = A.item(id);
        if (!it) return;
        const P = A.P;
        if (it.kind === 'group') {
            const kids = A.childrenOf(id);
            if (!confirm(`Delete "${it.title}"? Its ${kids.length} item(s) will be kept but ungrouped.`)) return;
            kids.forEach(k => { k.parentId = null; });
        } else {
            const subs = [];
            const walk = pid => A.subtasksOf(pid).forEach(c => { subs.push(c.id); walk(c.id); });
            walk(id);
            if (!confirm(`Delete ${A.keyOf(it)} "${it.title}"${subs.length ? ` and its ${subs.length} subtask${subs.length > 1 ? 's' : ''}` : ''}? This can't be undone.`)) return;
            P.items = P.items.filter(x => !subs.includes(x.id));
            P.items.forEach(x => { if (x.deps) x.deps = x.deps.filter(d => !subs.includes(d)); });
            P.milestones.forEach(m => { m.itemIds = m.itemIds.filter(x => !subs.includes(x)); });
        }
        P.items = P.items.filter(x => x.id !== id);
        P.items.forEach(x => { if (x.deps) x.deps = x.deps.filter(d => d !== id); });
        P.milestones.forEach(m => { m.itemIds = m.itemIds.filter(x => x !== id); });
        A.log(`Deleted "${it.title}"`);
        dlg().close();
        A.commit(null, `Deleted "${it.title}"`);
    }

    // Common actions used by several views
    A.action('openItem', el => A.openItem(el.dataset.id));
    A.action('newItem', el => A.openItem(null, { ...el.dataset }));
    A.action('newGroup', () => A.openItem(null, { kind: 'group' }));

    // ─── Boot ───
    async function boot() {
        const id = new URLSearchParams(location.search).get('id');
        const P = id ? await PMT.store.get(id) : null;
        if (!P) {
            document.body.innerHTML = `<main class="page"><div class="card empty"><div class="big">🔍</div><h2>Project not found</h2>
                <p>It may have been deleted, or it was created in another browser.</p><p style="margin-top: 1rem;"><a class="btn btn-primary" href="index.html">Go to your projects</a></p></div></main>`;
            return;
        }
        A.P = normalize(P);
        A.refreshFeatures();
        A.migrate();
        if (PMT.cloud) startCloud();
        document.title = `${P.name} - PM Ready Project Tool`;
        document.getElementById('dlgForm').addEventListener('submit', saveDialog);
        document.getElementById('dlgCancel').addEventListener('click', () => dlg().close());
        document.getElementById('dlgClose').addEventListener('click', () => dlg().close());
        document.getElementById('dlgDelete').addEventListener('click', deleteFromDialog);
        dlg().addEventListener('cancel', e => {
            const list = document.getElementById('depList');
            if (list && !list.hidden) { e.preventDefault(); list.hidden = true; }
        });
        document.getElementById('sideToggle')?.addEventListener('click', () => document.body.classList.toggle('side-open'));
        document.getElementById('sideScrim')?.addEventListener('click', () => document.body.classList.remove('side-open'));
        document.getElementById('addItemTop').addEventListener('click', () => A.openItem(null, A.view === 'board' && A.F.iterations && A.activeIteration() ? { iterationId: A.activeIteration().id, status: 'todo' } : {}));
        window.addEventListener('hashchange', route);
        // Another tab saved this project: reload it so both tabs show the same data
        window.addEventListener('storage', async e => {
            if (e.key !== PMT.STORE_KEY) return;
            const fresh = await PMT.store.get(A.P.id);
            if (!fresh) { toast('This project was deleted in another tab.', 'bad'); return; }
            if (fresh.updatedAt !== A.P.updatedAt) {
                A.P = normalize(fresh);
                A.refreshFeatures();
                render();
                toast('Updated with changes from another tab.');
            }
        });
        route();
        setSaved(false);
        A.comments.counts().then(() => { if (['board', 'work'].includes(A.view)) render(); });
        const linkItem = new URLSearchParams(location.search).get('item');
        if (linkItem && A.item(linkItem)) A.openItem(linkItem);
        // Your tasks due soon (server mode: matched by your email on the team)
        const me = A.myMemberId();
        const mine = me ? A.dueSoon(me, 2) : [];
        if (mine.length) toast(`You have ${mine.length} task${mine.length > 1 ? 's' : ''} due soon or overdue. See the Overview.`, 'warn');
    }
    A.boot = boot;

    // Fill in anything a project document is missing (older exports, documents made by other tools)
    function normalize(P) {
        ['items', 'members', 'milestones', 'iterations', 'changes', 'risks', 'events', 'activity'].forEach(k => { if (!Array.isArray(P[k])) P[k] = []; });
        P.settings = Object.assign({ iterationDays: 10, wipLimit: 3 }, P.settings);
        P.settings.tools = P.settings.tools || {};
        P.startDate = P.startDate || PMT.dates.todayISO();
        return P;
    }

    // ─── Server mode: role, view-only, and other people's saves ───
    function startCloud() {
        A.meta = PMT.store.meta(A.P.id);
        A.readOnly = ['viewer', 'commenter'].includes(A.meta.role);
        A.snapshot = JSON.stringify(A.P);
        if (A.readOnly) {
            document.getElementById('addItemTop').hidden = true;
            showBanner('view-only', A.meta.role === 'commenter'
                ? '💬 <strong>Commenter.</strong> You can look around, download, and comment on tasks and the project, but not change them.'
                : '👁 <strong>View only.</strong> You can look around and download, but not change this project. Ask the project manager for edit access.');
        }
        // Check every 20 s whether a teammate saved; skip while typing in the editor or saving
        setInterval(async () => {
            if (document.hidden || A.saving || dlg().open || document.getElementById('evDialog')?.open) return;
            try {
                const remote = await PMT.store.remoteVersion(A.P.id);
                if (!remote) return;
                const fresh = await PMT.store.get(A.P.id);
                if (!fresh) return;
                A.P = normalize(fresh);
                A.refreshFeatures();
                A.migrate();
                A.snapshot = JSON.stringify(A.P);
                document.getElementById('banner')?.classList.contains('conflict') && document.getElementById('banner').remove();
                render();
                toast(`Updated with changes from ${remote.updatedBy || 'a teammate'}.`);
            } catch (e) { /* offline for a moment; try again next time */ }
        }, 20000);
    }
})();
