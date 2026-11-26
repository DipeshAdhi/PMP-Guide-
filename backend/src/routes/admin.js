// Platform admin (our company): numbers and lists of users, companies, projects.
// Admins see names, counts and dates, not the contents of people's projects.
import { Router } from 'express';
import { requireAdmin, publicUser, isSuperAdmin } from '../auth.js';
import { MODULES, summarize, passed } from '../course-info.js';
import { localDay } from '../db/repo.js';
import { bad, HttpError } from '../security.js';

const page = req => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const p = Math.max(1, Number(req.query.page) || 1);
    return { limit, skip: (p - 1) * limit, page: p };
};

export function adminRoutes(repo) {
    const r = Router();
    r.use(requireAdmin);

    r.get('/stats', async (req, res) => res.json(await repo.stats()));

    r.get('/users', async (req, res) => {
        const { limit, skip, page: p } = page(req);
        const { rows, total } = await repo.users.list({ q: String(req.query.q || '').slice(0, 100), skip, limit });
        const users = await Promise.all(rows.map(async u => {
            const [cms, pms, course] = await Promise.all([repo.companyMembers.forUser(u.id), repo.projectMembers.forUser(u.id), repo.course.get(u.id)]);
            return { ...publicUser(u), disabled: !!u.disabled, lastLoginAt: u.lastLoginAt, lastActiveAt: u.lastActiveAt,
                companies: cms.length, projects: pms.length, courseModulesDone: course ? course.modulesDone : null,
                coursePercent: course ? summarize(course).percent : null };
        }));
        res.json({ users, total, page: p, limit });
    });

    // Everything about one user (not the contents of their projects)
    r.get('/users/:id', async (req, res) => {
        const u = await repo.users.byId(req.params.id);
        if (!u) throw new HttpError(404, 'not_found', 'User not found.');
        const [cms, pms, course, sessions, activity, emails] = await Promise.all([
            repo.companyMembers.forUser(u.id), repo.projectMembers.forUser(u.id), repo.course.get(u.id),
            repo.sessions.forUser(u.id), repo.audit.byActor(u.id, 20), repo.emails.list({ to: u.email, limit: 20 })
        ]);
        const [companies, projects] = await Promise.all([repo.companies.byIds(cms.map(m => m.companyId)), repo.projects.byIds(pms.map(m => m.projectId))]);
        const projCompanies = await repo.companies.byIds([...new Set(projects.map(p => p.companyId).filter(Boolean))]);
        res.json({
            user: { ...publicUser(u), disabled: !!u.disabled, lastLoginAt: u.lastLoginAt, lastActiveAt: u.lastActiveAt },
            companies: cms.map(m => ({ id: m.companyId, name: companies.find(c => c.id === m.companyId)?.name || '', role: m.role, since: m.createdAt })),
            projects: projects.map(p => ({ id: p.id, name: p.name, role: pms.find(m => m.projectId === p.id).role, company: projCompanies.find(c => c.id === p.companyId)?.name || null, updatedAt: p.updatedAt })),
            course: course ? { modulesDone: course.modulesDone, updatedAt: course.updatedAt, data: course.data } : null,
            sessions: sessions.map(s => ({ createdAt: s.createdAt, expiresAt: s.expiresAt, device: s.userAgent })),
            activity: activity.map(a => ({ at: a.at, action: a.action, meta: a.meta })),
            emails: emails.rows.map(e => ({ at: e.at, kind: e.kind, subject: e.subject, status: e.status }))
        });
    });

    // Email log: who was emailed what, and whether it went out (no message bodies)
    r.get('/emails', async (req, res) => {
        const { limit, skip, page: p } = page(req);
        const { rows, total } = await repo.emails.list({ skip, limit });
        res.json({ emails: rows.map(e => ({ at: e.at, to: e.to, kind: e.kind, subject: e.subject, status: e.status, error: e.error })), total, page: p, limit });
    });

    // Disable/enable an account or make someone a platform admin
    r.patch('/users/:id', async (req, res) => {
        const u = await repo.users.byId(req.params.id);
        if (!u) throw new HttpError(404, 'not_found', 'User not found.');
        if (u.id === req.user.id) throw bad('You can\'t change your own admin account here.');
        if (isSuperAdmin(u)) throw new HttpError(403, 'forbidden', 'The main admin account can\'t be changed.');
        // Only the main admin manages other admins
        if (u.platformRole === 'admin' && !isSuperAdmin(req.user)) throw new HttpError(403, 'forbidden', 'Only the main admin can change another admin.');
        const patch = {};
        if (typeof req.body.disabled === 'boolean') patch.disabled = req.body.disabled;
        if (req.body.platformRole !== undefined) {
            if (!isSuperAdmin(req.user)) throw new HttpError(403, 'forbidden', 'Only the main admin can add or remove admins.');
            if (!['admin', 'user'].includes(req.body.platformRole)) throw bad('Role must be admin or user.');
            patch.platformRole = req.body.platformRole;
        }
        await repo.users.update(u.id, patch);
        if (patch.disabled) await repo.sessions.removeForUser(u.id);
        await repo.audit.add(req.user.id, 'admin.user.update', u.id, patch);
        res.json({ user: { ...publicUser({ ...u, ...patch }), disabled: !!(patch.disabled ?? u.disabled) } });
    });

    r.get('/companies', async (req, res) => {
        const { limit, skip, page: p } = page(req);
        const { rows, total } = await repo.companies.list({ skip, limit });
        const companies = await Promise.all(rows.map(async c => {
            const [members, projects, creator] = await Promise.all([repo.companyMembers.count(c.id), repo.projects.countForCompany(c.id), repo.users.byId(c.createdBy)]);
            return { id: c.id, name: c.name, createdAt: c.createdAt, createdBy: creator?.email || '', members, projects };
        }));
        res.json({ companies, total, page: p, limit });
    });

    r.get('/projects', async (req, res) => {
        const { limit, skip, page: p } = page(req);
        const { rows, total } = await repo.projects.list({ skip, limit });
        const usage = await repo.files.usage(rows.map(pr => pr.id));
        const projects = await Promise.all(rows.map(async pr => {
            const [owner, company, people] = await Promise.all([repo.users.byId(pr.ownerId), pr.companyId ? repo.companies.byId(pr.companyId) : null, repo.projectMembers.count(pr.id)]);
            const u = usage.find(x => x.key === pr.id) || { bytes: 0, files: 0 };
            return { id: pr.id, name: pr.name, owner: owner?.email || '', company: company?.name || null, people, bytes: u.bytes, files: u.files, createdAt: pr.createdAt, updatedAt: pr.updatedAt };
        }));
        res.json({ projects, total, page: p, limit });
    });

    // Course engagement: who learns, how far, which modules lose people, activity per day
    r.get('/course', async (req, res) => {
        const records = await repo.course.all();
        const sums = records.map(r => ({ id: r.id, rec: r, s: summarize(r) })).filter(x => x.s.started);
        const since30 = new Date(Date.now() - 30 * 864e5);
        const events = await repo.courseEvents.since(since30.toISOString());
        const days = [];
        for (let i = 29; i >= 0; i--) days.push(localDay(new Date(Date.now() - i * 864e5)));
        const daily = days.map(day => {
            const ev = events.filter(e => e.day === day);
            return { day, learners: new Set(ev.map(e => e.userId)).size, steps: ev.filter(e => e.kind !== 'checked').length };
        });
        const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
        const funnel = MODULES.map(m => {
            const scores = sums.map(x => x.rec.data?.check?.[m.id]).filter(v => v != null);
            return {
                id: m.id, title: m.title,
                read: sums.filter(x => x.rec.data?.read?.[m.id]).length,
                tried: sums.filter(x => x.rec.data?.tried?.[m.id]).length,
                passed: sums.filter(x => passed(x.rec.data || {}, m.id)).length,
                avgScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length * 10) / 10 : null
            };
        });
        const distribution = Array(9).fill(0);
        sums.forEach(x => { distribution[x.s.modulesDone]++; });
        // Most recently active learners first
        const recent = sums.sort((a, b) => (b.s.updatedAt || '').localeCompare(a.s.updatedAt || '')).slice(0, 100);
        const users = await Promise.all(recent.map(x => repo.users.byId(x.id)));
        res.json({
            modules: MODULES,
            totals: {
                learners: sums.length,
                completed: sums.filter(x => x.s.modulesDone === MODULES.length).length,
                avgPercent: sums.length ? Math.round(sums.reduce((n, x) => n + x.s.percent, 0) / sums.length) : 0,
                active7: new Set(events.filter(e => e.at >= weekAgo).map(e => e.userId)).size,
                active30: new Set(events.map(e => e.userId)).size,
                steps30: events.filter(e => e.kind !== 'checked').length
            },
            daily, funnel, distribution,
            learners: recent.map((x, i) => ({ id: x.id, name: users[i]?.name || 'Former user', email: users[i]?.email || '', avatarUrl: users[i] ? publicUser(users[i]).avatarUrl : null, ...x.s }))
        });
    });

    r.get('/audit', async (req, res) => {
        const rows = await repo.audit.recent(50);
        const actors = await Promise.all(rows.map(a => a.actorId ? repo.users.byId(a.actorId) : null));
        res.json({ events: rows.map((a, i) => ({ at: a.at, actor: actors[i]?.email || '', action: a.action, target: a.target, meta: a.meta })) });
    });

    return r;
}
