/* Due-date reminder emails, checked every REMINDER_EVERY_MIN minutes (default 30).
   • Tasks and subtasks with a due date → every assignee (main assignee and everyone marked R in RACI):
       "due soon" (within the project's reminder window, default 1 day), "due today", "overdue" (once)
   • Milestones (target date, not reached) and the project's target completion date
       → the project owner and managers (window: 3 and 7 days)
   Each reminder is sent once per due date (a changed date gets new reminders).
   Projects switch reminders off in Settings → Reminders. */
import { config } from './config.js';

const DAY = 864e5;
const localISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const realEmail = e => !!e && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && !/@example\.com$/i.test(e);
const pretty = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

function whenFor(today, due, windowDays) {
    const d = daysBetween(today, due);
    if (d < 0) return d >= -30 ? { when: 'overdue', d } : null;   // don't nag about ancient items
    if (d === 0) return { when: 'today', d };
    if (d <= windowDays) return { when: 'soon', d };
    return null;
}

export function createReminders(repo, mailer) {
    async function sendOnce(key, projectId, to, vars) {
        if (await repo.reminders.sent(key)) return false;
        await repo.reminders.mark(key, projectId);
        await mailer.send('reminder', to, vars);
        return true;
    }

    async function managersOf(projectId) {
        const ms = (await repo.projectMembers.forProject(projectId)).filter(m => m.status === 'active' && ['owner', 'manager'].includes(m.role));
        const users = await Promise.all(ms.map(m => repo.users.byId(m.userId)));
        return users.filter(u => u && !u.disabled && realEmail(u.email));
    }

    // One pass over every project; `today` can be given for tests
    async function runOnce(today = localISO(new Date())) {
        let sent = 0;
        for (const p of await repo.allProjects()) {
            const doc = p.doc || {};
            const rs = doc.settings?.reminders || {};
            if (rs.enabled === false) continue;
            const windowDays = Math.max(0, Math.min(14, Number(rs.daysBefore ?? 1)));
            const link = extra => `${config.appUrl}/Project_Mangment_Tool/project.html?id=${encodeURIComponent(p.id)}${extra || ''}`;
            const items = (doc.items || []).filter(i => i.kind !== 'group');
            const members = doc.members || [];

            // Tasks and subtasks → assignee
            for (const it of items) {
                if (!it.dueDate || it.status === 'done') continue;
                // Everyone Responsible (RACI "R"), plus the main assignee
                const ids = Object.entries(it.raci || {}).filter(([, v]) => v === 'R').map(([k]) => k);
                if (it.assigneeId && !ids.includes(it.assigneeId)) ids.push(it.assigneeId);
                if (!ids.length) continue;
                const w = whenFor(today, it.dueDate, windowDays);
                if (!w) continue;
                for (const id of ids) {
                    const m = members.find(x => x.id === id);
                    if (!m || !realEmail(m.email)) continue;
                    const key = `${p.id}:${it.id}:${w.when}:${it.dueDate}${id === it.assigneeId ? '' : ':' + id}`;
                    if (await sendOnce(key, p.id, m.email.toLowerCase(), {
                        name: m.name, title: `${doc.key || ''}-${it.number || ''} ${it.title}`.replace(/^-\s/, ''), project: doc.name || p.name,
                        when: w.when, inDays: w.d, date: pretty(it.dueDate), what: 'task', link: link(`&item=${encodeURIComponent(it.id)}`)
                    })) sent++;
                }
            }

            // Milestones and the target completion date → owner and managers
            const targets = [];
            for (const ms of doc.milestones || []) {
                const linked = items.filter(i => (ms.itemIds || []).includes(i.id));
                const reached = linked.length > 0 && linked.every(i => i.status === 'done');
                if (ms.targetDate && !reached) targets.push({ id: `ms-${ms.id}`, date: ms.targetDate, title: ms.name, what: 'milestone', windowDays: Math.max(3, windowDays), extra: `${linked.filter(i => i.status !== 'done').length} linked item(s) still open.` });
            }
            const open = items.filter(i => i.status !== 'done').length;
            if (doc.endDate && open) targets.push({ id: 'project-end', date: doc.endDate, title: doc.name || p.name, what: 'project', windowDays: Math.max(7, windowDays), extra: `${open} work item(s) are still open.` });
            if (targets.length) {
                const people = await managersOf(p.id);
                for (const t of targets) {
                    const w = whenFor(today, t.date, t.windowDays);
                    if (!w) continue;
                    for (const u of people) {
                        if (await sendOnce(`${p.id}:${t.id}:${w.when}:${t.date}:${u.id}`, p.id, u.email, {
                            name: u.name, title: t.title, project: doc.name || p.name, when: w.when, inDays: w.d, date: pretty(t.date), what: t.what, extra: t.extra, link: link()
                        })) sent++;
                    }
                }
            }
        }
        return sent;
    }

    let timer = null;
    return {
        runOnce,
        start(everyMin = Number(process.env.REMINDER_EVERY_MIN) || 30) {
            const tick = () => runOnce().then(n => { if (n) console.log(`Reminders: sent ${n} email(s).`); }).catch(e => console.error('Reminders failed:', e.message));
            setTimeout(tick, 15e3).unref();
            timer = setInterval(tick, everyMin * 60e3);
            timer.unref();
        },
        stop() { clearInterval(timer); }
    };
}
