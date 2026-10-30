// The 8 course modules and how progress is measured (same rules as assets/js/site-nav.js).
// Each module has 3 steps: read the lesson, try it in a tool, pass the check (2 of 3 right).
export const MODULES = [
    { id: 1, title: 'Projects and the four pillars' },
    { id: 2, title: 'The triple constraint' },
    { id: 3, title: 'Life cycles and process groups' },
    { id: 4, title: 'Scope: WBS and MoSCoW' },
    { id: 5, title: 'Schedule: milestones, CPM, Gantt' },
    { id: 6, title: 'People: RACI, stakeholders, conflict' },
    { id: 7, title: 'Agile: Scrum, Kanban, XP, DSDM' },
    { id: 8, title: 'Monitoring, change, and closing' }
];
export const TOTAL_STEPS = MODULES.length * 3;

export const passed = (p, id) => (p.check?.[id] || 0) >= 2;
export const modulesDone = p => MODULES.filter(m => p.read?.[m.id] && p.tried?.[m.id] && passed(p, m.id)).length;
export const stepsDone = p => MODULES.reduce((n, m) => n + (p.read?.[m.id] ? 1 : 0) + (p.tried?.[m.id] ? 1 : 0) + (passed(p, m.id) ? 1 : 0), 0);

// One summary per learner, used by the company and admin dashboards
export function summarize(rec) {
    const p = rec?.data || { read: {}, tried: {}, check: {} };
    const scores = MODULES.map(m => p.check?.[m.id]).filter(v => v != null);
    const steps = stepsDone(p);
    return {
        started: steps > 0,
        modulesDone: modulesDone(p),
        steps,
        percent: Math.round(steps / TOTAL_STEPS * 100),
        avgScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length * 10) / 10 : null,
        // The module they are on now: the first one not finished
        current: (MODULES.find(m => !(p.read?.[m.id] && p.tried?.[m.id] && passed(p, m.id))) || null)?.id || null,
        updatedAt: rec?.updatedAt || null
    };
}

// What changed between two progress snapshots → engagement events
export function diffEvents(before, after) {
    const b = before || { read: {}, tried: {}, check: {} };
    const out = [];
    for (const m of MODULES) {
        if (after.read[m.id] && !b.read?.[m.id]) out.push({ module: m.id, kind: 'read' });
        if (after.tried[m.id] && !b.tried?.[m.id]) out.push({ module: m.id, kind: 'tried' });
        const was = b.check?.[m.id] || 0, now = after.check[m.id] || 0;
        if (now > was) out.push({ module: m.id, kind: now >= 2 && was < 2 ? 'passed' : 'checked', score: now });
    }
    return out;
}
