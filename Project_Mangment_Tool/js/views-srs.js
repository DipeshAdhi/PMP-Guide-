/* ===================================================================
   Pre-planning: Software Requirements Specification (SRS)
   Follows the IEEE 830 outline:
     1 Introduction · 2 General description · 3 Specific requirements
   plus Part B, the project requirements the standard keeps outside the SRS:
     cost · delivery schedule · reporting · organisation · development method ·
     quality assurance · verification & validation · acceptance
   It generates the SRS document (Word / print-to-PDF) and turns
   requirements into work items and delivery dates into milestones.
   Everything is stored in P.srs.
   =================================================================== */
(function () {
    const A = PMT.app;
    const { esc, toast } = PMT.ui;
    const D = PMT.dates;

    const NFR_CATS = ['Performance', 'Security', 'Usability', 'Reliability', 'Availability', 'Maintainability', 'Portability', 'Compliance', 'Other'];
    const COST_CATS = ['Labour', 'Hardware', 'Software & licences', 'Services', 'Training', 'Other'];
    const VV_METHODS = ['Test', 'Demonstration', 'Inspection', 'Analysis'];
    const PRIOS = [['must', 'Must'], ['should', 'Should'], ['could', 'Could']];
    const PRIO_TO_TASK = { must: 'high', should: 'medium', could: 'low' };
    const CURRENCIES = ['USD', 'EUR', 'GBP', 'NPR', 'INR', 'AUD', 'CAD'];

    // ─── Data ───
    A.srs = () => {
        const P = A.P;
        if (!P.srs) P.srs = {};
        const s = P.srs;
        s.version = s.version || '1.0';
        s.intro = Object.assign({ purpose: '', scope: '', definitions: '', references: '', overview: '' }, s.intro);
        s.general = Object.assign({ perspective: '', functions: '', users: '', constraints: '', assumptions: '' }, s.general);
        s.interfaces = Object.assign({ user: '', hardware: '', software: '', communications: '' }, s.interfaces);
        s.fr = s.fr || [];
        s.nfr = s.nfr || [];
        s.project = Object.assign({ currency: 'USD', contingency: 10, costs: [], schedule: [], org: [], qa: '', vv: [], acceptance: '', acceptanceCriteria: '' }, s.project);
        s.project.reporting = Object.assign({ frequency: 'Weekly', format: 'Status report', audience: '', notes: '' }, s.project.reporting);
        return s;
    };
    const nextCode = (list, prefix) => `${prefix}-${Math.max(0, ...list.map(r => Number(String(r.code).split('-')[1]) || 0)) + 1}`;
    const reqById = id => { const s = A.srs(); return s.fr.find(r => r.id === id) || s.nfr.find(r => r.id === id); };
    const money = (n, cur) => { try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n || 0); } catch (e) { return `${cur} ${Math.round(n || 0)}`; } };
    const costTotals = s => { const sub = s.project.costs.reduce((n, c) => n + (Number(c.amount) || 0), 0); const cont = sub * (Number(s.project.contingency) || 0) / 100; return { sub, cont, total: sub + cont }; };
    const editable = () => !A.readOnly;

    // How complete each part is (shown in the side menu)
    function completeness(s) {
        const filled = o => Object.values(o).filter(v => String(v || '').trim()).length;
        return {
            intro: [filled(s.intro), 5], general: [filled(s.general), 5],
            fr: [s.fr.length ? 1 : 0, 1], nfr: [s.nfr.length ? 1 : 0, 1], interfaces: [filled(s.interfaces), 4],
            cost: [s.project.costs.length ? 1 : 0, 1], schedule: [s.project.schedule.length ? 1 : 0, 1],
            reporting: [s.project.reporting.audience || s.project.reporting.notes ? 1 : 0, 1], org: [s.project.org.length ? 1 : 0, 1],
            qa: [s.project.qa.trim() ? 1 : 0, 1], vv: [s.project.vv.length ? 1 : 0, 1], acceptance: [s.project.acceptance.trim() ? 1 : 0, 1]
        };
    }

    // ─── Small UI builders ───
    const ta = (path, label, hint, rows = 3) => {
        const v = path.split('.').reduce((o, k) => o[k], A.srs());
        const id = `srs-${path.replace(/\./g, '-')}`;
        return `<div class="field"><label for="${id}">${label}</label>${hint ? `<span class="hint" style="margin-top: -0.15rem;">${hint}</span>` : ''}
            <textarea class="textarea srs-ta" id="${id}" rows="${rows}" data-change="srsText" data-path="${path}" ${editable() ? '' : 'readonly'}>${esc(v)}</textarea></div>`;
    };
    const linkCell = r => {
        const it = r.itemId && A.item(r.itemId);
        if (it) return `<button class="linklike small" data-act="openItem" data-id="${it.id}"><span class="key">${A.keyOf(it)}</span></button> <span class="pill ${it.status}">${PMT.ui.STATUS[it.status]}</span>`;
        return editable() ? `<button class="btn btn-ghost btn-sm" data-act="srsMakeTask" data-id="${r.id}">＋ Task</button>` : '<span class="muted small">—</span>';
    };
    const sel = (opts, value, attrs) => `<select class="select" ${attrs} ${editable() ? '' : 'disabled'}>${opts.map(o => { const [k, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(k)}" ${String(value) === String(k) ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select>`;
    const inp = (value, attrs, extra = '') => `<input class="input" value="${esc(value ?? '')}" ${attrs} ${extra} ${editable() ? '' : 'readonly'}>`;

    function reqCard(r, kind) {
        const f = (field, label, rows = 2, ph = '') => `<div class="field"><label>${label}</label><textarea class="textarea" rows="${rows}" placeholder="${ph}" data-change="srsReq" data-kind="${kind}" data-id="${r.id}" data-f="${field}" ${editable() ? '' : 'readonly'}>${esc(r[field] || '')}</textarea></div>`;
        return `<details class="req-card" ${r._open ? 'open' : ''}>
            <summary><span class="req-code">${esc(r.code)}</span><span class="req-title">${esc(r.title || 'Untitled requirement')}</span>
                ${kind === 'nfr' ? `<span class="pill">${esc(r.category)}</span>` : ''}<span class="pill prio-${r.priority}">${(PRIOS.find(p => p[0] === r.priority) || PRIOS[1])[1]}</span>
                <span class="req-link">${linkCell(r)}</span></summary>
            <div class="req-body">
                <div class="row">
                    <div class="field" style="flex: 2;"><label>Title</label>${inp(r.title, `data-change="srsReq" data-kind="${kind}" data-id="${r.id}" data-f="title"`, 'maxlength="140"')}</div>
                    ${kind === 'nfr' ? `<div class="field"><label>Category</label>${sel(NFR_CATS, r.category, `data-change="srsReq" data-kind="nfr" data-id="${r.id}" data-f="category"`)}</div>` : ''}
                    <div class="field"><label>Priority</label>${sel(PRIOS, r.priority, `data-change="srsReq" data-kind="${kind}" data-id="${r.id}" data-f="priority"`)}</div>
                    <div class="field"><label>Source</label>${inp(r.source, `data-change="srsReq" data-kind="${kind}" data-id="${r.id}" data-f="source"`, 'maxlength="80" placeholder="Who asked for it"')}</div>
                </div>
                ${f('description', kind === 'fr' ? 'What the system shall do' : 'Requirement', 2, kind === 'fr' ? 'The system shall…' : 'The system shall respond within…')}
                ${kind === 'fr' ? `<div class="grid grid-3">${f('inputs', 'Inputs', 2)}${f('processing', 'Processing', 2)}${f('outputs', 'Outputs', 2)}</div>`
                    : f('measure', 'How it is measured (fit criterion)', 2, 'e.g. 95% of searches return in under 2 seconds with 500 users')}
                ${f('acceptance', 'Acceptance criteria (one per line)', 3, 'Given… when… then…')}
                ${editable() ? `<div class="toolbar"><button class="btn btn-ghost btn-sm" data-act="srsDelReq" data-kind="${kind}" data-id="${r.id}">Delete ${esc(r.code)}</button></div>` : ''}
            </div></details>`;
    }

    // Organisation chart from "reports to" links
    function orgChart(org) {
        if (!org.length) return '<p class="muted small">Add roles below to draw the project hierarchy.</p>';
        const ids = new Set(org.map(o => o.id));
        const kids = id => org.filter(o => (o.reportsTo && ids.has(o.reportsTo) ? o.reportsTo : null) === id);
        const node = o => {
            const m = A.member(o.memberId);
            const ch = kids(o.id);
            return `<li><div class="org-node"><strong>${esc(o.role || 'Role')}</strong><span>${m ? `${PMT.ui.avatar(m, 20)} ${esc(m.name)}` : `<span class="muted">${esc(o.person || 'Not assigned')}</span>`}</span></div>${ch.length ? `<ul>${ch.map(node).join('')}</ul>` : ''}</li>`;
        };
        return `<div class="org-wrap"><ul class="org">${kids(null).map(node).join('')}</ul></div>`;
    }

    // ─── The page ───
    A.register('srs', {
        render() {
            const P = A.P, s = A.srs(), pj = s.project;
            const comp = completeness(s);
            const pct = Math.round(Object.values(comp).reduce((n, [a, b]) => n + a / b, 0) / Object.keys(comp).length * 100);
            const t = costTotals(s);
            const linked = [...s.fr, ...s.nfr].filter(r => r.itemId && A.item(r.itemId)).length;
            const nav = [['intro', '1 Introduction'], ['general', '2 General description'], ['fr', '3.1 Functional'], ['nfr', '3.2 Non-functional'], ['interfaces', '3.3 Interfaces'],
                ['cost', 'B1 Cost'], ['schedule', 'B2 Delivery schedule'], ['reporting', 'B3 Reporting'], ['org', 'B4 Organisation'], ['method', 'B5 Development method'], ['qa', 'B6 Quality assurance'], ['vv', 'B7 Verification & validation'], ['acceptance', 'B8 Acceptance']];
            const members = [['', 'No one']].concat(P.members.map(m => [m.id, m.name]));
            const reqOptions = [['', 'Whole product']].concat([...s.fr, ...s.nfr].map(r => [r.id, `${r.code} ${r.title || ''}`]));

            return {
                sub: `Software requirements specification v${esc(s.version)} · ${s.fr.length} functional, ${s.nfr.length} non-functional · ${linked} linked to work`,
                html: `<div class="srs-head card">
                    <div><div class="srs-pct"><div class="bar"><div style="width:${pct}%"></div></div><span>${pct}% filled in</span></div>
                        <p class="muted small">Plan before you build: capture what the product must do and how well, then the project terms (cost, schedule, reporting, organisation, quality, acceptance). Generate the document to share, and turn requirements into work.</p></div>
                    <div class="toolbar srs-actions">
                        <label class="small">Version ${inp(s.version, 'data-change="srsVersion" aria-label="Document version" style="width: 4.5rem; display: inline-block;"')}</label>
                        <details class="dl-menu"><summary class="btn btn-primary btn-sm">📄 SRS document</summary><div class="dl-pop" role="menu">
                            <button role="menuitem" data-act="srsPrint">🖨 Print / Save as PDF</button>
                            <button role="menuitem" data-act="srsWord">📝 Word (.doc)</button>
                            <button role="menuitem" data-act="srsHtml">🌐 Web page (.html)</button></div></details>
                        ${editable() ? `<button class="btn btn-ghost btn-sm" data-act="srsMakeAll">⚙️ Create work from requirements</button>` : ''}
                    </div></div>
                <div class="srs-layout">
                    <nav class="srs-nav" aria-label="SRS sections">${nav.map(([k, l]) => { const c = comp[k]; return `<a href="#srs/${k}" data-act="srsGo" data-k="${k}">${c ? `<span class="srs-dot ${c[0] >= c[1] ? 'on' : c[0] ? 'half' : ''}" aria-hidden="true"></span>` : '<span class="srs-dot auto" aria-hidden="true"></span>'}${l}</a>`; }).join('')}</nav>
                    <div class="srs-main">
                        <section class="card srs-sec" id="srs-intro"><h3>1 · Introduction</h3>
                            ${ta('intro.purpose', '1.1 Purpose', 'Why this SRS exists and who reads it.')}
                            ${ta('intro.scope', '1.2 Scope', 'The product: its name, what it will and won\'t do, its benefits and goals.')}
                            ${ta('intro.definitions', '1.3 Definitions, acronyms and abbreviations', 'One per line, e.g. "LMS: learning management system".')}
                            ${ta('intro.references', '1.4 References', 'Documents this SRS relies on.')}
                            ${ta('intro.overview', '1.5 Overview', 'How the rest of the document is organised.', 2)}</section>

                        <section class="card srs-sec" id="srs-general"><h3>2 · General description</h3>
                            ${ta('general.perspective', '2.1 Product perspective', 'Is it standalone or part of a bigger system? What does it connect to?')}
                            ${ta('general.functions', '2.2 Product functions', 'A short summary of the main functions (details go in section 3).')}
                            ${ta('general.users', '2.3 User characteristics', 'Who uses it: experience, technical skill, how often.')}
                            ${ta('general.constraints', '2.4 General constraints', 'Regulations, hardware limits, interfaces, safety, security, deadlines that limit design choices.')}
                            ${ta('general.assumptions', '2.5 Assumptions and dependencies', 'What you assume is true; if it changes, requirements may change.')}</section>

                        <section class="card srs-sec" id="srs-fr"><div class="ed-sec-head"><h3>3.1 · Functional requirements</h3><span class="muted small">What the system shall do</span></div>
                            ${s.fr.map(r => reqCard(r, 'fr')).join('') || '<p class="muted small">No functional requirements yet.</p>'}
                            ${editable() ? `<form class="inline-form srs-add" data-form="srsAddReq" data-kind="fr"><div class="field"><label for="frNew">New functional requirement</label><input class="input" id="frNew" name="title" required maxlength="140" placeholder="e.g. Teachers can mark attendance for a class"></div>
                                <div class="field" style="flex: 0 0 120px;"><label for="frPrio">Priority</label>${sel(PRIOS, 'must', 'id="frPrio" name="priority"')}</div><button class="btn btn-primary" type="submit">＋ Add FR</button></form>` : ''}</section>

                        <section class="card srs-sec" id="srs-nfr"><div class="ed-sec-head"><h3>3.2 · Non-functional requirements</h3><span class="muted small">How well: performance, security, usability…</span></div>
                            ${s.nfr.map(r => reqCard(r, 'nfr')).join('') || '<p class="muted small">No non-functional requirements yet.</p>'}
                            ${editable() ? `<form class="inline-form srs-add" data-form="srsAddReq" data-kind="nfr"><div class="field"><label for="nfrNew">New non-functional requirement</label><input class="input" id="nfrNew" name="title" required maxlength="140" placeholder="e.g. Pages load in under 2 seconds"></div>
                                <div class="field" style="flex: 0 0 150px;"><label for="nfrCat">Category</label>${sel(NFR_CATS, 'Performance', 'id="nfrCat" name="category"')}</div>
                                <div class="field" style="flex: 0 0 120px;"><label for="nfrPrio">Priority</label>${sel(PRIOS, 'should', 'id="nfrPrio" name="priority"')}</div><button class="btn btn-primary" type="submit">＋ Add NFR</button></form>` : ''}</section>

                        <section class="card srs-sec" id="srs-interfaces"><h3>3.3 · External interface requirements</h3>
                            <div class="grid grid-2">${ta('interfaces.user', 'User interfaces', 'Screens, accessibility, devices.', 2)}${ta('interfaces.hardware', 'Hardware interfaces', '', 2)}${ta('interfaces.software', 'Software interfaces', 'Other systems, databases, APIs.', 2)}${ta('interfaces.communications', 'Communications interfaces', 'Networks, protocols, email.', 2)}</div></section>

                        <h2 class="srs-part">Part B · Project requirements</h2>
                        <p class="muted small" style="margin: -0.4rem 0 0.8rem;">The agreement between customer and supplier about producing the product. Included as a separate part of the document.</p>

                        <section class="card srs-sec" id="srs-cost"><div class="ed-sec-head"><h3>B1 · Cost</h3><span class="small">Currency ${sel(CURRENCIES, pj.currency, 'data-change="srsProj" data-f="currency" aria-label="Currency"')}</span></div>
                            ${pj.costs.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Item</th><th>Category</th><th style="text-align: right;">Amount</th><th>Notes</th><th></th></tr></thead><tbody>
                                ${pj.costs.map(c => `<tr><td>${inp(c.item, `data-change="srsRow" data-list="costs" data-id="${c.id}" data-f="item"`)}</td><td>${sel(COST_CATS, c.category, `data-change="srsRow" data-list="costs" data-id="${c.id}" data-f="category"`)}</td>
                                    <td>${inp(c.amount, `type="number" min="0" step="any" style="text-align: right;" data-change="srsRow" data-list="costs" data-id="${c.id}" data-f="amount"`)}</td><td>${inp(c.notes, `data-change="srsRow" data-list="costs" data-id="${c.id}" data-f="notes"`)}</td>
                                    <td>${editable() ? `<button class="icon-btn" data-act="srsDelRow" data-list="costs" data-id="${c.id}" aria-label="Remove cost line">✕</button>` : ''}</td></tr>`).join('')}
                                <tr class="group-row"><td colspan="2">Subtotal</td><td style="text-align: right;">${money(t.sub, pj.currency)}</td><td colspan="2"></td></tr>
                                <tr><td colspan="2">Contingency ${inp(pj.contingency, 'type="number" min="0" max="100" style="width: 4.5rem; display: inline-block;" data-change="srsProj" data-f="contingency" aria-label="Contingency percent"')} %</td><td style="text-align: right;">${money(t.cont, pj.currency)}</td><td colspan="2"></td></tr>
                                <tr class="group-row"><td colspan="2"><strong>Total budget</strong></td><td style="text-align: right;"><strong>${money(t.total, pj.currency)}</strong></td><td colspan="2"></td></tr></tbody></table></div>` : '<p class="muted small">No cost lines yet.</p>'}
                            ${editable() ? `<form class="inline-form srs-add" data-form="srsAddRow" data-list="costs"><div class="field"><label for="cItem">Cost item</label><input class="input" id="cItem" name="item" required maxlength="100" placeholder="e.g. Developer time (3 people × 4 months)"></div>
                                <div class="field" style="flex: 0 0 170px;"><label for="cCat">Category</label>${sel(COST_CATS, 'Labour', 'id="cCat" name="category"')}</div><div class="field" style="flex: 0 0 130px;"><label for="cAmt">Amount</label><input class="input" id="cAmt" name="amount" type="number" min="0" step="any" required></div><button class="btn btn-ghost" type="submit">＋ Add</button></form>` : ''}</section>

                        <section class="card srs-sec" id="srs-schedule"><div class="ed-sec-head"><h3>B2 · Delivery schedule</h3>${editable() && pj.schedule.some(d => !d.milestoneId && d.date) ? '<button class="btn btn-ghost btn-sm" data-act="srsMakeMilestones">🏁 Create milestones</button>' : ''}</div>
                            ${pj.schedule.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Deliverable</th><th>Date</th><th>Milestone</th><th></th></tr></thead><tbody>
                                ${pj.schedule.slice().sort((a, b) => (a.date || '').localeCompare(b.date || '')).map(d => { const ms = d.milestoneId && P.milestones.find(m => m.id === d.milestoneId); return `<tr><td>${inp(d.deliverable, `data-change="srsRow" data-list="schedule" data-id="${d.id}" data-f="deliverable"`)}</td><td>${inp(d.date, `type="date" data-change="srsRow" data-list="schedule" data-id="${d.id}" data-f="date"`)}</td>
                                    <td>${ms ? `<span class="pill">◆ ${esc(ms.name)}</span>` : '<span class="muted small">—</span>'}</td><td>${editable() ? `<button class="icon-btn" data-act="srsDelRow" data-list="schedule" data-id="${d.id}" aria-label="Remove">✕</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="muted small">No delivery dates yet.</p>'}
                            ${editable() ? `<form class="inline-form srs-add" data-form="srsAddRow" data-list="schedule"><div class="field"><label for="dDel">Deliverable</label><input class="input" id="dDel" name="deliverable" required maxlength="100" placeholder="e.g. Beta release to pilot school"></div><div class="field" style="flex: 0 0 170px;"><label for="dDate">Date</label><input class="input" id="dDate" name="date" type="date" required></div><button class="btn btn-ghost" type="submit">＋ Add</button></form>` : ''}</section>

                        <section class="card srs-sec" id="srs-reporting"><h3>B3 · Reporting procedures</h3>
                            <div class="row"><div class="field"><label>How often</label>${sel(['Daily', 'Weekly', 'Every 2 weeks', 'Monthly', 'Per milestone', 'Per sprint'], pj.reporting.frequency, 'data-change="srsRep" data-f="frequency"')}</div>
                                <div class="field"><label>Format</label>${sel(['Status report', 'Dashboard', 'Meeting', 'Email update', 'Sprint review'], pj.reporting.format, 'data-change="srsRep" data-f="format"')}</div>
                                <div class="field" style="flex: 2;"><label>Who receives it</label>${inp(pj.reporting.audience, 'data-change="srsRep" data-f="audience" placeholder="e.g. Sponsor, steering committee"')}</div></div>
                            <div class="field"><label for="repNotes">What is reported and escalation path</label><textarea class="textarea" id="repNotes" rows="2" data-change="srsRep" data-f="notes" ${editable() ? '' : 'readonly'}>${esc(pj.reporting.notes)}</textarea></div></section>

                        <section class="card srs-sec" id="srs-org"><div class="ed-sec-head"><h3>B4 · Organisation &amp; project hierarchy</h3>${editable() && !pj.org.length && P.members.length ? '<button class="btn btn-ghost btn-sm" data-act="srsOrgFromTeam">Start from the team</button>' : ''}</div>
                            ${orgChart(pj.org)}
                            ${pj.org.length ? `<div class="table-wrap" style="margin-top: 0.8rem;"><table class="tbl"><thead><tr><th>Role</th><th>Person</th><th>Reports to</th><th></th></tr></thead><tbody>
                                ${pj.org.map(o => `<tr><td>${inp(o.role, `data-change="srsRow" data-list="org" data-id="${o.id}" data-f="role"`)}</td><td>${sel(members, o.memberId || '', `data-change="srsRow" data-list="org" data-id="${o.id}" data-f="memberId"`)}</td>
                                    <td>${sel([['', '— Top of the hierarchy']].concat(pj.org.filter(x => x.id !== o.id).map(x => [x.id, x.role || 'Role'])), o.reportsTo || '', `data-change="srsRow" data-list="org" data-id="${o.id}" data-f="reportsTo"`)}</td>
                                    <td>${editable() ? `<button class="icon-btn" data-act="srsDelRow" data-list="org" data-id="${o.id}" aria-label="Remove">✕</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
                            ${editable() ? `<form class="inline-form srs-add" data-form="srsAddRow" data-list="org"><div class="field"><label for="oRole">Role</label><input class="input" id="oRole" name="role" required maxlength="60" placeholder="e.g. Project sponsor"></div>
                                <div class="field" style="flex: 0 0 170px;"><label for="oWho">Person</label>${sel(members, '', 'id="oWho" name="memberId"')}</div>
                                <div class="field" style="flex: 0 0 190px;"><label for="oTo">Reports to</label>${sel([['', '— Top']].concat(pj.org.map(x => [x.id, x.role])), '', 'id="oTo" name="reportsTo"')}</div><button class="btn btn-ghost" type="submit">＋ Add</button></form>` : ''}</section>

                        <section class="card srs-sec" id="srs-method"><h3>B5 · Software development method</h3>
                            <p class="small">${PMT.methodIcon(P.method)} <strong>${esc(PMT.methodName(P.method))}</strong>, taken from the project's methodology (change it in <a href="#settings">Settings</a>).</p>
                            <table class="tbl"><tbody>${PMT.describeMethod(P.method).map(d => `<tr><td><strong>${d.area}</strong></td><td>${d.choice}</td></tr>`).join('')}</tbody></table></section>

                        <section class="card srs-sec" id="srs-qa"><h3>B6 · Quality assurance</h3>
                            ${ta('project.qa', 'How quality is assured', 'Standards followed, reviews (code, design), testing levels, tools, who signs off quality.', 4)}</section>

                        <section class="card srs-sec" id="srs-vv"><h3>B7 · Verification &amp; validation criteria</h3>
                            <p class="muted small" style="margin-bottom: 0.5rem;">How each requirement will be proven: tested, demonstrated, inspected or analysed. These become checklist items on the requirement's task.</p>
                            ${pj.vv.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Requirement</th><th>Criterion</th><th>Method</th><th></th></tr></thead><tbody>
                                ${pj.vv.map(v => `<tr><td>${sel(reqOptions, v.reqId || '', `data-change="srsRow" data-list="vv" data-id="${v.id}" data-f="reqId"`)}</td><td>${inp(v.criterion, `data-change="srsRow" data-list="vv" data-id="${v.id}" data-f="criterion"`)}</td>
                                    <td>${sel(VV_METHODS, v.method, `data-change="srsRow" data-list="vv" data-id="${v.id}" data-f="method"`)}</td><td>${editable() ? `<button class="icon-btn" data-act="srsDelRow" data-list="vv" data-id="${v.id}" aria-label="Remove">✕</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">No criteria yet.</p>'}
                            ${editable() ? `<form class="inline-form srs-add" data-form="srsAddRow" data-list="vv"><div class="field" style="flex: 0 0 210px;"><label for="vReq">Requirement</label>${sel(reqOptions, '', 'id="vReq" name="reqId"')}</div>
                                <div class="field"><label for="vCrit">Criterion</label><input class="input" id="vCrit" name="criterion" required maxlength="200" placeholder="e.g. Attendance saved for 40 students in under 3 s"></div>
                                <div class="field" style="flex: 0 0 150px;"><label for="vMeth">Method</label>${sel(VV_METHODS, 'Test', 'id="vMeth" name="method"')}</div><button class="btn btn-ghost" type="submit">＋ Add</button></form>` : ''}</section>

                        <section class="card srs-sec" id="srs-acceptance"><h3>B8 · Acceptance procedures</h3>
                            ${ta('project.acceptance', 'How the customer accepts the product', 'Who tests, in which environment, how long, who signs, what happens with defects.', 3)}
                            ${ta('project.acceptanceCriteria', 'Acceptance criteria for the whole product (one per line)', '', 3)}</section>

                        ${[...s.fr, ...s.nfr].length ? `<section class="card srs-sec" id="srs-trace"><h3>Traceability: requirements → work</h3>
                            <div class="table-wrap"><table class="tbl"><thead><tr><th>Requirement</th><th>Priority</th><th>Work item</th><th>V&amp;V</th></tr></thead><tbody>
                            ${[...s.fr, ...s.nfr].map(r => `<tr><td><span class="req-code">${esc(r.code)}</span> ${esc(r.title)}</td><td>${(PRIOS.find(p => p[0] === r.priority) || PRIOS[1])[1]}</td><td>${linkCell(r)}</td><td class="small">${pj.vv.filter(v => v.reqId === r.id).map(v => esc(v.method)).join(', ') || '<span class="muted">—</span>'}</td></tr>`).join('')}
                            </tbody></table></div></section>` : ''}
                    </div></div>`
            };
        }
    });

    // ─── Editing ───
    const setPath = (obj, path, value) => { const ks = path.split('.'); const last = ks.pop(); ks.reduce((o, k) => o[k], obj)[last] = value; };
    A.action('srsText', el => { setPath(A.srs(), el.dataset.path, el.value); A.commit(); });
    A.action('srsVersion', el => { A.srs().version = el.value.trim() || '1.0'; A.commit(); });
    A.action('srsProj', el => { A.srs().project[el.dataset.f] = el.type === 'number' ? Number(el.value) : el.value; A.commit(); });
    A.action('srsRep', el => { A.srs().project.reporting[el.dataset.f] = el.value; A.commit(); });
    A.action('srsGo', el => { document.getElementById(`srs-${el.dataset.k}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    A.action('srsAddReq', (form, v) => {
        const s = A.srs(), kind = form.dataset.kind, list = s[kind];
        const r = { id: PMT.uid('rq_'), code: nextCode(list, kind === 'fr' ? 'FR' : 'NFR'), title: v.title.trim(), priority: v.priority, description: '', acceptance: '', source: '', createdAt: new Date().toISOString(), _open: true };
        if (kind === 'nfr') { r.category = v.category; r.measure = ''; } else { r.inputs = ''; r.processing = ''; r.outputs = ''; }
        list.push(r);
        A.commit(`Added requirement ${r.code}`);
        delete r._open;
        document.getElementById(kind === 'fr' ? 'frNew' : 'nfrNew')?.focus();
    });
    A.action('srsReq', el => {
        const r = A.srs()[el.dataset.kind].find(x => x.id === el.dataset.id);
        r[el.dataset.f] = el.value;
        // Keep the linked task's priority in step with the requirement
        if (el.dataset.f === 'priority' && r.itemId && A.item(r.itemId)) A.item(r.itemId).priority = PRIO_TO_TASK[r.priority];
        r._open = true;
        A.commit();
        delete r._open;
    });
    A.action('srsDelReq', el => {
        const s = A.srs(), r = s[el.dataset.kind].find(x => x.id === el.dataset.id);
        if (!confirm(`Delete ${r.code} "${r.title}"? Its task (if any) is kept.`)) return;
        s[el.dataset.kind] = s[el.dataset.kind].filter(x => x !== r);
        s.project.vv = s.project.vv.filter(v => v.reqId !== r.id);
        A.commit(`Deleted requirement ${r.code}`);
    });
    A.action('srsAddRow', (form, v) => {
        const pj = A.srs().project, list = form.dataset.list;
        const row = { id: PMT.uid('sr_'), ...v };
        if (list === 'costs') row.amount = Number(v.amount) || 0;
        pj[list].push(row);
        A.commit(null, 'Added', 'good');
        form.querySelector('input')?.focus();
    });
    A.action('srsRow', el => {
        const row = A.srs().project[el.dataset.list].find(x => x.id === el.dataset.id);
        row[el.dataset.f] = el.type === 'number' ? Number(el.value) : el.value;
        // A changed delivery date moves its milestone too
        if (el.dataset.list === 'schedule' && row.milestoneId) {
            const m = A.P.milestones.find(x => x.id === row.milestoneId);
            if (m) { if (el.dataset.f === 'date') m.targetDate = el.value; if (el.dataset.f === 'deliverable') m.name = el.value; }
        }
        A.commit();
    });
    A.action('srsDelRow', el => {
        const pj = A.srs().project, list = el.dataset.list;
        pj[list] = pj[list].filter(x => x.id !== el.dataset.id);
        if (list === 'org') pj.org.forEach(o => { if (o.reportsTo === el.dataset.id) o.reportsTo = ''; });
        A.commit();
    });
    A.action('srsOrgFromTeam', () => {
        const pj = A.srs().project;
        const lead = A.P.members.find(m => /manager|lead|scrum master/i.test(m.role)) || A.P.members[0];
        const top = { id: PMT.uid('sr_'), role: 'Project sponsor', memberId: (A.P.members.find(m => /sponsor/i.test(m.role)) || {}).id || '', reportsTo: '' };
        const pm = { id: PMT.uid('sr_'), role: lead.role || 'Project manager', memberId: lead.id, reportsTo: top.id };
        pj.org.push(top, pm, ...A.P.members.filter(m => m !== lead && m.id !== top.memberId).map(m => ({ id: PMT.uid('sr_'), role: m.role || 'Team member', memberId: m.id, reportsTo: pm.id })));
        A.commit('Organisation drafted from the team', 'Drafted from the team: adjust roles and reporting lines', 'good');
    });

    // ─── Turn requirements into work ───
    function groupForRequirements() {
        let g = A.groups().find(x => x.srs);
        if (!g) {
            g = { id: PMT.uid('g_'), kind: 'group', title: 'Requirements (SRS)', order: A.groups().length, raci: {}, srs: true };
            A.P.items.push(g);
        }
        return g;
    }
    function makeTask(r) {
        if (r.itemId && A.item(r.itemId)) return null;
        const s = A.srs(), isFr = s.fr.includes(r);
        const g = groupForRequirements();
        const lines = t => String(t || '').split('\n').map(x => x.trim()).filter(Boolean);
        const checklist = [...lines(r.acceptance), ...s.project.vv.filter(v => v.reqId === r.id).map(v => `${v.method}: ${v.criterion}`)]
            .map(text => ({ id: PMT.uid('c_'), text: text.slice(0, 200), done: false }));
        const desc = [r.description, isFr && r.inputs ? `Inputs: ${r.inputs}` : '', isFr && r.processing ? `Processing: ${r.processing}` : '', isFr && r.outputs ? `Outputs: ${r.outputs}` : '', !isFr && r.measure ? `Measured by: ${r.measure}` : '', `From ${r.code} in the SRS.`].filter(Boolean).join('\n');
        const it = A.newItem({
            title: `${r.code} ${r.title}`.slice(0, 140), description: desc.slice(0, 2000), type: isFr ? 'story' : 'task',
            parentId: g.id, order: A.childrenOf(g.id).length, priority: PRIO_TO_TASK[r.priority] || 'medium', checklist, reqId: r.id,
            moscow: A.F.moscow ? { must: 'M', should: 'S', could: 'C' }[r.priority] : null,
            duration: A.F.schedule ? 1 : null, status: 'backlog'
        });
        A.P.items.push(it);
        r.itemId = it.id;
        return it;
    }
    A.action('srsMakeTask', el => {
        const r = reqById(el.dataset.id);
        const it = makeTask(r);
        if (it) { if (A.F.schedule) PMT.schedule.fillDates(A.P); A.commit(`Created ${A.keyOf(it)} from ${r.code}`, `Created ${A.keyOf(it)}`, 'good'); }
    });
    A.action('srsMakeAll', () => {
        const s = A.srs();
        const todo = [...s.fr, ...s.nfr].filter(r => !(r.itemId && A.item(r.itemId)));
        if (!todo.length) { toast('Every requirement already has a work item.', 'warn'); return; }
        if (!confirm(`Create ${todo.length} work item${todo.length > 1 ? 's' : ''} under "Requirements (SRS)"? Acceptance and V&V criteria become checklists.`)) return;
        todo.forEach(makeTask);
        if (A.F.schedule) PMT.schedule.fillDates(A.P);
        A.commit(`Created ${todo.length} work items from the SRS`, `Created ${todo.length} work item${todo.length > 1 ? 's' : ''}`, 'good');
    });
    A.action('srsMakeMilestones', () => {
        const P = A.P, pj = A.srs().project;
        // Milestones need the Milestones tool
        if (!A.F.milestones) { P.settings.tools.milestones = true; A.refreshFeatures(); }
        let n = 0;
        pj.schedule.filter(d => !d.milestoneId && d.date).forEach(d => {
            const m = { id: PMT.uid('ms_'), name: d.deliverable, targetDate: d.date, itemIds: [] };
            P.milestones.push(m);
            d.milestoneId = m.id;
            n++;
        });
        A.commit(`Created ${n} milestone${n > 1 ? 's' : ''} from the delivery schedule`, `Created ${n} milestone${n > 1 ? 's' : ''}`, 'good');
    });

    // ─── The SRS document ───
    function srsDocument() {
        const P = A.P, s = A.srs(), pj = s.project, t = costTotals(s);
        const para = v => String(v || '').trim() ? String(v).trim().split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('') : '<p class="tbd">To be defined.</p>';
        const list = v => { const ls = String(v || '').split('\n').map(x => x.trim()).filter(Boolean); return ls.length ? `<ul>${ls.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : '<p class="tbd">To be defined.</p>'; };
        const pr = r => (PRIOS.find(p => p[0] === r.priority) || PRIOS[1])[1];
        const work = r => { const it = r.itemId && A.item(r.itemId); return it ? `${A.keyOf(it)} (${PMT.ui.STATUS[it.status]})` : '—'; };
        const today = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
        const orgList = (() => {
            const ids = new Set(pj.org.map(o => o.id));
            const kids = id => pj.org.filter(o => (o.reportsTo && ids.has(o.reportsTo) ? o.reportsTo : null) === id);
            const node = o => `<li><strong>${esc(o.role)}</strong>${A.member(o.memberId) ? ` · ${esc(A.member(o.memberId).name)}` : ''}${kids(o.id).length ? `<ul>${kids(o.id).map(node).join('')}</ul>` : ''}</li>`;
            return pj.org.length ? `<ul class="org">${kids(null).map(node).join('')}</ul>` : '<p class="tbd">To be defined.</p>';
        })();
        const frBlock = r => `<h4>${esc(r.code)} ${esc(r.title)}</h4><table class="kv"><tr><th>Priority</th><td>${pr(r)}</td><th>Source</th><td>${esc(r.source || '—')}</td></tr></table>
            ${para(r.description)}${r.inputs ? `<p><strong>Inputs.</strong> ${esc(r.inputs)}</p>` : ''}${r.processing ? `<p><strong>Processing.</strong> ${esc(r.processing)}</p>` : ''}${r.outputs ? `<p><strong>Outputs.</strong> ${esc(r.outputs)}</p>` : ''}
            ${r.acceptance ? `<p><strong>Acceptance criteria</strong></p>${list(r.acceptance)}` : ''}`;
        const nfrBlock = r => `<h4>${esc(r.code)} ${esc(r.title)}</h4><table class="kv"><tr><th>Category</th><td>${esc(r.category)}</td><th>Priority</th><td>${pr(r)}</td></tr></table>
            ${para(r.description)}${r.measure ? `<p><strong>Measured by.</strong> ${esc(r.measure)}</p>` : ''}${r.acceptance ? `<p><strong>Acceptance criteria</strong></p>${list(r.acceptance)}` : ''}`;
        const css = `body{font-family:Calibri,'Segoe UI',Arial,sans-serif;color:#1F2A37;max-width:820px;margin:32px auto;padding:0 24px;line-height:1.5;font-size:11pt}
            h1{font-size:24pt;margin:0 0 4px}h2{font-size:15pt;border-bottom:2px solid #1F2A37;padding-bottom:3px;margin-top:28px;page-break-after:avoid}
            h3{font-size:12.5pt;margin:18px 0 6px;page-break-after:avoid}h4{font-size:11pt;margin:14px 0 4px}.tbd{color:#9CA3AF;font-style:italic}
            table{border-collapse:collapse;width:100%;margin:6px 0 10px;font-size:10pt}th,td{border:1px solid #D1D5DB;padding:5px 7px;text-align:left;vertical-align:top}th{background:#F3F4F6}
            table.kv th{width:16%}.cover{border-bottom:3px solid #FFB700;padding-bottom:12px;margin-bottom:18px}.meta td{border:none;padding:2px 10px 2px 0}
            .part{background:#1F2A37;color:#fff;padding:6px 10px;border:none;margin-top:36px}.num{text-align:right}ul.org,ul.org ul{margin:2px 0 2px 18px}
            @media print{body{margin:0 auto}a{color:inherit}}`;
        return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(P.name)} – Software Requirements Specification</title><style>${css}</style></head><body>
            <div class="cover"><h1>Software Requirements Specification</h1><div style="font-size:15pt;">${esc(P.name)}</div>
                <table class="meta"><tr><td>Version</td><td><strong>${esc(s.version)}</strong></td></tr><tr><td>Date</td><td>${today}</td></tr>
                <tr><td>Method</td><td>${esc(PMT.methodName(P.method))}</td></tr>${P.description ? `<tr><td>Summary</td><td>${esc(P.description)}</td></tr>` : ''}</table></div>
            <h2>Contents</h2><ol><li>Introduction</li><li>General description</li><li>Specific requirements</li></ol><p>Part B: Project requirements · Appendix: Traceability</p>
            <h2>1. Introduction</h2><h3>1.1 Purpose</h3>${para(s.intro.purpose)}<h3>1.2 Scope</h3>${para(s.intro.scope)}
            <h3>1.3 Definitions, acronyms and abbreviations</h3>${list(s.intro.definitions)}<h3>1.4 References</h3>${list(s.intro.references)}<h3>1.5 Overview</h3>${para(s.intro.overview)}
            <h2>2. General description</h2><h3>2.1 Product perspective</h3>${para(s.general.perspective)}<h3>2.2 Product functions</h3>${para(s.general.functions)}
            <h3>2.3 User characteristics</h3>${para(s.general.users)}<h3>2.4 General constraints</h3>${para(s.general.constraints)}<h3>2.5 Assumptions and dependencies</h3>${para(s.general.assumptions)}
            <h2>3. Specific requirements</h2><h3>3.1 Functional requirements</h3>${s.fr.map(frBlock).join('') || '<p class="tbd">None yet.</p>'}
            <h3>3.2 Non-functional requirements</h3>${s.nfr.map(nfrBlock).join('') || '<p class="tbd">None yet.</p>'}
            <h3>3.3 External interface requirements</h3><h4>User interfaces</h4>${para(s.interfaces.user)}<h4>Hardware interfaces</h4>${para(s.interfaces.hardware)}<h4>Software interfaces</h4>${para(s.interfaces.software)}<h4>Communications interfaces</h4>${para(s.interfaces.communications)}
            <h2 class="part">Part B. Project requirements</h2><p>Terms agreed between customer and supplier for producing the product. Kept separate from the product requirements above.</p>
            <h3>B1 Cost</h3>${pj.costs.length ? `<table><tr><th>Item</th><th>Category</th><th class="num">Amount</th><th>Notes</th></tr>${pj.costs.map(c => `<tr><td>${esc(c.item)}</td><td>${esc(c.category)}</td><td class="num">${money(c.amount, pj.currency)}</td><td>${esc(c.notes || '')}</td></tr>`).join('')}
                <tr><th colspan="2">Subtotal</th><td class="num">${money(t.sub, pj.currency)}</td><td></td></tr><tr><th colspan="2">Contingency (${Number(pj.contingency) || 0}%)</th><td class="num">${money(t.cont, pj.currency)}</td><td></td></tr><tr><th colspan="2">Total budget</th><td class="num"><strong>${money(t.total, pj.currency)}</strong></td><td></td></tr></table>` : '<p class="tbd">To be defined.</p>'}
            <h3>B2 Delivery schedule</h3>${pj.schedule.length ? `<table><tr><th>Deliverable</th><th>Date</th></tr>${pj.schedule.slice().sort((a, b) => (a.date || '').localeCompare(b.date || '')).map(d => `<tr><td>${esc(d.deliverable)}</td><td>${d.date ? D.fmt(d.date, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td></tr>`).join('')}</table>` : '<p class="tbd">To be defined.</p>'}
            ${P.startDate || P.endDate ? `<p>Project start: ${P.startDate ? D.fmt(P.startDate, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'} · Target completion: ${P.endDate ? D.fmt(P.endDate, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</p>` : ''}
            <h3>B3 Reporting procedures</h3><table class="kv"><tr><th>Frequency</th><td>${esc(pj.reporting.frequency)}</td><th>Format</th><td>${esc(pj.reporting.format)}</td></tr><tr><th>Audience</th><td colspan="3">${esc(pj.reporting.audience || '—')}</td></tr></table>${pj.reporting.notes ? para(pj.reporting.notes) : ''}
            <h3>B4 Organisation and project hierarchy</h3>${orgList}
            <h3>B5 Software development method</h3><p>${esc(PMT.methodName(P.method))}.</p><table>${PMT.describeMethod(P.method).map(d => `<tr><th>${d.area}</th><td>${d.choice}</td></tr>`).join('')}</table>
            <h3>B6 Quality assurance</h3>${para(pj.qa)}
            <h3>B7 Verification and validation criteria</h3>${pj.vv.length ? `<table><tr><th>Requirement</th><th>Criterion</th><th>Method</th></tr>${pj.vv.map(v => { const r = reqById(v.reqId); return `<tr><td>${r ? `${esc(r.code)} ${esc(r.title)}` : 'Whole product'}</td><td>${esc(v.criterion)}</td><td>${esc(v.method)}</td></tr>`; }).join('')}</table>` : '<p class="tbd">To be defined.</p>'}
            <h3>B8 Acceptance procedures</h3>${para(pj.acceptance)}${String(pj.acceptanceCriteria || '').trim() ? `<h4>Acceptance criteria</h4>${list(pj.acceptanceCriteria)}` : ''}
            <h2>Appendix. Traceability</h2>${[...s.fr, ...s.nfr].length ? `<table><tr><th>Requirement</th><th>Priority</th><th>Work item</th><th>Verification</th></tr>${[...s.fr, ...s.nfr].map(r => `<tr><td>${esc(r.code)} ${esc(r.title)}</td><td>${pr(r)}</td><td>${esc(work(r))}</td><td>${esc(pj.vv.filter(v => v.reqId === r.id).map(v => v.method).join(', ') || '—')}</td></tr>`).join('')}</table>` : '<p class="tbd">No requirements yet.</p>'}
            <h2>Approval</h2><table><tr><th>Name</th><th>Role</th><th>Signature</th><th>Date</th></tr>${(pj.org.slice(0, 3).length ? pj.org.slice(0, 3) : [{ role: 'Customer' }, { role: 'Supplier' }]).map(o => `<tr><td>${esc(A.member(o.memberId)?.name || '')}</td><td>${esc(o.role)}</td><td style="height:34px"></td><td></td></tr>`).join('')}</table>
            </body></html>`;
    }
    const fileBase = () => `${PMT.exporter.safeName(A.P.name)}-srs-v${A.srs().version.replace(/[^\w.-]/g, '')}`;
    A.action('srsWord', () => { PMT.exporter.closeMenus(); PMT.ui.download(`${fileBase()}.doc`, new Blob(['﻿', srsDocument()], { type: 'application/msword' })); toast('SRS downloaded for Word', 'good'); });
    A.action('srsHtml', () => { PMT.exporter.closeMenus(); PMT.ui.download(`${fileBase()}.html`, new Blob([srsDocument()], { type: 'text/html' })); });
    A.action('srsPrint', () => {
        PMT.exporter.closeMenus();
        // Print from a hidden frame: choose "Save as PDF" in the print dialog
        const f = document.createElement('iframe');
        f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
        document.body.appendChild(f);
        f.contentDocument.open(); f.contentDocument.write(srsDocument()); f.contentDocument.close();
        setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 2000); }, 300);
    });
    A.srsDocument = srsDocument;
})();
