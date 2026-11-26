/* ===================================================================
   Task extras, shared by the editor and the views:
   • priority (Highest → Lowest)          • task risk (manual + automatic signals)
   • checklist inside a task               • links and file attachments per task
   • comments on tasks and the project     • "due soon" for the signed-in person
   • the Resources page (links + files of every task, plus project resources)
   Comments and files use the server when there is one (PMT.cloud);
   in browser-only mode comments live in the project and files are unavailable.
   =================================================================== */
(function () {
    const A = PMT.app;
    const { esc, toast, STATUS } = PMT.ui;
    const D = PMT.dates;

    // ─── Priority ───
    const PRIORITY = {
        highest: { label: 'Highest', icon: '⇈', rank: 0 },
        high: { label: 'High', icon: '↑', rank: 1 },
        medium: { label: 'Medium', icon: '=', rank: 2 },
        low: { label: 'Low', icon: '↓', rank: 3 },
        lowest: { label: 'Lowest', icon: '⇊', rank: 4 }
    };
    PMT.PRIORITY = PRIORITY;
    A.prio = i => PRIORITY[i.priority] ? i.priority : 'medium';
    A.prioBadge = (i, withLabel = false) => {
        const p = A.prio(i);
        return `<span class="prio p-${p}" title="Priority: ${PRIORITY[p].label}"><b aria-hidden="true">${PRIORITY[p].icon}</b>${withLabel ? PRIORITY[p].label : `<span class="sr-only">${PRIORITY[p].label} priority</span>`}</span>`;
    };
    // Priority first, then the earliest due date, then rank
    A.byPriority = (a, b) => PRIORITY[A.prio(a)].rank - PRIORITY[A.prio(b)].rank || (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || (a.rank ?? 0) - (b.rank ?? 0);

    // ─── Task risk: the higher of the manual rating, linked risks, and automatic signals ───
    A.taskRisk = i => {
        if (i.kind === 'group' || i.status === 'done') return { score: 0, level: null, reasons: [] };
        const today = D.todayISO();
        const reasons = [];
        let score = 0;
        if (i.risk && i.risk.p && i.risk.i) { score = i.risk.p * i.risk.i; reasons.push(`Rated likelihood ${i.risk.p} × impact ${i.risk.i}`); }
        A.P.risks.filter(r => r.status === 'open' && r.itemId === i.id).forEach(r => { score = Math.max(score, r.probability * r.impact); reasons.push(`Risk: ${r.title}`); });
        if (i.dueDate && i.dueDate < today) { score = Math.max(score, 16); reasons.push(`Overdue since ${D.fmt(i.dueDate)}`); }
        const lateDeps = (i.deps || []).map(A.item).filter(d => d && d.status !== 'done' && d.dueDate && (d.dueDate < today || (i.startDate && d.dueDate >= i.startDate)));
        if (lateDeps.length) { score = Math.max(score, 12); reasons.push(`Waiting on ${lateDeps.map(A.keyOf).join(', ')}`); }
        if (i.dueDate && i.dueDate >= today && D.daysBetween(today, i.dueDate) <= 2 && ['backlog', 'todo'].includes(i.status)) { score = Math.max(score, 10); reasons.push('Due within 2 days and not started'); }
        if (!A.assignees(i).length && i.dueDate && i.dueDate >= today && D.daysBetween(today, i.dueDate) <= 7) { score = Math.max(score, 8); reasons.push('No one assigned, due within a week'); }
        return { score, level: score >= 15 ? 'high' : score >= 8 ? 'medium' : score > 0 ? 'low' : null, reasons };
    };
    A.riskBadge = i => {
        const r = A.taskRisk(i);
        if (!r.level || r.level === 'low') return '';
        return `<span class="pill ${r.level === 'high' ? 'crit' : 'doing'}" title="${esc(r.reasons.join(' · '))}">⚠ ${r.level === 'high' ? 'High risk' : 'At risk'}</span>`;
    };

    // ─── Assignees: the main assignee plus everyone Responsible (RACI "R") ───
    A.assignees = i => {
        const ids = Object.entries(i.raci || {}).filter(([, v]) => v === 'R').map(([k]) => k);
        if (i.assigneeId && !ids.includes(i.assigneeId)) ids.unshift(i.assigneeId);
        return ids.filter(id => A.member(id));
    };
    A.isAssigned = (i, memberId) => A.assignees(i).includes(memberId);
    // Overlapping avatars for everyone on a task
    A.avatars = (i, max = 3) => {
        const ids = A.assignees(i);
        if (!ids.length) return PMT.ui.avatar(null);
        return `<span class="av-stack" title="${esc(ids.map(id => A.member(id).name).join(', '))}">${ids.slice(0, max).map(id => PMT.ui.avatar(A.member(id))).join('')}${ids.length > max ? `<span class="avatar av-more">+${ids.length - max}</span>` : ''}</span>`;
    };

    // ─── Who am I in this project (to show "your tasks") ───
    A.myMemberId = () => {
        const email = PMT.cloud && PMT.user ? PMT.user.email : null;
        const m = email && A.P.members.find(x => (x.email || '').toLowerCase() === email);
        return m ? m.id : null;
    };
    // Open work due within `days` (and overdue), optionally for one person
    A.dueSoon = (memberId, days = 7) => {
        const today = D.todayISO(), until = D.addDays(today, days);
        return A.work().filter(i => i.status !== 'done' && i.dueDate && i.dueDate <= until && (!memberId || A.isAssigned(i, memberId)))
            .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || A.byPriority(a, b));
    };
    A.dueLabel = i => {
        const today = D.todayISO();
        const d = D.daysBetween(today, i.dueDate);
        return d < 0 ? `<span class="due-tag late">Overdue ${-d}d</span>` : d === 0 ? '<span class="due-tag today">Due today</span>' : `<span class="due-tag">${d === 1 ? 'Tomorrow' : `In ${d} days`}</span>`;
    };

    // ─── Comments (server, or inside the project when browser-only) ───
    const api = (m, p, b) => PMAccount.api(m, `/projects/${encodeURIComponent(A.P.id)}${p}`, b);
    let peopleCache = null;
    A.comments = {
        async list(itemId) {
            if (PMT.cloud) return api('GET', `/comments${itemId ? `?itemId=${encodeURIComponent(itemId)}` : ''}`);
            const all = (A.P.comments || []).filter(c => (c.itemId || null) === (itemId || null));
            return { comments: all.map(c => ({ ...c, mine: true, canDelete: true })), canComment: true };
        },
        async add(itemId, text, mentions) {
            if (PMT.cloud) return (await api('POST', '/comments', { itemId, text, mentions })).comment;
            A.P.comments = A.P.comments || [];
            const c = { id: PMT.uid('cm_'), itemId: itemId || null, text, mentions, resolved: false, createdAt: new Date().toISOString(), author: { name: 'You' } };
            A.P.comments.push(c);
            await A.commit();
            return { ...c, mine: true, canDelete: true };
        },
        async resolve(id, resolved) {
            if (PMT.cloud) return api('PATCH', `/comments/${id}`, { resolved });
            const c = (A.P.comments || []).find(x => x.id === id);
            Object.assign(c, { resolved, resolvedBy: resolved ? 'You' : null, resolvedAt: resolved ? new Date().toISOString() : null });
            await A.commit();
            return { resolved, resolvedBy: c.resolvedBy, resolvedAt: c.resolvedAt };
        },
        async remove(id) {
            if (PMT.cloud) return api('DELETE', `/comments/${id}`);
            A.P.comments = (A.P.comments || []).filter(c => c.id !== id);
            await A.commit();
        },
        // Who can be @mentioned: [{ email, name }] (browser-only: team members by name)
        async people() {
            if (peopleCache) return peopleCache;
            if (PMT.cloud) { try { peopleCache = (await api('GET', '/comments?people=1')).people; } catch (e) { peopleCache = []; } }
            else peopleCache = A.P.members.map(m => ({ email: (m.email || m.id).toLowerCase(), name: m.name }));
            return peopleCache;
        },
        async counts() {
            let r = { counts: {}, open: {}, mine: {} };
            if (PMT.cloud) { try { r = await api('GET', '/comments?counts=1'); } catch (e) { /* keep zeros */ } }
            else (A.P.comments || []).forEach(c => { const k = c.itemId || '_project'; r.counts[k] = (r.counts[k] || 0) + 1; if (!c.resolved) r.open[k] = (r.open[k] || 0) + 1; });
            A.commentCounts = r.counts; A.commentOpen = r.open; A.mentionsMine = r.mine || {};
            refreshBell();
            return r.counts;
        }
    };
    A.commentCounts = {}; A.commentOpen = {}; A.mentionsMine = {};

    // Plain text with links and @mentions highlighted (everything escaped first)
    const ago = iso => {
        const s = (Date.now() - Date.parse(iso)) / 1000;
        return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
    };
    function richText(c, people) {
        let h = esc(c.text).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
        const names = (c.mentions || []).map(e => (people.find(p => p.email === e) || {}).name).filter(Boolean).sort((a, b) => b.length - a.length);
        names.forEach(n => { h = h.split(`@${esc(n)}`).join(`<span class="mention-tag" title="Mentioned">@${esc(n)}</span>`); });
        return h.replace(/\n/g, '<br>');
    }
    const commentHtml = (c, people, canComment) => `<li class="cmt ${c.resolved ? 'resolved' : ''}" data-cid="${c.id}">
        ${PMT.cloud ? PMAccount.avatarHtml(c.author, 28) : PMT.ui.avatar(null, 28)}
        <div class="cmt-body"><div class="cmt-head"><strong>${esc(c.author?.name || 'Someone')}</strong> <span class="muted small">${ago(c.createdAt)}${c.editedAt ? ' · edited' : ''}</span>
            ${(c.mentions || []).length ? `<span class="mention-count" title="${esc((c.mentions || []).map(e => (people.find(p => p.email === e) || { name: e }).name).join(', '))}">@ ${c.mentions.length}</span>` : ''}
            <span class="cmt-actions">${canComment ? `<button type="button" class="btn btn-ghost btn-sm cmt-resolve" data-cresolve="${c.id}" data-v="${!c.resolved}">${c.resolved ? '↺ Reopen' : '✓ Resolve'}</button>` : ''}
            ${c.canDelete ? `<button type="button" class="icon-btn" data-cdel="${c.id}" aria-label="Delete comment">✕</button>` : ''}</span></div>
        <div class="cmt-text">${richText(c, people)}</div>
        ${c.resolved ? `<div class="cmt-resolved">✓ Resolved${c.resolvedBy ? ` by ${esc(c.resolvedBy)}` : ''}${c.resolvedAt ? ` · ${ago(c.resolvedAt)}` : ''}</div>` : ''}</div></li>`;

    // A comments box: used in the task editor and on the Overview (project discussion)
    A.commentsBox = (itemId, title = 'Comments') => `<section class="ed-sec cmt-sec" data-cbox="${itemId || ''}" aria-labelledby="cmtH-${itemId || 'p'}">
        <div class="ed-sec-head"><h3 id="cmtH-${itemId || 'p'}">💬 ${title}</h3><span class="muted small cmt-sum"></span></div>
        <ul class="cmt-list"><li class="muted small">Loading…</li></ul>
        <button type="button" class="linklike small cmt-showres" hidden></button>
        <div class="cmt-new" hidden>
            <div class="mention-wrap">
                <textarea class="textarea" rows="2" maxlength="4000" placeholder="Write a comment… Type @ to mention someone. Ctrl+Enter to send." aria-label="New comment" aria-autocomplete="list"></textarea>
                <ul class="mention-pop" role="listbox" hidden></ul>
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-csend>Comment</button>
        </div></section>`;

    A.wireComments = async root => {
        const box = root.querySelector('[data-cbox]');
        if (!box) return;
        const itemId = box.dataset.cbox || null;
        const list = box.querySelector('.cmt-list');
        const showRes = box.querySelector('.cmt-showres');
        let showResolved = false, state, people = [];
        const draw = () => {
            const open = state.comments.filter(c => !c.resolved), done = state.comments.filter(c => c.resolved);
            const shown = showResolved ? state.comments : open;
            list.innerHTML = shown.length ? shown.map(c => commentHtml(c, people, state.canComment)).join('')
                : `<li class="muted small">${done.length ? 'All comments are resolved.' : state.canComment ? 'No comments yet. Ask a question or share an update; type @ to bring someone in.' : 'No comments yet.'}</li>`;
            showRes.hidden = !done.length;
            showRes.textContent = showResolved ? 'Hide resolved comments' : `Show ${done.length} resolved comment${done.length > 1 ? 's' : ''}`;
            box.querySelector('.cmt-sum').textContent = state.comments.length ? `${open.length} open${done.length ? ` · ${done.length} resolved` : ''}` : '';
            box.querySelector('.cmt-new').hidden = !state.canComment;
        };
        try { [state, people] = await Promise.all([A.comments.list(itemId), A.comments.people()]); draw(); }
        catch (e) { list.innerHTML = `<li class="muted small">${esc(e.userMessage || 'Comments could not be loaded.')}</li>`; return; }
        showRes.addEventListener('click', () => { showResolved = !showResolved; draw(); });

        // ── @mention picker ──
        const ta = box.querySelector('textarea'), pop = box.querySelector('.mention-pop');
        const picked = new Map();   // name → email
        let options = [], active = 0;
        const query = () => { const m = /(^|\s)@([^\s@]{0,30})$/.exec(ta.value.slice(0, ta.selectionStart)); return m ? m[2] : null; };
        const closePop = () => { pop.hidden = true; ta.removeAttribute('aria-activedescendant'); };
        const drawPop = () => {
            const q = query();
            if (q === null) return closePop();
            options = people.filter(p => `${p.name} ${p.email}`.toLowerCase().includes(q.toLowerCase())).slice(0, 6);
            if (!options.length) return closePop();
            active = Math.min(active, options.length - 1);
            pop.innerHTML = options.map((p, k) => `<li role="option" id="mp-${itemId || 'p'}-${k}" aria-selected="${k === active}" data-k="${k}"><strong>${esc(p.name)}</strong>${PMT.cloud ? ` <span class="muted small">${esc(p.email)}</span>` : ''}</li>`).join('');
            pop.hidden = false;
            ta.setAttribute('aria-activedescendant', `mp-${itemId || 'p'}-${active}`);
        };
        const choose = p => {
            const pos = ta.selectionStart, before = ta.value.slice(0, pos).replace(/@([^\s@]{0,30})$/, `@${p.name} `);
            ta.value = before + ta.value.slice(pos);
            ta.setSelectionRange(before.length, before.length);
            picked.set(p.name, p.email);
            closePop();
            ta.focus();
        };
        ta.addEventListener('input', () => { active = 0; drawPop(); });
        ta.addEventListener('keydown', e => {
            if (!pop.hidden) {
                if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % options.length; drawPop(); return; }
                if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + options.length) % options.length; drawPop(); return; }
                if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(options[active]); return; }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(); return; }
            }
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); }
        });
        ta.addEventListener('blur', () => setTimeout(closePop, 150));
        pop.addEventListener('mousedown', e => { const li = e.target.closest('[data-k]'); if (li) { e.preventDefault(); choose(options[Number(li.dataset.k)]); } });

        const send = async () => {
            const text = ta.value.trim();
            if (!text) return;
            // Only names still in the text count as mentions
            const mentions = [...picked.entries()].filter(([name]) => text.includes(`@${name}`)).map(([, email]) => email);
            const btn = box.querySelector('[data-csend]');
            btn.disabled = true;
            try {
                const c = await A.comments.add(itemId, text, mentions);
                state.comments.push(c);
                ta.value = '';
                picked.clear();
                draw();
                if (c.mentions && c.mentions.length) toast(`Comment sent; ${c.mentions.length} ${c.mentions.length > 1 ? 'people were' : 'person was'} notified`, 'good');
                A.comments.counts().then(() => { if (['board', 'work'].includes(A.view)) A.render(); });
            } catch (e) { toast(e.userMessage || 'Could not post the comment.', 'bad'); }
            btn.disabled = false;
            ta.focus();
        };
        box.querySelector('[data-csend]').addEventListener('click', send);

        list.addEventListener('click', async e => {
            const res = e.target.closest('[data-cresolve]');
            if (res) {
                const c = state.comments.find(x => x.id === res.dataset.cresolve);
                try {
                    const r = await A.comments.resolve(c.id, res.dataset.v === 'true');
                    Object.assign(c, { resolved: r.resolved, resolvedBy: r.resolvedBy, resolvedAt: r.resolvedAt });
                    draw();
                    A.comments.counts();
                } catch (err) { toast(err.userMessage || 'Could not update.', 'bad'); }
                return;
            }
            const b = e.target.closest('[data-cdel]');
            if (!b || !confirm('Delete this comment?')) return;
            try {
                await A.comments.remove(b.dataset.cdel);
                state.comments = state.comments.filter(c => c.id !== b.dataset.cdel);
                draw();
                A.comments.counts();
            } catch (err) { toast(err.userMessage || 'Could not delete.', 'bad'); }
        });
    };

    // ─── 🔔 Your unresolved @mentions (server mode) ───
    let lastMine = null;
    function refreshBell() {
        if (!PMT.cloud) return;
        const total = Object.values(A.mentionsMine).reduce((n, v) => n + v, 0);
        let bell = document.getElementById('bellBtn');
        if (!bell) {
            const top = document.querySelector('.topbar .spacer');
            if (!top) return;
            top.insertAdjacentHTML('afterend', `<div class="bell-wrap"><button type="button" class="bell" id="bellBtn" aria-haspopup="true" aria-expanded="false">🔔<span class="bell-n"></span></button><div class="bell-pop" id="bellPop" hidden></div></div>`);
            bell = document.getElementById('bellBtn');
            bell.addEventListener('click', openBell);
            document.addEventListener('click', e => { if (!e.target.closest('.bell-wrap')) closeBell(); });
        }
        bell.querySelector('.bell-n').textContent = total || '';
        bell.classList.toggle('has', total > 0);
        bell.setAttribute('aria-label', total ? `${total} unresolved mention${total > 1 ? 's' : ''}` : 'No unresolved mentions');
        if (lastMine !== null && total > lastMine) toast(`🔔 You were mentioned in a comment (${total} unresolved)`, 'warn');
        lastMine = total;
    }
    const closeBell = () => { const p = document.getElementById('bellPop'); if (p) { p.hidden = true; document.getElementById('bellBtn').setAttribute('aria-expanded', 'false'); } };
    async function openBell() {
        const pop = document.getElementById('bellPop');
        if (!pop.hidden) return closeBell();
        pop.hidden = false;
        document.getElementById('bellBtn').setAttribute('aria-expanded', 'true');
        pop.innerHTML = '<p class="muted small">Loading…</p>';
        const people = await A.comments.people();
        let list = [];
        try { list = (await api('GET', '/comments?mentions=1')).comments; } catch (e) { /* show empty */ }
        pop.innerHTML = `<div class="bell-head"><strong>Mentions</strong><span class="muted small">unresolved</span></div>` + (list.length ? list.map(c => {
            const it = c.itemId && A.item(c.itemId);
            return `<div class="bell-item"><div class="small"><strong>${esc(c.author.name)}</strong> ${it ? `on <span class="key">${A.keyOf(it)}</span> ${esc(it.title)}` : 'in the project discussion'} · <span class="muted">${ago(c.createdAt)}</span></div>
                <div class="bell-text">${richText(c, people)}</div>
                <div class="toolbar"><button class="btn btn-ghost btn-sm" data-bell-open="${c.itemId || ''}">Open</button><button class="btn btn-ghost btn-sm" data-bell-resolve="${c.id}">✓ Resolve</button></div></div>`;
        }).join('') : '<p class="muted small" style="padding: 0.6rem;">No unresolved mentions. 🎉</p>');
    }
    document.addEventListener('click', async e => {
        const o = e.target.closest('[data-bell-open]');
        if (o) { closeBell(); if (o.dataset.bellOpen && A.item(o.dataset.bellOpen)) A.openItem(o.dataset.bellOpen); else location.hash = '#overview'; return; }
        const r = e.target.closest('[data-bell-resolve]');
        if (r) {
            r.disabled = true;
            try { await api('PATCH', `/comments/${r.dataset.bellResolve}`, { resolved: true }); r.closest('.bell-item').remove(); await A.comments.counts(); if (['board', 'work'].includes(A.view)) A.render(); }
            catch (err) { toast(err.userMessage || 'Could not resolve.', 'bad'); r.disabled = false; }
        }
    });
    // Keep the bell fresh while the project is open
    setInterval(() => { if (PMT.cloud && A.P && !document.hidden) A.comments.counts().then(() => { if (['board', 'work'].includes(A.view) && !document.getElementById('itemDialog')?.open) A.render(); }); }, 30000);

    // ─── Files (server only) ───
    const fmtSize = n => n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`;
    const fileUrl = (f, inline) => new URL(`api/projects/${encodeURIComponent(A.P.id)}/files/${encodeURIComponent(f.id)}${inline ? '?inline=1' : ''}`, PMAccount.ROOT).href;
    const fileIcon = t => /^image\//.test(t) ? '🖼' : /pdf/.test(t) ? '📕' : /sheet|excel|csv/.test(t) ? '📊' : /word|document/.test(t) ? '📄' : /zip|compressed/.test(t) ? '🗜' : '📎';
    Object.assign(A, { fmtSize, fileUrl, fileIcon, uploadFile });
    async function uploadFile(it, file) {
        if (file.size > 10 * 1024 * 1024) throw new Error(`"${file.name}" is larger than 10 MB.`);
        const res = await fetch(new URL(`api/projects/${encodeURIComponent(A.P.id)}/files?itemId=${encodeURIComponent(it.id)}&name=${encodeURIComponent(file.name)}`, PMAccount.ROOT), {
            method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-PM-Upload': '1' }, body: file
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || 'Upload failed.');
        return data.file;
    }

    // ─── Editor sections: checklist, links, attachments, comments ───
    A.editorExtras = (it, isSub) => {
        if (!it) return '';
        const cl = it.checklist || [], done = cl.filter(c => c.done).length;
        const links = it.links || [], files = it.files || [];
        return `
        <section class="ed-sec" aria-labelledby="clH">
            <div class="ed-sec-head"><h3 id="clH">☑ Checklist</h3><span class="muted small" id="clCount">${cl.length ? `${done} of ${cl.length}` : ''}</span></div>
            <ul class="ed-check" id="edCheck">${cl.map(c => checkRow(c)).join('')}</ul>
            <input class="input ed-addsub" id="clNew" maxlength="200" placeholder="＋ Add a checklist item and press Enter" aria-label="New checklist item" autocomplete="off">
        </section>
        <section class="ed-sec" aria-labelledby="lnkH">
            <div class="ed-sec-head"><h3 id="lnkH">🔗 Links &amp; resources</h3><span class="muted small">Google Drive, Docs, GitHub, Figma…</span></div>
            <ul class="ed-links" id="edLinks">${links.map(linkRow).join('')}</ul>
            <div class="ed-linkadd"><input class="input" id="lnkUrl" type="url" placeholder="Paste a Google Drive, Docs, or GitHub link" aria-label="Link address"><input class="input" id="lnkTitle" maxlength="120" placeholder="Title (optional)" aria-label="Link title"><button type="button" class="btn btn-ghost btn-sm" id="lnkAdd">Add link</button></div>
        </section>
        <section class="ed-sec" aria-labelledby="fileH">
            <div class="ed-sec-head"><h3 id="fileH">📎 Attachments</h3>${PMT.cloud ? '<span class="muted small">Up to 10 MB each</span>' : ''}</div>
            ${PMT.cloud ? `<ul class="ed-files" id="edFiles">${files.map(fileRow).join('')}</ul>
                <label class="btn btn-ghost btn-sm" for="fileIn">＋ Attach files</label><input type="file" id="fileIn" multiple hidden>
                <span class="muted small" id="fileStatus" aria-live="polite"></span>`
                : '<p class="muted small">Attaching files needs the PM Ready server (accounts). Add links to files in shared drives above instead.</p>'}
        </section>
        ${A.commentsBox(it.id)}`;
    };
    const checkRow = c => `<li><button type="button" class="jt-tick ${c.done ? 'on' : ''}" data-cl="${c.id}" aria-pressed="${!!c.done}" aria-label="${c.done ? 'Mark not done' : 'Mark done'}: ${esc(c.text)}">✓</button><span class="ed-sub-t ${c.done ? 'done' : ''}">${esc(c.text)}</span><button type="button" class="icon-btn" data-cldel="${c.id}" aria-label="Remove ${esc(c.text)}">✕</button></li>`;
    // Recognise where a link points, so Drive, Docs, GitHub… links get the right icon and label
    A.linkKind = url => {
        let u; try { u = new URL(url); } catch (e) { return { icon: '🔗', label: 'Link' }; }
        const h = u.hostname.replace(/^www\./, ''), p = u.pathname;
        if (h === 'docs.google.com') return /^\/spreadsheets/.test(p) ? { icon: '📊', label: 'Google Sheets', type: 'sheet' } : /^\/presentation/.test(p) ? { icon: '📽', label: 'Google Slides', type: 'doc' } : /^\/forms/.test(p) ? { icon: '📝', label: 'Google Forms', type: 'doc' } : { icon: '📄', label: 'Google Docs', type: 'doc' };
        if (h === 'drive.google.com') return { icon: '🟩', label: 'Google Drive' };
        if (h === 'github.com') return { icon: '🐙', label: /\/pull\/\d+/.test(p) ? 'GitHub pull request' : /\/issues\/\d+/.test(p) ? 'GitHub issue' : /\/commit\//.test(p) ? 'GitHub commit' : 'GitHub' };
        if (/(^|\.)figma\.com$/.test(h)) return { icon: '🎨', label: 'Figma' };
        if (/sharepoint\.com$|onedrive\.live\.com$|1drv\.ms$/.test(h)) return { icon: '☁️', label: 'OneDrive / SharePoint' };
        if (/(^|\.)dropbox\.com$/.test(h)) return { icon: '📦', label: 'Dropbox' };
        if (/(^|\.)notion\.(so|site)$/.test(h)) return { icon: '📓', label: 'Notion' };
        if (/teams\.microsoft\.com$/.test(h)) return { icon: '💬', label: 'Microsoft Teams' };
        if (/slack\.com$/.test(h)) return { icon: '💬', label: 'Slack' };
        return { icon: '🔗', label: h };
    };
    const linkRow = l => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${A.linkKind(l.url).icon} ${esc(l.title || l.url)}</a><span class="muted small">${esc(A.linkKind(l.url).label)}</span><button type="button" class="icon-btn" data-lnkdel="${l.id}" aria-label="Remove link ${esc(l.title || l.url)}">✕</button></li>`;
    const fileRow = f => `<li><a href="${fileUrl(f, /^image\/|pdf/.test(f.type))}" target="_blank" rel="noopener">${fileIcon(f.type)} ${esc(f.name)}</a><span class="muted small">${fmtSize(f.size)} · ${esc(f.by || '')}</span><a class="icon-btn" href="${fileUrl(f)}" download aria-label="Download ${esc(f.name)}">⬇</a><button type="button" class="icon-btn" data-fdel="${f.id}" aria-label="Delete ${esc(f.name)}">✕</button></li>`;

    A.wireExtras = it => {
        if (!it) return;
        const body = document.getElementById('dlgBody');
        const save = () => A.commit();
        // Checklist
        const drawChecklist = () => {
            const cl = it.checklist || [];
            document.getElementById('edCheck').innerHTML = cl.map(checkRow).join('');
            document.getElementById('clCount').textContent = cl.length ? `${cl.filter(c => c.done).length} of ${cl.length}` : '';
        };
        const clNew = document.getElementById('clNew');
        clNew.addEventListener('keydown', e => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const t = clNew.value.trim();
            if (!t) return;
            (it.checklist = it.checklist || []).push({ id: PMT.uid('c_'), text: t, done: false });
            clNew.value = '';
            drawChecklist();
            save();
        });
        document.getElementById('edCheck').addEventListener('click', e => {
            const tick = e.target.closest('[data-cl]'), del = e.target.closest('[data-cldel]');
            if (tick) { const c = it.checklist.find(x => x.id === tick.dataset.cl); c.done = !c.done; drawChecklist(); save(); document.querySelector(`[data-cl="${c.id}"]`)?.focus(); }
            if (del) { it.checklist = it.checklist.filter(x => x.id !== del.dataset.cldel); drawChecklist(); save(); }
        });
        // Links
        const drawLinks = () => { document.getElementById('edLinks').innerHTML = (it.links || []).map(linkRow).join(''); };
        const addLink = () => {
            const urlIn = document.getElementById('lnkUrl'), titleIn = document.getElementById('lnkTitle');
            let url = urlIn.value.trim();
            if (!url) return;
            if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
            try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw 0; } catch (e) { toast('That doesn\'t look like a web address.', 'warn'); return; }
            (it.links = it.links || []).push({ id: PMT.uid('l_'), url, title: titleIn.value.trim(), addedAt: new Date().toISOString() });
            urlIn.value = ''; titleIn.value = '';
            drawLinks(); save(); urlIn.focus();
        };
        document.getElementById('lnkAdd').addEventListener('click', addLink);
        ['lnkUrl', 'lnkTitle'].forEach(id => document.getElementById(id).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }));
        document.getElementById('edLinks').addEventListener('click', e => {
            const del = e.target.closest('[data-lnkdel]');
            if (del) { it.links = it.links.filter(x => x.id !== del.dataset.lnkdel); drawLinks(); save(); }
        });
        // Files
        const fileIn = document.getElementById('fileIn');
        if (fileIn) {
            const drawFiles = () => { document.getElementById('edFiles').innerHTML = (it.files || []).map(fileRow).join(''); };
            const status = document.getElementById('fileStatus');
            const handle = async list => {
                if (A.readOnly) { toast('You have view-only access to this project.', 'warn'); return; }
                for (const file of list) {
                    status.textContent = `Uploading ${file.name}…`;
                    try { (it.files = it.files || []).push(await uploadFile(it, file)); drawFiles(); await save(); }
                    catch (e) { toast(e.message, 'bad'); }
                }
                status.textContent = '';
            };
            fileIn.addEventListener('change', () => { handle([...fileIn.files]); fileIn.value = ''; });
            const sec = fileIn.closest('.ed-sec');
            sec.addEventListener('dragover', e => { e.preventDefault(); sec.classList.add('drop'); });
            sec.addEventListener('dragleave', () => sec.classList.remove('drop'));
            sec.addEventListener('drop', e => { e.preventDefault(); sec.classList.remove('drop'); handle([...e.dataTransfer.files]); });
            document.getElementById('edFiles').addEventListener('click', async e => {
                const del = e.target.closest('[data-fdel]');
                if (!del) return;
                const f = it.files.find(x => x.id === del.dataset.fdel);
                if (!confirm(`Delete "${f.name}"?`)) return;
                try { await PMAccount.api('DELETE', `/projects/${encodeURIComponent(A.P.id)}/files/${encodeURIComponent(f.id)}`); }
                catch (err) { if (err.status !== 404) { toast(err.userMessage || 'Could not delete.', 'bad'); return; } }
                it.files = it.files.filter(x => x !== f);
                drawFiles(); save();
            });
        }
        A.wireComments(body);
    };

    // ─── Resources page (tool) ───
    A.register('resources', {
        render() {
            const P = A.P;
            P.resources = P.resources || [];
            const q = (A.state.resQ || '').toLowerCase();
            const hit = s => !q || String(s || '').toLowerCase().includes(q);
            const withRes = A.work().filter(i => (i.links || []).length || (i.files || []).length);
            const rows = withRes.flatMap(i => [
                ...(i.links || []).map(l => ({ kind: 'link', item: i, title: l.title || l.url, url: l.url, at: l.addedAt })),
                ...(i.files || []).map(f => ({ kind: 'file', item: i, title: f.name, file: f, at: f.uploadedAt }))
            ]).filter(r => hit(r.title) || hit(r.item.title) || hit(A.keyOf(r.item)));
            const proj = P.resources.filter(r => hit(r.title) || hit(r.url) || hit(r.note));
            return {
                sub: `${P.resources.length} project resource${P.resources.length === 1 ? '' : 's'} · ${rows.length} link${rows.length === 1 ? '' : 's'} and file${rows.length === 1 ? '' : 's'} on tasks`,
                html: `<div class="qf" style="margin-bottom: 1rem;"><input class="input qf-search" type="search" id="resSearch" placeholder="Search resources" value="${esc(A.state.resQ || '')}" aria-label="Search resources"></div>
                <div class="grid" style="grid-template-columns: minmax(0, 1.4fr) minmax(280px, 1fr); align-items: start;">
                    <div class="card"><h3>📌 Project resources</h3>
                        <p class="muted small" style="margin-bottom: 0.6rem;">Important documents, designs, contracts, drives, and tools for the whole project.</p>
                        ${proj.length ? `<div class="table-wrap"><table class="tbl"><tbody>${proj.map(r => `<tr><td><a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer"><strong>${esc(r.title || r.url)}</strong></a>${r.note ? `<div class="muted small">${esc(r.note)}</div>` : ''}</td><td>${r.category ? `<span class="pill">${esc(r.category)}</span>` : ''}</td><td><button class="icon-btn" data-act="resDel" data-id="${r.id}" aria-label="Remove ${esc(r.title || r.url)}">✕</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">None yet.</p>'}
                        <form class="team-add" data-form="resAdd" style="margin-top: 0.8rem;">
                            <div class="field"><label for="rsUrl">Link</label><input class="input" id="rsUrl" name="url" required placeholder="https://…"></div>
                            <div class="field"><label for="rsTitle">Title</label><input class="input" id="rsTitle" name="title" maxlength="120" placeholder="e.g. Requirements document"></div>
                            <div class="field"><label for="rsCat">Category</label><input class="input" id="rsCat" name="category" maxlength="40" list="resCats" placeholder="e.g. Design"><datalist id="resCats">${['Requirements', 'Design', 'Contract', 'Report', 'Meeting notes', 'Tool'].map(c => `<option value="${c}">`).join('')}</datalist></div>
                            <button class="btn btn-primary" type="submit">Add</button></form>
                    </div>
                    <div class="card"><h3>📎 From tasks</h3>
                        ${rows.length ? `<ul class="res-list">${rows.map(r => `<li>${r.kind === 'link' ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">🔗 ${esc(r.title)}</a>` : PMT.cloud ? `<a href="${fileUrl(r.file, /^image\/|pdf/.test(r.file.type))}" target="_blank" rel="noopener">${fileIcon(r.file.type)} ${esc(r.title)}</a>` : `📎 ${esc(r.title)}`}
                            <button class="linklike small" data-act="openItem" data-id="${r.item.id}"><span class="key">${A.keyOf(r.item)}</span> ${esc(r.item.title)}</button></li>`).join('')}</ul>` : '<p class="muted small">Links and files added to tasks show up here.</p>'}
                    </div></div>`
            };
        },
        mount(root) {
            const s = root.querySelector('#resSearch');
            if (s) s.addEventListener('input', () => { A.state.resQ = s.value; const pos = s.selectionStart; A.render(); const again = document.getElementById('resSearch'); again.focus(); again.setSelectionRange(pos, pos); });
        }
    });
    A.action('resAdd', (form, v) => {
        let url = v.url.trim();
        if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
        try { new URL(url); } catch (e) { toast('That doesn\'t look like a web address.', 'warn'); return; }
        A.P.resources = A.P.resources || [];
        A.P.resources.push({ id: PMT.uid('rs_'), url, title: v.title.trim(), category: v.category.trim(), addedAt: new Date().toISOString() });
        A.commit(`Added resource "${v.title.trim() || url}"`, 'Resource added', 'good');
    });
    A.action('resDel', el => {
        const r = A.P.resources.find(x => x.id === el.dataset.id);
        if (!confirm(`Remove "${r.title || r.url}"?`)) return;
        A.P.resources = A.P.resources.filter(x => x !== r);
        A.commit(`Removed resource "${r.title || r.url}"`);
    });
})();
