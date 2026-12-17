/* ===================================================================
   Dates (working days, Mon–Fri) and the critical path method.
   Dates are ISO strings 'YYYY-MM-DD', handled in UTC to avoid
   time-zone shifts.
   =================================================================== */
(function () {
    const PMT = window.PMT = window.PMT || {};
    const DAY = 86400000;

    const toDate = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
    const toISO = d => d.toISOString().slice(0, 10);
    const isWeekend = d => { const w = d.getUTCDay(); return w === 0 || w === 6; };

    function todayISO() {
        const n = new Date();
        return toISO(new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())));
    }
    function nextWorkday(iso) {
        let d = toDate(iso);
        while (isWeekend(d)) d = new Date(d.getTime() + DAY);
        return toISO(d);
    }
    // The workday that is n workdays after `iso` (n = 0 → iso itself, moved off a weekend)
    function addWorkdays(iso, n) {
        let d = toDate(nextWorkday(iso));
        let left = n;
        while (left > 0) {
            d = new Date(d.getTime() + DAY);
            if (!isWeekend(d)) left--;
        }
        return toISO(d);
    }
    // Workday index of `iso` counted from `startIso` (start = 0). Weekends count as the previous workday.
    function workdayIndex(startIso, iso) {
        const start = toDate(nextWorkday(startIso)), end = toDate(iso);
        if (end < start) return -1;
        let n = -1;
        for (let d = start; d <= end; d = new Date(d.getTime() + DAY)) if (!isWeekend(d)) n++;
        return Math.max(n, 0);
    }
    function workdaysInRange(startIso, endIso) {
        const out = [];
        for (let d = toDate(startIso); d <= toDate(endIso); d = new Date(d.getTime() + DAY)) if (!isWeekend(d)) out.push(toISO(d));
        return out;
    }
    function fmt(iso, opts = { day: 'numeric', month: 'short' }) {
        return iso ? toDate(iso).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' }) : '—';
    }

    // ─── Critical path method with all four dependency types ───
    // Times are working-day indexes from the project start: a task runs es … ef-1, ef = es + duration.
    // Link types (successor → predecessor), each with a lag in working days (negative = lead):
    //   FS  finish-to-start   successor starts after the predecessor finishes   es ≥ efP + lag
    //   SS  start-to-start    successor starts after the predecessor starts     es ≥ esP + lag
    //   FF  finish-to-finish  successor finishes after the predecessor finishes ef ≥ efP + lag
    //   SF  start-to-finish   successor finishes after the predecessor starts   ef ≥ esP + lag
    const LINK_TYPES = { FS: 'Finish-to-start', SS: 'Start-to-start', FF: 'Finish-to-finish', SF: 'Start-to-finish' };
    // Earliest start a link allows for the successor
    function linkEs(type, lag, p, dur) {
        if (type === 'SS') return p.es + lag;
        if (type === 'FF') return p.ef + lag - dur;
        if (type === 'SF') return p.es + lag - dur;
        return p.ef + lag;   // FS
    }
    // Latest finish a link allows for the predecessor
    function linkLf(type, lag, sc, dur) {
        if (type === 'SS') return sc.ls - lag + dur;
        if (type === 'FF') return sc.lf - lag;
        if (type === 'SF') return sc.lf - lag + dur;
        return sc.ls - lag;  // FS
    }
    // Slack on one link given both tasks' early times (for free float and broken-link checks)
    function linkGap(type, lag, p, sc) {
        if (type === 'SS') return sc.es - (p.es + lag);
        if (type === 'FF') return sc.ef - (p.ef + lag);
        if (type === 'SF') return sc.ef - (p.es + lag);
        return sc.es - (p.ef + lag);
    }

    /* tasks: [{ id, duration, preds: [{ id, type, lag }], fixedEs? }]
       fixedEs = the start the user set; it wins over the links (a link it breaks is a conflict). */
    function cpm(tasks) {
        const byId = {};
        tasks.forEach(t => {
            const preds = (t.preds || []).map(p => typeof p === 'string' ? { id: p, type: 'FS', lag: 0 } : p).filter(p => p.id !== t.id);
            byId[t.id] = { ...t, preds, succs: [] };
        });
        Object.values(byId).forEach(t => { t.preds = t.preds.filter(p => byId[p.id]); t.preds.forEach(p => byId[p.id].succs.push({ id: t.id, type: p.type, lag: p.lag })); });

        const indeg = {}; Object.values(byId).forEach(t => { indeg[t.id] = t.preds.length; });
        const queue = Object.keys(byId).filter(id => indeg[id] === 0);
        const order = [];
        while (queue.length) {
            const id = queue.shift();
            order.push(id);
            byId[id].succs.forEach(s => { if (--indeg[s.id] === 0) queue.push(s.id); });
        }
        const cycle = order.length < tasks.length;
        // Anything stuck in a loop is scheduled as if it had no predecessors
        Object.keys(byId).filter(id => !order.includes(id)).forEach(id => {
            byId[id].preds.forEach(p => { byId[p.id].succs = byId[p.id].succs.filter(s => s.id !== id); });
            byId[id].preds = []; order.push(id);
        });

        // Forward pass
        order.forEach(id => {
            const t = byId[id];
            t.reqEs = t.preds.length ? Math.max(...t.preds.map(p => linkEs(p.type, p.lag, byId[p.id], t.duration))) : 0;
            t.es = t.fixedEs != null ? t.fixedEs : Math.max(0, t.reqEs);
            t.ef = t.es + t.duration;
        });
        const end = order.length ? Math.max(...order.map(id => byId[id].ef)) : 0;
        // Backward pass
        [...order].reverse().forEach(id => {
            const t = byId[id];
            t.lf = t.succs.length ? Math.min(end, ...t.succs.map(s => linkLf(s.type, s.lag, byId[s.id], t.duration))) : end;
            t.ls = t.lf - t.duration;
            t.float = t.ls - t.es;   // total float (slack): how far it can slip without moving the finish
            t.critical = t.float <= 0;
        });
        // Free float: how far it can slip without delaying any successor
        order.forEach(id => {
            const t = byId[id];
            const gaps = t.succs.map(s => linkGap(s.type, s.lag, t, byId[s.id]));
            t.freeFloat = Math.max(0, Math.min(t.float, gaps.length ? Math.min(...gaps) : end - t.ef));
        });
        return { byId, order, end, cycle };
    }

    const addDays = (iso, n) => toISO(new Date(toDate(iso).getTime() + n * DAY));
    const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / DAY);
    // Working days an item spans (at least 1)
    const spanDays = (start, due) => Math.max(1, workdaysInRange(start, due).length);

    /* Every path from a start activity (no predecessors) to an end activity (no successors),
       with its length through the links (durations plus lags; SS/FF/SF follow their own rule).
       Longest first; the longest is the critical path, the others have path float = longest − theirs. */
    function paths(r, limit = 300) {
        const out = [];
        const starts = r.order.filter(id => !r.byId[id].preds.length);
        const walk = (id, chain, time) => {
            if (out.length >= limit) return;
            const t = r.byId[id];
            if (!t.succs.length) { out.push({ ids: chain, length: time.ef }); return; }
            t.succs.forEach(sc => {
                const nxt = r.byId[sc.id];
                const es = Math.max(0, linkEs(sc.type, sc.lag, time, nxt.duration));
                walk(sc.id, [...chain, sc.id], { es, ef: es + nxt.duration });
            });
        };
        starts.forEach(id => walk(id, [id], { es: 0, ef: r.byId[id].duration }));
        out.sort((a, b) => b.length - a.length);
        const longest = out.length ? out[0].length : 0;
        out.forEach(p => { p.float = longest - p.length; p.critical = p.float === 0; });
        return { list: out, longest, truncated: out.length >= limit };
    }
    // The pure network (durations + links, ignoring dates people set): what a CPM network diagram shows
    function network(project) {
        const items = project.items.filter(i => i.kind !== 'group' && ((i.startDate && i.dueDate) || Number(i.duration) > 0));
        const ids = new Set(items.map(i => i.id));
        const durationOf = i => (i.startDate && i.dueDate) ? spanDays(i.startDate, i.dueDate) : Math.max(1, Math.round(Number(i.duration)));
        return cpm(items.map(i => ({ id: i.id, duration: durationOf(i), preds: (i.deps || []).filter(d => ids.has(d)).map(d => linkOf(i, d)) })));
    }

    // Working-day index of a date from `start` (negative before it); and back again
    function indexOf(start, iso) {
        if (iso >= start) return workdayIndex(start, iso);
        return -workdaysInRange(nextWorkday(iso), addDays(start, -1)).length;
    }
    function dateAt(start, n) {
        if (n >= 0) return addWorkdays(start, n);
        let d = toDate(start), left = -n;
        while (left > 0) { d = new Date(d.getTime() - DAY); if (!isWeekend(d)) left--; }
        return toISO(d);
    }
    const linkOf = (item, predId) => ({ id: predId, type: LINK_TYPES[item.depTypes?.[predId]] ? item.depTypes[predId] : 'FS', lag: Math.round(Number(item.depLags?.[predId]) || 0) });

    /**
     * Schedule for every work item that has dates or a duration.
     * Dates set by the user (startDate + dueDate) win. Items without dates are
     * placed from the project start and their links (FS, SS, FF, SF with lag).
     * Float and the critical path come from the real dates and the links.
     */
    function buildSchedule(project) {
        const start = nextWorkday(project.startDate);
        const items = project.items.filter(i => i.kind !== 'group' && ((i.startDate && i.dueDate) || Number(i.duration) > 0));
        const ids = new Set(items.map(i => i.id));
        const durationOf = i => (i.startDate && i.dueDate) ? spanDays(i.startDate, i.dueDate) : Math.max(1, Math.round(Number(i.duration)));
        const r = cpm(items.map(i => ({
            id: i.id, duration: durationOf(i),
            preds: (i.deps || []).filter(d => ids.has(d)).map(d => linkOf(i, d)),
            fixedEs: i.startDate && i.dueDate ? indexOf(start, nextWorkday(i.startDate)) : null
        })));
        items.forEach(i => {
            const t = r.byId[i.id];
            if (i.startDate && i.dueDate) { t.startDate = i.startDate; t.endDate = i.dueDate; t.fixed = true; }
            else { t.startDate = dateAt(start, t.es); t.endDate = dateAt(start, t.ef - 1); }
            t.lateStart = dateAt(start, t.ls);
            t.lateFinish = dateAt(start, t.lf - 1);
        });
        const all = Object.values(r.byId);
        r.start = start;
        r.finishDate = all.length ? all.map(t => t.endDate).sort().pop() : start;
        r.criticalCount = all.filter(t => t.critical).length;
        // Links the dates break (any type)
        r.conflicts = [];
        all.forEach(t => t.preds.forEach(p => { if (linkGap(p.type, p.lag, r.byId[p.id], t) < 0) r.conflicts.push({ from: p.id, to: t.id, type: p.type }); }));
        return r;
    }

    // A milestone is forecast to be reached when its last linked item ends
    function milestoneForecast(project, milestone, sched) {
        const ends = (milestone.itemIds || []).filter(id => sched.byId[id]).map(id => sched.byId[id].endDate);
        return ends.length ? ends.sort().pop() : null;
    }

    // Give every scheduled item explicit dates (used when creating projects and switching the Gantt on)
    function fillDates(project) {
        const s = buildSchedule(project);
        project.items.forEach(i => {
            const t = s.byId[i.id];
            if (t && !(i.startDate && i.dueDate)) { i.startDate = t.startDate; i.dueDate = t.endDate; }
        });
    }

    // Move items so every link is respected (as early as the links allow), keeping their length
    function resolveConflicts(project) {
        const byId = Object.fromEntries(project.items.map(i => [i.id, i]));
        let moved = 0;
        for (let pass = 0; pass < 60; pass++) {
            const s = buildSchedule(project);
            if (!s.conflicts.length) break;
            const order = s.order;
            const c = s.conflicts.sort((a, b) => order.indexOf(a.to) - order.indexOf(b.to))[0];
            const it = byId[c.to], t = s.byId[c.to];
            it.startDate = dateAt(s.start, Math.max(t.reqEs, t.es));
            it.dueDate = addWorkdays(it.startDate, t.duration - 1);
            moved++;
        }
        return moved;
    }

    // Would making `itemId` depend on `depId` create a loop?
    function wouldCycle(items, itemId, depId) {
        const byId = Object.fromEntries(items.map(i => [i.id, i]));
        const stack = [depId], seen = new Set();
        while (stack.length) {
            const cur = stack.pop();
            if (cur === itemId) return true;
            if (seen.has(cur)) continue;
            seen.add(cur);
            (byId[cur]?.deps || []).forEach(d => stack.push(d));
        }
        return false;
    }

    PMT.dates = { toDate, toISO, todayISO, nextWorkday, addWorkdays, addDays, daysBetween, spanDays, workdayIndex, workdaysInRange, fmt };
    PMT.schedule = { cpm, buildSchedule, milestoneForecast, fillDates, resolveConflicts, wouldCycle, LINK_TYPES, linkOf, paths, network };
})();
