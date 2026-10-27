// Comments (tasks and the whole project) and file attachments on tasks
import express, { Router } from 'express';
import { requireUser, avatarUrl } from '../auth.js';
import { requireProject, can } from '../permissions.js';
import { bad, HttpError, rateLimit } from '../security.js';
import { newId } from '../db/repo.js';
import { config } from '../config.js';

const now = () => new Date().toISOString();
export const MAX_FILE = 10 * 1024 * 1024;          // 10 MB per file
export const MAX_PROJECT_FILES = 200 * 1024 * 1024; // 200 MB per project
// Types a browser may show inline; everything else is always downloaded
const INLINE = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'];
const safeName = n => String(n || 'file').replace(/[\r\n"\\/]/g, '_').slice(0, 180) || 'file';

export function projectExtraRoutes(repo, mailer) {
    const r = Router({ mergeParams: true });
    r.use(requireUser);
    const commentLimit = rateLimit({ windowMs: 60e3, max: 30, key: req => `c|${req.user.id}` });

    // ─── Comments ───
    async function shape(list, meId, canModerate) {
        const users = await Promise.all([...new Set(list.map(c => c.userId))].map(id => repo.users.byId(id)));
        const byId = Object.fromEntries(users.filter(Boolean).map(u => [u.id, u]));
        return list.map(c => ({
            id: c.id, itemId: c.itemId, text: c.text, createdAt: c.createdAt, editedAt: c.editedAt || null,
            author: { name: byId[c.userId]?.name || 'Former member', email: byId[c.userId]?.email || '', avatarUrl: avatarUrl(byId[c.userId]) },
            mine: c.userId === meId, canDelete: c.userId === meId || canModerate
        }));
    }

    r.get('/comments', async (req, res) => {
        const access = await requireProject(repo, req.user, req.params.id, 'read');
        if (req.query.counts) return res.json({ counts: await repo.comments.countsFor(req.params.id) });
        const list = await repo.comments.forItem(req.params.id, req.query.itemId || null);
        res.json({ comments: await shape(list, req.user.id, can(access, 'manageAccess')), canComment: can(access, 'comment') });
    });

    r.post('/comments', commentLimit, async (req, res) => {
        const access = await requireProject(repo, req.user, req.params.id, 'comment');
        const text = String(req.body.text || '').trim().slice(0, 4000);
        if (!text) throw bad('Write something first.');
        const itemId = req.body.itemId ? String(req.body.itemId).slice(0, 64) : null;
        const item = itemId ? (access.project.doc.items || []).find(i => i.id === itemId) : null;
        if (itemId && !item) throw bad('That task no longer exists.');
        const c = { id: newId('cm'), projectId: req.params.id, itemId, userId: req.user.id, text, createdAt: now() };
        await repo.comments.add(c);
        // Tell the person the task is assigned to (unless they wrote it)
        if (item && item.assigneeId) {
            const m = (access.project.doc.members || []).find(x => x.id === item.assigneeId);
            const email = (m?.email || '').toLowerCase();
            if (email && email !== req.user.email && !/@example\.com$/.test(email)) {
                const key = `${access.project.doc.key || 'TASK'}-${item.number || ''}`;
                mailer.send('comment', email, {
                    who: req.user.name, task: `${key} ${item.title}`, project: access.project.name, text: text.slice(0, 600),
                    link: `${config.appUrl}/Project_Mangment_Tool/project.html?id=${encodeURIComponent(req.params.id)}&item=${encodeURIComponent(item.id)}`
                }, req.user.id).catch(() => {});
            }
        }
        res.status(201).json({ comment: (await shape([c], req.user.id, can(access, 'manageAccess')))[0] });
    });

    r.patch('/comments/:cid', async (req, res) => {
        await requireProject(repo, req.user, req.params.id, 'comment');
        const c = await repo.comments.byId(req.params.cid);
        if (!c || c.projectId !== req.params.id) throw new HttpError(404, 'not_found', 'Comment not found.');
        if (c.userId !== req.user.id) throw new HttpError(403, 'forbidden', 'You can only edit your own comments.');
        const text = String(req.body.text || '').trim().slice(0, 4000);
        if (!text) throw bad('Write something first.');
        await repo.comments.update(c.id, { text, editedAt: now() });
        res.json({ ok: true, text, editedAt: now() });
    });

    r.delete('/comments/:cid', async (req, res) => {
        const access = await requireProject(repo, req.user, req.params.id, 'read');
        const c = await repo.comments.byId(req.params.cid);
        if (!c || c.projectId !== req.params.id) throw new HttpError(404, 'not_found', 'Comment not found.');
        if (c.userId !== req.user.id && !can(access, 'manageAccess')) throw new HttpError(403, 'forbidden', 'Only the writer or a manager can delete a comment.');
        await repo.comments.remove(c.id);
        res.json({ ok: true });
    });

    // ─── Attachments ───
    // Upload: the file is the request body; its name and task come in the query string
    r.post('/files', express.raw({ type: () => true, limit: MAX_FILE }), async (req, res) => {
        const access = await requireProject(repo, req.user, req.params.id, 'edit');
        const buffer = req.body;
        if (!Buffer.isBuffer(buffer) || !buffer.length) throw bad('The file is empty.');
        const itemId = String(req.query.itemId || '').slice(0, 64);
        if (!itemId || !(access.project.doc.items || []).some(i => i.id === itemId)) throw bad('Save the task first, then attach files.');
        if (await repo.files.totalForProject(req.params.id) + buffer.length > MAX_PROJECT_FILES) throw bad('This project has reached its 200 MB file limit. Remove some files first.');
        const meta = {
            projectId: req.params.id, itemId, name: safeName(req.query.name),
            type: String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].slice(0, 100),
            size: buffer.length, uploadedBy: req.user.id, uploadedByName: req.user.name, uploadedAt: now()
        };
        const id = newId('f');
        await repo.files.put(id, buffer, meta);
        await repo.audit.add(req.user.id, 'file.upload', req.params.id, { name: meta.name, size: meta.size });
        res.status(201).json({ file: { id, name: meta.name, type: meta.type, size: meta.size, uploadedAt: meta.uploadedAt, by: req.user.name } });
    });

    r.get('/files/:fid', async (req, res) => {
        await requireProject(repo, req.user, req.params.id, 'read');
        const f = await repo.files.get(req.params.fid);
        if (!f || f.meta.projectId !== req.params.id) throw new HttpError(404, 'not_found', 'File not found.');
        const inline = req.query.inline && INLINE.includes(f.meta.type);
        res.set({
            // Unknown types are sent as plain downloads, so a file can never run as a page on this site
            'Content-Type': INLINE.includes(f.meta.type) ? f.meta.type : 'application/octet-stream',
            'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${safeName(f.meta.name)}"; filename*=UTF-8''${encodeURIComponent(f.meta.name)}`,
            'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
            'Cache-Control': 'private, max-age=3600'
        });
        res.send(f.buffer);
    });

    r.delete('/files/:fid', async (req, res) => {
        await requireProject(repo, req.user, req.params.id, 'edit');
        const f = await repo.files.get(req.params.fid);
        if (!f || f.meta.projectId !== req.params.id) throw new HttpError(404, 'not_found', 'File not found.');
        await repo.files.remove(req.params.fid);
        await repo.audit.add(req.user.id, 'file.delete', req.params.id, { name: f.meta.name });
        res.json({ ok: true });
    });

    return r;
}
