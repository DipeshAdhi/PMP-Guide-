// Integrations: settings for managers, a test message, and the GitHub webhook
import { Router } from 'express';
import { requireUser } from '../auth.js';
import { requireProject } from '../permissions.js';
import { HttpError, rateLimit } from '../security.js';

export function integrationRoutes(repo, integrations) {
    const r = Router();
    const hookLimit = rateLimit({ windowMs: 60e3, max: 120, key: req => `gh|${req.params.pid}` });
    const testLimit = rateLimit({ windowMs: 60e3, max: 6, key: req => `it|${req.user?.id}` });

    // GitHub calls this (no sign-in; the HMAC signature proves it is GitHub with our secret)
    r.post('/github/:pid', hookLimit, async (req, res) => {
        const out = await integrations.github(String(req.params.pid).slice(0, 64), String(req.headers['x-github-event'] || ''), req.rawBody, String(req.headers['x-hub-signature-256'] || ''), req.body || {});
        res.status(out.status).json(out.body);
    });

    r.get('/:pid', requireUser, async (req, res) => {
        await requireProject(repo, req.user, req.params.pid, 'manageAccess');
        res.json(await integrations.publicView(req.params.pid));
    });
    r.put('/:pid', requireUser, async (req, res) => {
        await requireProject(repo, req.user, req.params.pid, 'manageAccess');
        try { res.json(await integrations.update(req.params.pid, req.body || {}, req.user.id)); }
        catch (e) { if (e.status === 400) throw new HttpError(400, 'invalid', e.message); throw e; }
        await repo.audit.add(req.user.id, 'project.integrations', req.params.pid, { kinds: Object.keys(req.body || {}) });
    });
    r.post('/:pid/test', requireUser, testLimit, async (req, res) => {
        await requireProject(repo, req.user, req.params.pid, 'manageAccess');
        const kind = req.body?.kind === 'teams' ? 'teams' : 'slack';
        try { await integrations.test(req.params.pid, kind, req.user); }
        catch (e) { throw new HttpError(400, 'webhook_failed', e.status === 400 ? e.message : `Could not post the test message: ${e.message}`); }
        res.json({ ok: true });
    });
    return r;
}
