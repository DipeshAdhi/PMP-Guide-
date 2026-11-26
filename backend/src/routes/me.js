// "My usage": storage and size of the personal projects I own
import { Router } from 'express';
import { requireUser } from '../auth.js';

export function meRoutes(repo) {
    const r = Router();
    r.use(requireUser);
    r.get('/usage', async (req, res) => {
        const mine = (await repo.projectMembers.forUser(req.user.id)).filter(m => m.role === 'owner');
        const projects = (await repo.projects.byIds(mine.map(m => m.projectId))).filter(p => !p.companyId);
        const usage = await repo.files.usage(projects.map(p => p.id));
        const rows = await Promise.all(projects.map(async p => {
            const u = usage.find(x => x.key === p.id) || { bytes: 0, files: 0 };
            return { id: p.id, name: p.name, bytes: u.bytes, files: u.files, people: await repo.projectMembers.count(p.id), updatedAt: p.updatedAt };
        }));
        res.json({ projects: rows, totalBytes: rows.reduce((n, p) => n + p.bytes, 0), totalFiles: rows.reduce((n, p) => n + p.files, 0) });
    });
    return r;
}
