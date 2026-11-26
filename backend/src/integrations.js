/* ===================================================================
   Integrations for a project
   • Slack and Microsoft Teams: incoming webhooks. When tasks are created,
     finished, or change status, or someone comments, a message is posted.
   • GitHub: a repository webhook calls us. Commits and pull requests that
     mention a task key (e.g. CLI-12) are linked to that task, and
     "Fixes CLI-12" in a merged pull request (or a push to the default
     branch) can mark it done.
   Webhook addresses and the GitHub secret are kept in their own table,
   never in the project document (which every member can read).
   =================================================================== */
import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { config } from './config.js';

export const EVENTS = ['created', 'done', 'status', 'comment', 'github'];
const DEFAULT_EVENTS = ['created', 'done', 'comment', 'github'];
const STATUS = { backlog: 'Backlog', todo: 'To do', doing: 'In progress', review: 'In review', done: 'Done' };
// Only post to the real Slack / Teams webhook hosts (never to arbitrary addresses)
const HOSTS = {
    slack: /^https:\/\/hooks\.slack\.com\/(services|workflows|triggers)\/[\w/-]+$/,
    teams: /^https:\/\/[a-z0-9.-]+\.(webhook\.office\.com|logic\.azure\.com|powerplatform\.com|powerautomate\.com)(:443)?\/[^\s]*$/i
};
export const validWebhook = (kind, url) => HOSTS[kind] ? HOSTS[kind].test(url) : false;
const hint = url => url ? `…${url.slice(-6)}` : '';
const taskKey = (doc, it) => `${doc.key || 'TASK'}-${it.number || ''}`;
const projectLink = (id, itemId) => `${config.appUrl}/Project_Mangment_Tool/project.html?id=${encodeURIComponent(id)}${itemId ? `&item=${encodeURIComponent(itemId)}` : ''}`;
const slackEsc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function createIntegrations(repo, { fetchImpl = fetch } = {}) {
    const get = async projectId => (await repo.integrations.get(projectId)) || { id: projectId };

    async function post(url, body) {
        const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error(`The webhook answered ${res.status}.`);
    }
    const bodies = {
        slack: ({ title, lines, link }) => ({ text: `*${slackEsc(title)}*\n${lines.map(slackEsc).join('\n')}${link ? `\n<${link}|Open in PM Ready>` : ''}` }),
        teams: ({ title, lines, link }) => ({
            type: 'message',
            attachments: [{
                contentType: 'application/vnd.microsoft.card.adaptive',
                content: {
                    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
                    body: [{ type: 'TextBlock', text: title, weight: 'Bolder', wrap: true }, ...lines.map(t => ({ type: 'TextBlock', text: t, wrap: true, spacing: 'Small' }))],
                    actions: link ? [{ type: 'Action.OpenUrl', title: 'Open in PM Ready', url: link }] : []
                }
            }]
        })
    };
    // Send to every channel that wants this kind of event; never throws
    async function notify(projectId, event, msg) {
        const cfg = await repo.integrations.get(projectId).catch(() => null);
        if (!cfg) return;
        await Promise.all(['slack', 'teams'].map(async kind => {
            const c = cfg[kind];
            if (!c?.url || !(c.events || DEFAULT_EVENTS).includes(event)) return;
            try { await post(c.url, bodies[kind](msg)); }
            catch (e) { console.warn(`[integrations] ${kind} for ${projectId}: ${e.message}`); }
        }));
    }

    // ─── After a project is saved: what changed? ───
    async function onSave(before, doc, user, projectId) {
        const old = new Map((before.items || []).filter(i => i.kind !== 'group').map(i => [i.id, i]));
        const created = [], done = [], moved = [];
        for (const it of (doc.items || []).filter(i => i.kind !== 'group')) {
            const was = old.get(it.id);
            if (!was) created.push(it);
            else if (was.status !== it.status) (it.status === 'done' ? done : moved).push([it, was.status]);
        }
        const name = doc.name, who = user?.name || 'Someone';
        const line = it => `${taskKey(doc, it)} ${it.title}`;
        const cap = list => list.length > 8 ? [...list.slice(0, 8), `…and ${list.length - 8} more`] : list;
        const one = list => list.length === 1 ? list[0].id || list[0][0].id : null;
        if (created.length) await notify(projectId, 'created', { title: `🆕 ${who} added ${created.length} task${created.length > 1 ? 's' : ''} in ${name}`, lines: cap(created.map(line)), link: projectLink(projectId, one(created)) });
        if (done.length) await notify(projectId, 'done', { title: `✅ ${who} finished ${done.length} task${done.length > 1 ? 's' : ''} in ${name}`, lines: cap(done.map(([it]) => line(it))), link: projectLink(projectId, one(done)) });
        if (moved.length) await notify(projectId, 'status', { title: `↪ ${who} moved ${moved.length} task${moved.length > 1 ? 's' : ''} in ${name}`, lines: cap(moved.map(([it, from]) => `${line(it)}: ${STATUS[from] || from} → ${STATUS[it.status] || it.status}`)), link: projectLink(projectId, one(moved)) });
    }

    async function onComment(project, item, user, text) {
        const doc = project.doc;
        await notify(project.id, 'comment', {
            title: `💬 ${user.name} commented${item ? ` on ${taskKey(doc, item)} ${item.title}` : ''} in ${project.name}`,
            lines: [text.length > 300 ? `${text.slice(0, 300)}…` : text], link: projectLink(project.id, item?.id)
        });
    }

    // ─── Settings shown to managers ───
    async function publicView(projectId) {
        const c = await get(projectId);
        const side = k => ({ connected: !!c[k]?.url, hint: hint(c[k]?.url), events: c[k]?.events || DEFAULT_EVENTS });
        return {
            events: EVENTS, slack: side('slack'), teams: side('teams'),
            github: { connected: !!c.github?.secret, secret: c.github?.secret || '', autoDone: c.github?.autoDone !== false, payloadUrl: `${config.appUrl}/api/integrations/github/${encodeURIComponent(projectId)}`, lastEventAt: c.github?.lastEventAt || null, lastEvent: c.github?.lastEvent || null }
        };
    }
    async function update(projectId, body, userId) {
        const c = await get(projectId);
        for (const kind of ['slack', 'teams']) {
            const b = body[kind];
            if (!b) continue;
            const next = { ...(c[kind] || {}) };
            if (typeof b.url === 'string') {
                const url = b.url.trim();
                if (url && !validWebhook(kind, url)) {
                    const e = new Error(kind === 'slack' ? 'That is not a Slack incoming-webhook address (it starts with https://hooks.slack.com/).' : 'That is not a Microsoft Teams webhook address (from a Teams Workflow or connector).');
                    e.status = 400; throw e;
                }
                next.url = url || null;
            }
            if (Array.isArray(b.events)) next.events = b.events.filter(e => EVENTS.includes(e));
            c[kind] = next;
        }
        if (body.github) {
            const g = { ...(c.github || {}) };
            if (body.github.connect === true && !g.secret) g.secret = randomBytes(20).toString('hex');
            if (body.github.regenerate === true) g.secret = randomBytes(20).toString('hex');
            if (body.github.connect === false) { g.secret = null; g.lastEvent = null; g.lastEventAt = null; }
            if (typeof body.github.autoDone === 'boolean') g.autoDone = body.github.autoDone;
            c.github = g;
        }
        c.updatedAt = new Date().toISOString();
        c.updatedBy = userId;
        await repo.integrations.set(projectId, c);
        return publicView(projectId);
    }
    async function test(projectId, kind, user) {
        const c = await get(projectId);
        if (!c[kind]?.url) { const e = new Error('Connect it first.'); e.status = 400; throw e; }
        const project = await repo.projects.byId(projectId);
        await post(c[kind].url, bodies[kind]({ title: `👋 PM Ready is connected to ${project?.name || 'your project'}`, lines: [`${user.name} sent this test message. Updates from this project will appear here.`], link: projectLink(projectId) }));
    }

    // ─── GitHub webhook ───
    function verify(secret, raw, signature) {
        if (!secret || !raw || !signature?.startsWith('sha256=')) return false;
        const want = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
        const got = Buffer.from(signature);
        return want.length === got.length && timingSafeEqual(want, got);
    }
    // Task keys mentioned in a text; "fixes KEY-12" also closes it
    function mentions(key, text) {
        const k = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const all = new Set(), close = new Set();
        for (const m of String(text || '').matchAll(new RegExp(`\\b${k}-(\\d+)\\b`, 'gi'))) all.add(Number(m[1]));
        for (const m of String(text || '').matchAll(new RegExp(`\\b(?:fix(?:es|ed)?|close[sd]?|resolve[sd]?)\\s*:?\\s+${k}-(\\d+)\\b`, 'gi'))) close.add(Number(m[1]));
        return { all, close };
    }

    async function github(projectId, event, raw, signature, payload) {
        const c = await repo.integrations.get(projectId).catch(() => null);
        if (!c?.github?.secret) return { status: 404, body: { error: 'not_found', message: 'GitHub is not connected to this project.' } };
        if (!verify(c.github.secret, raw, signature)) return { status: 401, body: { error: 'bad_signature', message: 'Signature does not match. Check the secret in GitHub matches the one in PM Ready.' } };
        if (event === 'ping') { await repo.integrations.set(projectId, { ...c, github: { ...c.github, lastEvent: 'ping', lastEventAt: new Date().toISOString() } }); return { status: 200, body: { ok: true, message: 'PM Ready received the ping.' } }; }

        // Turn the event into links: [{ text, close, link }]
        const refs = [];
        if (event === 'push' && Array.isArray(payload.commits)) {
            const toDefault = payload.ref === `refs/heads/${payload.repository?.default_branch || 'main'}`;
            for (const cm of payload.commits.slice(0, 50)) refs.push({ text: cm.message, closeOk: toDefault, link: { kind: 'commit', ref: String(cm.id || '').slice(0, 7), title: String(cm.message || '').split('\n')[0].slice(0, 140), url: cm.url, state: 'pushed', by: cm.author?.name || cm.author?.username || '' } });
        } else if (event === 'pull_request' && payload.pull_request) {
            const pr = payload.pull_request;
            const state = pr.merged ? 'merged' : pr.state === 'closed' ? 'closed' : 'open';
            refs.push({ text: `${pr.title}\n${pr.body || ''}\n${pr.head?.ref || ''}`, closeOk: pr.merged === true, link: { kind: 'pr', ref: `#${pr.number}`, title: String(pr.title || '').slice(0, 140), url: pr.html_url, state, by: pr.user?.login || '' } });
        } else {
            return { status: 200, body: { ok: true, ignored: event } };
        }
        refs.forEach(r => { if (!/^https:\/\/github\.com\//.test(r.link.url || '')) r.link.url = null; });

        let linked = 0, closed = [];
        // Save with the version check; retry if someone saved at the same moment
        for (let attempt = 0; attempt < 3; attempt++) {
            const project = await repo.projects.byId(projectId);
            if (!project) return { status: 404, body: { error: 'not_found', message: 'Project not found.' } };
            const doc = structuredClone(project.doc);
            const byNumber = new Map((doc.items || []).filter(i => i.kind !== 'group' && i.number).map(i => [i.number, i]));
            linked = 0; closed = [];
            const at = new Date().toISOString();
            for (const r of refs) {
                if (!r.link.url) continue;
                const { all, close } = mentions(doc.key || '', r.text);
                for (const n of all) {
                    const it = byNumber.get(n);
                    if (!it) continue;
                    it.dev = (it.dev || []).filter(d => d.url !== r.link.url);
                    it.dev.push({ ...r.link, at });
                    if (it.dev.length > 30) it.dev.splice(0, it.dev.length - 30);
                    linked++;
                    if (close.has(n) && r.closeOk && c.github.autoDone !== false && it.status !== 'done') {
                        it.status = 'done'; it.doneAt = at; if (!it.startedAt) it.startedAt = at;
                        closed.push(it);
                        (doc.activity = doc.activity || []).push({ at, text: `"${it.title}" marked done by GitHub (${r.link.kind === 'pr' ? `pull request ${r.link.ref}` : `commit ${r.link.ref}`})` });
                    }
                }
            }
            if (!linked) break;
            const ok = await repo.projects.saveDoc(projectId, { doc, name: project.name, expectedVersion: project.version, userId: null });
            if (ok) {
                const lines = refs.filter(r => r.link.url).map(r => `${r.link.kind === 'pr' ? `PR ${r.link.ref}` : `Commit ${r.link.ref}`} (${r.link.state}): ${r.link.title}`);
                notify(projectId, 'github', { title: `🐙 GitHub updated ${project.name}${closed.length ? `: ${closed.map(i => taskKey(doc, i)).join(', ')} done` : ''}`, lines: lines.slice(0, 8), link: projectLink(projectId, closed[0]?.id) }).catch(() => {});
                break;
            }
        }
        await repo.integrations.set(projectId, { ...c, github: { ...c.github, lastEvent: event, lastEventAt: new Date().toISOString() } });
        return { status: 200, body: { ok: true, linked, closed: closed.length } };
    }

    return { notify, onSave, onComment, publicView, update, test, github, verify };
}
