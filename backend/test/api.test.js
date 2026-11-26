// End-to-end API tests:  npm test  (in-memory database)
//                         npm run test:mongo  (real MongoDB, throwaway database pm_ready_test)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_DRIVER = process.env.TEST_DB_DRIVER || 'memory';
process.env.DB_NAME = 'pm_ready_test';
// Tests never send real email, whatever backend/.env says
process.env.SMTP_HOST = '';
process.env.APP_URL = 'http://localhost:4000';
process.env.SUPER_ADMIN_EMAIL = 'boss@pmready.test';
process.env.ADMIN_EMAILS = '';
process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
const { config } = await import('../src/config.js');
const { openDatabase } = await import('../src/db/index.js');
const { createApp } = await import('../src/server.js');

let server, base, db, mailer, app;
before(async () => {
    if (config.dbDriver === 'mongo') await dropTestDb();
    db = await openDatabase(config);
    app = createApp(db, { fetch: fakeGoogle });
    mailer = app.locals.mailer;
    server = app.listen(0);
    await new Promise(r => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
    server.close();
    await db.close();
    if (config.dbDriver === 'mongo') await dropTestDb();
});
async function dropTestDb() {
    const { MongoClient } = await import('mongodb');
    const c = await MongoClient.connect(config.mongoUri);
    await c.db('pm_ready_test').dropDatabase();
    await c.close();
}

// A tiny client that keeps its own cookie, like one browser
function client() {
    let cookie = '';
    return async (method, path, body, headers = {}) => {
        const res = await fetch(base + path, {
            method,
            headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), Origin: base, ...headers },
            body: body !== undefined ? JSON.stringify(body) : undefined
        });
        const set = res.headers.get('set-cookie');
        if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
        const text = await res.text();
        return { status: res.status, body: text ? JSON.parse(text) : null };
    };
}

// Stand-in for Google's servers: the profile it returns is set by each test
let googleProfile = null;
const hookPosts = [];
async function fakeGoogle(url, opts = {}) {
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (url === 'https://oauth2.googleapis.com/token') {
        const form = new URLSearchParams(opts.body);
        return form.get('code') === 'good-code' && form.get('code_verifier') ? json({ access_token: 'at-123' }) : json({ error: 'invalid_grant' }, 400);
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') return opts.headers?.Authorization === 'Bearer at-123' ? json(googleProfile) : json({}, 401);
    // Slack / Teams webhooks: record what was posted
    if (/^https:\/\/hooks\.slack\.com\/|webhook\.office\.com\//.test(url)) { hookPosts.push({ url, body: JSON.parse(opts.body) }); return new Response('ok'); }
    return new Response('', { status: 404 });
}
// Runs the Google sign-in like a browser: start → (Google) → callback. Returns the session cookie and where it landed.
async function googleSignIn({ tamperState = false, code = 'good-code', next } = {}) {
    const start = await fetch(`${base}/api/auth/google/start${next ? `?next=${encodeURIComponent(next)}` : ''}`, { redirect: 'manual' });
    const to = new URL(start.headers.get('location'));
    const state = to.searchParams.get('state');
    const oauthCookie = start.headers.get('set-cookie').split(';')[0];
    const cb = await fetch(`${base}/api/auth/google/callback?code=${code}&state=${tamperState ? 'x' + state : state}`, { redirect: 'manual', headers: { Cookie: oauthCookie } });
    const session = (cb.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).find(c => c.startsWith('pmr_session=') && c !== 'pmr_session=');
    return { googleUrl: to, landed: cb.headers.get('location'), session };
}
const asCookie = cookie => (path) => fetch(base + path, { headers: { Cookie: cookie } }).then(r => r.json());

// The token in the newest email of a kind sent to someone
function mailTo(to, kind) {
    const m = [...mailer.outbox].reverse().find(x => x.to === to && (!kind || x.kind === kind));
    assert.ok(m, `no ${kind || ''} email to ${to}`);
    return { ...m, token: new URL(m.link).searchParams.get(kind?.startsWith('invite') ? 'invite' : 'token') };
}
const confirm = (c, email) => c('POST', '/api/auth/verify', { token: mailTo(email, 'verify').token });

const doc = (name, id) => ({ id, name, description: 'Test', method: { mode: 'single', key: 'scrum' }, template: 'blank', items: [{ id: 'i1', kind: 'item', status: 'done' }, { id: 'i2', kind: 'item', status: 'todo' }], members: [{ id: 'm1', name: 'Ana', email: 'ana@test.dev' }], settings: {} });

const ana = client(), ben = client(), cara = client(), boss = client(), anon = client();
let projectId, companyId;

test('health and signed-out state', async () => {
    assert.equal((await anon('GET', '/api/health')).body.ok, true);
    assert.equal((await anon('GET', '/api/auth/me')).body.user, null);
    assert.equal((await anon('GET', '/api/projects')).status, 401);
});

test('register: personal and company accounts', async () => {
    const a = await ana('POST', '/api/auth/register', { name: 'Ana', email: 'Ana@Test.dev', password: 'password-1', accountType: 'personal' });
    assert.equal(a.status, 201);
    assert.equal(a.body.user.email, 'ana@test.dev');
    assert.equal(a.body.user.platformRole, 'user');
    const b = await ben('POST', '/api/auth/register', { name: 'Ben', email: 'ben@acme.dev', password: 'password-2', accountType: 'company', companyName: 'Acme Ltd' });
    assert.equal(b.status, 201);
    assert.equal(b.body.companies[0].role, 'owner');
    companyId = b.body.companies[0].id;
    assert.equal((await anon('POST', '/api/auth/register', { name: 'X', email: 'ana@test.dev', password: 'password-1' })).status, 409);
    assert.equal((await anon('POST', '/api/auth/register', { name: 'X', email: 'x@test.dev', password: 'short' })).body.error, 'weak_password');
    assert.equal(a.body.user.passwordHash, undefined);
    assert.equal(a.body.user.emailVerified, false);
    // Confirmation emails went out; the links confirm the addresses
    assert.equal((await confirm(anon, 'ana@test.dev')).status, 200);
    assert.equal((await confirm(anon, 'ben@acme.dev')).status, 200);
    assert.equal((await ana('GET', '/api/auth/me')).body.user.emailVerified, true);
    assert.equal((await confirm(anon, 'ana@test.dev')).status, 400); // used once only
});

test('sign in, wrong password, sign out', async () => {
    const c = client();
    assert.equal((await c('POST', '/api/auth/login', { email: 'ana@test.dev', password: 'wrong-pass' })).status, 401);
    assert.equal((await c('POST', '/api/auth/login', { email: 'ana@test.dev', password: 'password-1' })).status, 200);
    assert.equal((await c('GET', '/api/auth/me')).body.user.name, 'Ana');
    await c('POST', '/api/auth/logout', {});
    assert.equal((await c('GET', '/api/auth/me')).body.user, null);
});

test('blocks cross-site and non-JSON writes', async () => {
    assert.equal((await ana('POST', '/api/projects', { doc: doc('X') }, { Origin: 'https://evil.example' })).status, 403);
    const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=a&password=b' });
    assert.equal(res.status, 415);
});

test('create, list, open, save with version check', async () => {
    const c = await ana('POST', '/api/projects', { doc: doc('Ana project', 'p_local123') });
    assert.equal(c.status, 201);
    projectId = c.body.id;
    assert.equal(projectId, 'p_local123');
    const list = await ana('GET', '/api/projects');
    assert.equal(list.body.projects.length, 1);
    assert.deepEqual([list.body.projects[0].total, list.body.projects[0].done, list.body.projects[0].role], [2, 1, 'owner']);
    const g = await ana('GET', `/api/projects/${projectId}`);
    assert.equal(g.body.version, 1);
    const d = g.body.doc;
    d.name = 'Renamed';
    const s = await ana('PUT', `/api/projects/${projectId}`, { doc: d, version: 1 });
    assert.equal(s.body.version, 2);
    const stale = await ana('PUT', `/api/projects/${projectId}`, { doc: d, version: 1 });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'conflict');
    assert.equal((await ana('POST', '/api/projects', { doc: doc('Dup', 'p_local123') })).status, 409);
    assert.equal((await ana('POST', '/api/projects', { doc: { name: 'bad' } })).status, 400);
});

test('others cannot see a project until added', async () => {
    assert.equal((await ben('GET', `/api/projects/${projectId}`)).status, 404);
    assert.equal((await ben('GET', '/api/projects')).body.projects.length, 0);
});

test('viewer can read but not edit', async () => {
    const add = await ana('POST', `/api/projects/${projectId}/access`, { email: 'ben@acme.dev', role: 'viewer' });
    assert.equal(add.status, 201);
    assert.equal(add.body.pending, false);
    // Existing account: a "you were added" email with a link to the project
    const m = mailTo('ben@acme.dev', 'addedProject');
    assert.match(m.subject, /Renamed/);
    assert.match(m.link, new RegExp(`project.html\\?id=${projectId}`));
    const g = await ben('GET', `/api/projects/${projectId}`);
    assert.equal(g.body.role, 'viewer');
    assert.equal((await ben('PUT', `/api/projects/${projectId}`, { doc: g.body.doc, version: g.body.version })).status, 403);
    assert.equal((await ben('POST', `/api/projects/${projectId}/access`, { email: 'z@z.dev', role: 'member' })).status, 403);
    assert.equal((await ben('DELETE', `/api/projects/${projectId}`)).status, 403);
});

test('adding by email before sign-up: invitation email, access starts when they register from it', async () => {
    const add = await ana('POST', `/api/projects/${projectId}/access`, { email: 'cara@test.dev', role: 'member', memberId: 'm9' });
    assert.equal(add.body.pending, true);
    assert.equal(add.body.emailed, true);
    const invite = mailTo('cara@test.dev', 'inviteProject');
    assert.match(invite.subject, /Ana invited you/);
    // The sign-up page can show what the invitation is for
    const info = await anon('GET', `/api/auth/invite/${invite.token}`);
    assert.deepEqual([info.body.email, info.body.type, info.body.role], ['cara@test.dev', 'project', 'member']);
    assert.equal((await anon('POST', '/api/auth/register', { name: 'X', email: 'other@test.dev', password: 'password-9', invite: invite.token })).body.error, 'invite_email');
    // Resend makes a fresh link
    const pendingRow = add.body.people.find(p => p.email === 'cara@test.dev');
    assert.equal((await ana('POST', `/api/projects/${projectId}/access/${pendingRow.id}/resend`, {})).status, 200);
    const r = await cara('POST', '/api/auth/register', { name: 'Cara', email: 'cara@test.dev', password: 'password-3', invite: mailTo('cara@test.dev', 'inviteProject').token });
    assert.equal(r.body.claimed.projects, 1);
    assert.equal(r.body.user.emailVerified, true);
    const g = await cara('GET', `/api/projects/${projectId}`);
    assert.equal(g.body.role, 'member');
    assert.equal((await cara('PUT', `/api/projects/${projectId}`, { doc: g.body.doc, version: g.body.version })).status, 200);
    // A manager can't hand out "owner"
    assert.equal((await ana('POST', `/api/projects/${projectId}/access`, { email: 'q@q.dev', role: 'owner' })).status, 400);
});

test('registering someone else\'s email does not grab their invitation', async () => {
    await ana('POST', `/api/projects/${projectId}/access`, { email: 'dan@test.dev', role: 'member' });
    const squat = client();
    const r = await squat('POST', '/api/auth/register', { name: 'Not Dan', email: 'dan@test.dev', password: 'password-5' });
    assert.equal(r.body.claimed.projects, 0);
    // The account is told an invitation is waiting for the email confirmation
    assert.deepEqual((await squat('GET', '/api/auth/me')).body.waiting, { companies: 0, projects: 1 });
    assert.equal((await squat('GET', `/api/projects/${projectId}`)).status, 404);
    // Adding an unconfirmed account keeps it pending too
    const again = await ana('GET', `/api/projects/${projectId}/access`);
    assert.equal(again.body.people.find(p => p.email === 'dan@test.dev').status, 'pending');
    // Once the real owner of the address confirms it, access opens
    await confirm(anon, 'dan@test.dev');
    assert.equal((await squat('GET', `/api/projects/${projectId}`)).body.role, 'member');
});

test('forgot and reset password by email', async () => {
    assert.equal((await anon('POST', '/api/auth/forgot', { email: 'nobody@test.dev' })).status, 200);
    assert.equal((await anon('POST', '/api/auth/forgot', { email: 'ana@test.dev' })).status, 200);
    const { token } = mailTo('ana@test.dev', 'reset');
    assert.equal((await anon('POST', '/api/auth/reset', { token, password: 'short' })).body.error, 'weak_password');
    assert.equal((await anon('POST', '/api/auth/reset', { token, password: 'brand-new-pass' })).status, 200);
    assert.equal((await ana('GET', '/api/auth/me')).body.user, null); // signed out everywhere
    assert.equal((await ana('POST', '/api/auth/login', { email: 'ana@test.dev', password: 'brand-new-pass' })).status, 200);
    assert.equal((await anon('POST', '/api/auth/reset', { token, password: 'again-new-pass' })).status, 400);
});

test('company projects: company admins get manager access', async () => {
    const c = await ben('POST', '/api/projects', { doc: doc('Acme rollout'), companyId });
    assert.equal(c.status, 201);
    assert.equal((await ana('POST', '/api/projects', { doc: doc('Sneaky'), companyId })).status, 404);
    assert.equal((await ana('GET', `/api/projects/${c.body.id}`)).status, 404);
    // Shared with someone outside the company: they see it, with the company's name
    await ben('POST', `/api/projects/${c.body.id}/access`, { email: 'ana@test.dev', role: 'viewer' });
    const shared = (await ana('GET', '/api/projects')).body.projects.find(p => p.id === c.body.id);
    assert.deepEqual([shared.role, shared.companyName], ['viewer', 'Acme Ltd']);
    assert.equal((await ben('POST', `/api/companies/${companyId}/members`, { email: 'ana@test.dev', role: 'admin' })).status, 201);
    assert.match(mailTo('ana@test.dev', 'addedCompany').subject, /Acme Ltd/);
    // Staff without an account get an invitation email
    const inv = await ben('POST', `/api/companies/${companyId}/members`, { email: 'new.hire@acme.dev', role: 'member' });
    assert.deepEqual([inv.body.pending, inv.body.emailed], [true, true]);
    assert.match(mailTo('new.hire@acme.dev', 'inviteCompany').subject, /join Acme Ltd/);
    const g = await ana('GET', `/api/projects/${c.body.id}`);
    assert.equal(g.body.role, 'manager');
    assert.equal(g.body.companyName, 'Acme Ltd');
    const list = await ana('GET', '/api/projects');
    assert.equal(list.body.projects.length, 2);
    const comp = await ana('GET', `/api/companies/${companyId}`);
    assert.equal(comp.body.members.length, 3);
    assert.equal(comp.body.projects.length, 1);
    // One user, many companies; one project, many people
    assert.equal((await ana('POST', '/api/companies', { name: 'Ana Studio' })).status, 201);
    assert.equal((await ana('GET', '/api/companies')).body.companies.length, 2);
});

test('course progress syncs and counts finished modules', async () => {
    const data = { read: { 1: true, 2: true }, tried: { 1: true, 2: true }, check: { 1: 2, 2: 1 }, junk: 'x' };
    const p = await cara('PUT', '/api/me/course', { data });
    assert.equal(p.body.modulesDone, 1);
    assert.equal(p.body.data.junk, undefined);
    assert.equal((await cara('GET', '/api/me/course')).body.data.read[2], true);
});

const isoIn = n => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('team lock, commenter role, comments, attachments', async () => {
    // Ana's project gets a task for Cara, a milestone and a target end date
    const g = (await ana('GET', `/api/projects/${projectId}`)).body;
    const d = g.doc;
    d.members.push({ id: 'mc', name: 'Cara', email: 'cara@test.dev' });
    d.key = 'ANA';
    d.items.push({ id: 't1', kind: 'item', number: 7, title: 'Write spec', status: 'todo', assigneeId: 'mc', dueDate: isoIn(1) });
    d.milestones = [{ id: 'ms1', name: 'Beta', targetDate: isoIn(2), itemIds: ['t1'] }];
    d.endDate = isoIn(5);
    let v = (await ana('PUT', `/api/projects/${projectId}`, { doc: d, version: g.version })).body.version;

    // Members can edit work but not the (locked) team
    const c = (await cara('GET', `/api/projects/${projectId}`)).body;
    c.doc.members.push({ id: 'mx', name: 'Sneaky', email: 'x@test.dev' });
    assert.equal((await cara('PUT', `/api/projects/${projectId}`, { doc: c.doc, version: c.version })).body.error, 'team_locked');
    c.doc.members.pop();
    c.doc.items.find(i => i.id === 't1').title = 'Write the spec';
    assert.equal((await cara('PUT', `/api/projects/${projectId}`, { doc: c.doc, version: c.version })).status, 200);

    // Viewer can't comment; as Commenter, Ben can
    assert.equal((await ben('POST', `/api/projects/${projectId}/comments`, { itemId: 't1', text: 'Hi' })).status, 403);
    const benRow = (await ana('GET', `/api/projects/${projectId}/access`)).body.people.find(p => p.email === 'ben@acme.dev');
    assert.equal((await ana('PATCH', `/api/projects/${projectId}/access/${benRow.id}`, { role: 'commenter' })).status, 200);
    const posted = await ben('POST', `/api/projects/${projectId}/comments`, { itemId: 't1', text: 'Can we add the API section?' });
    assert.equal(posted.status, 201);
    assert.match(mailTo('cara@test.dev', 'comment').subject, /Ben commented on ANA-7/);
    assert.equal((await ben('POST', `/api/projects/${projectId}/comments`, { text: 'Project-wide note' })).status, 201);
    const list = (await cara('GET', `/api/projects/${projectId}/comments?itemId=t1`)).body;
    assert.equal(list.comments.length, 1);
    assert.equal(list.comments[0].author.name, 'Ben');
    assert.deepEqual((await cara('GET', `/api/projects/${projectId}/comments?counts=1`)).body.counts, { t1: 1, _project: 1 });
    assert.equal((await ben('PATCH', `/api/projects/${projectId}/comments/${posted.body.comment.id}`, { text: 'Edited' })).status, 200);
    assert.equal((await cara('DELETE', `/api/projects/${projectId}/comments/${posted.body.comment.id}`)).status, 403);
    assert.equal((await ana('DELETE', `/api/projects/${projectId}/comments/${posted.body.comment.id}`)).status, 200);
    // Commenters still can't change the project
    assert.equal((await ben('PUT', `/api/projects/${projectId}`, { doc: d, version: v })).status, 403);

    // Attachments
    const upload = (who, body, headers = {}) => fetch(`${base}/api/projects/${projectId}/files?itemId=t1&name=${encodeURIComponent('spec <draft>.html')}`, {
        method: 'POST', body, headers: { 'Content-Type': 'text/html', Origin: base, 'X-PM-Upload': '1', Cookie: who, ...headers }
    });
    const cookieOf = async cl => { const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(cl) }); return r.headers.get('set-cookie').split(';')[0]; };
    const caraCookie = await cookieOf({ email: 'cara@test.dev', password: 'password-3' });
    const benCookie = await cookieOf({ email: 'ben@acme.dev', password: 'password-2' });
    assert.equal((await upload(benCookie, '<b>x</b>')).status, 403);
    assert.equal((await upload(caraCookie, '<b>x</b>', { 'X-PM-Upload': '' })).status, 400);
    const up = await upload(caraCookie, '<script>alert(1)</script>');
    assert.equal(up.status, 201);
    const file = (await up.json()).file;
    assert.equal(file.name, 'spec <draft>.html');
    const dl = await fetch(`${base}/api/projects/${projectId}/files/${file.id}?inline=1`, { headers: { Cookie: benCookie } });
    assert.equal(dl.status, 200);
    // HTML is never served as a page
    assert.equal(dl.headers.get('content-type'), 'application/octet-stream');
    assert.match(dl.headers.get('content-disposition'), /^attachment;/);
    assert.equal(await dl.text(), '<script>alert(1)</script>');
    assert.equal((await fetch(`${base}/api/projects/${projectId}/files/${file.id}`)).status, 401);
    assert.equal((await fetch(`${base}/api/projects/${projectId}/files/${file.id}`, { method: 'DELETE', headers: { Cookie: caraCookie, Origin: base } })).status, 200);
});

test('@mentions: only project people, emailed, listed for them, and resolvable', async () => {
    const people = (await ana('GET', `/api/projects/${projectId}/comments?people=1`)).body.people.map(p => p.email);
    assert.ok(people.includes('cara@test.dev') && people.includes('ben@acme.dev'));
    const before = mailer.outbox.length;
    const c = await ana('POST', `/api/projects/${projectId}/comments`, { itemId: 't1', text: '@Cara can you check this? @Outsider too', mentions: ['cara@test.dev', 'outsider@evil.example'] });
    assert.deepEqual(c.body.comment.mentions, ['cara@test.dev']);           // outsiders are dropped
    const sent = mailer.outbox.slice(before);
    assert.ok(sent.some(m => m.to === 'cara@test.dev' && m.kind === 'mention' && /Ana mentioned you on ANA-7/.test(m.subject)));
    assert.ok(!sent.some(m => m.to === 'outsider@evil.example'));
    assert.equal(sent.filter(m => m.to === 'cara@test.dev').length, 1);    // mentioned assignee gets one email, not two
    // Cara's 🔔: one unresolved mention
    const counts = (await cara('GET', `/api/projects/${projectId}/comments?counts=1`)).body;
    assert.equal(counts.mine.t1, 1);
    assert.equal((await cara('GET', `/api/projects/${projectId}/comments?mentions=1`)).body.comments.length, 1);
    // Resolve → gone from the list, shows who resolved it
    const r = await cara('PATCH', `/api/projects/${projectId}/comments/${c.body.comment.id}`, { resolved: true });
    assert.deepEqual([r.body.resolved, r.body.resolvedBy], [true, 'Cara']);
    assert.equal((await cara('GET', `/api/projects/${projectId}/comments?mentions=1`)).body.comments.length, 0);
    const listed = (await ana('GET', `/api/projects/${projectId}/comments?itemId=t1`)).body.comments.find(x => x.id === c.body.comment.id);
    assert.deepEqual([listed.resolved, listed.resolvedBy], [true, 'Cara']);
    // Viewers can't resolve
    const gv = (await ana('GET', `/api/projects/${projectId}/access`)).body.people.find(p => p.email === 'ben@acme.dev');
    await ana('PATCH', `/api/projects/${projectId}/access/${gv.id}`, { role: 'viewer' });
    assert.equal((await ben('PATCH', `/api/projects/${projectId}/comments/${c.body.comment.id}`, { resolved: false })).status, 403);
});

test('due-date reminders: once per date, to the assignee and to managers', async () => {
    // Two people Responsible for the task: both get reminders
    const g = (await ana('GET', `/api/projects/${projectId}`)).body;
    g.doc.members.push({ id: 'ma', name: 'Ana', email: 'ana@test.dev' });
    g.doc.items.find(i => i.id === 't1').raci = { mc: 'R', ma: 'R' };
    await ana('PUT', `/api/projects/${projectId}`, { doc: g.doc, version: g.version });
    const r = app.locals.reminders;
    const before = mailer.outbox.length;
    const sent = await r.runOnce(isoIn(0));
    assert.ok(sent >= 3);
    const mails = mailer.outbox.slice(before);
    assert.ok(mails.some(m => m.to === 'cara@test.dev' && /Due tomorrow: ANA-7 Write the spec/.test(m.subject)));
    assert.ok(mails.some(m => m.to === 'ana@test.dev' && /Due tomorrow: ANA-7 Write the spec/.test(m.subject)));
    assert.ok(mails.some(m => m.to === 'ana@test.dev' && /Due in 2 days: Beta/.test(m.subject)));
    assert.ok(mails.some(m => m.to === 'ana@test.dev' && /Due in 5 days: Renamed/.test(m.subject)));
    assert.equal(await r.runOnce(isoIn(0)), 0);   // nothing twice
    // On the day: "due today"
    await r.runOnce(isoIn(1));
    assert.ok(mailer.outbox.some(m => m.to === 'cara@test.dev' && /^Due today: ANA-7/.test(m.subject)));
});

test('admin dashboard numbers', async () => {
    assert.equal((await ana('GET', '/api/admin/stats')).status, 403);
    const r = await boss('POST', '/api/auth/register', { name: 'Boss', email: 'boss@pmready.test', password: 'password-4' });
    // Admin only after the address is confirmed
    assert.equal(r.body.user.platformRole, 'user');
    await confirm(anon, 'boss@pmready.test');
    const s = (await boss('GET', '/api/admin/stats')).body;
    assert.equal(s.users, 5);
    assert.equal(s.unverified, 0);
    assert.ok(s.emailsLast30Days >= 10);
    assert.equal(s.companies, 2);
    assert.equal(s.projects, 2);
    assert.equal(s.courseLearners, 1);
    assert.equal(s.projectUsers, 4);
    assert.equal(s.both, 1);
    assert.equal(s.signupsLast30Days.at(-1).count, 5);
    const u = (await boss('GET', '/api/admin/users?q=cara')).body;
    assert.equal(u.total, 1);
    assert.equal(u.users[0].courseModulesDone, 1);
    assert.equal((await boss('GET', '/api/admin/projects')).body.total, 2);
    assert.equal((await boss('GET', '/api/admin/companies')).body.total, 2);
    assert.ok((await boss('GET', '/api/admin/audit')).body.events.length > 5);
    // Everything about one user
    const detail = (await boss('GET', `/api/admin/users/${u.users[0].id}`)).body;
    assert.equal(detail.user.email, 'cara@test.dev');
    assert.equal(detail.projects[0].role, 'member');
    assert.equal(detail.course.modulesDone, 1);
    assert.ok(detail.sessions.length >= 1);
    assert.ok(detail.emails.some(e => e.kind === 'inviteProject'));
    const log = (await boss('GET', '/api/admin/emails')).body;
    assert.ok(log.total >= 10);
    assert.equal(JSON.stringify(log).includes('token'), false); // no links stored
    // Disabling an account signs it out
    const cid = u.users[0].id;
    await boss('PATCH', `/api/admin/users/${cid}`, { disabled: true });
    assert.equal((await cara('GET', '/api/auth/me')).body.user, null);
});

test('main admin: the only one who adds or removes admins', async () => {
    const me = (await boss('GET', '/api/auth/me')).body.user;
    assert.equal(me.superAdmin, true);
    const anaId = (await boss('GET', '/api/admin/users?q=ana')).body.users[0].id;
    const benId = (await boss('GET', '/api/admin/users?q=ben')).body.users[0].id;
    assert.equal((await boss('PATCH', `/api/admin/users/${anaId}`, { platformRole: 'admin' })).status, 200);
    // Ana is an admin now, but can't make admins, change the main admin, or touch another admin
    assert.equal((await ana('GET', '/api/admin/stats')).status, 200);
    assert.equal((await ana('PATCH', `/api/admin/users/${benId}`, { platformRole: 'admin' })).status, 403);
    assert.equal((await ana('PATCH', `/api/admin/users/${me.id}`, { disabled: true })).status, 403);
    assert.equal((await boss('PATCH', `/api/admin/users/${anaId}`, { platformRole: 'user' })).status, 200);
    assert.equal((await ana('GET', '/api/admin/stats')).status, 403);
});

test('profile picture: upload, show to signed-in people, remove', async () => {
    // A 1×1 PNG
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    assert.equal((await ana('PUT', '/api/auth/me/avatar', { image: 'data:image/png;base64,' + Buffer.from('<svg/>').toString('base64') })).status, 400);
    const up = await ana('PUT', '/api/auth/me/avatar', { image: png });
    assert.match(up.body.user.avatarUrl, /^\/api\/users\/u_\w+\/avatar\?v=\d+$/);
    const res = await fetch(base + up.body.user.avatarUrl, { headers: { Cookie: (await ben('GET', '/api/auth/me')) && '' } });
    assert.equal(res.status, 401); // not for signed-out visitors
    const access = await ben('GET', `/api/companies/${companyId}`);
    assert.ok(access.body.members.find(m => m.email === 'ana@test.dev').avatarUrl);
    assert.equal((await ana('DELETE', '/api/auth/me/avatar')).body.user.avatarUrl, null);
});

test('sign in with Google: new account, invitations open, existing accounts link', async () => {
    assert.equal((await anon('GET', '/api/auth/providers')).body.google, true);
    // Ana invites someone who will sign up with Google
    await ana('POST', `/api/projects/${projectId}/access`, { email: 'gina@gmail.test', role: 'viewer' });
    googleProfile = { sub: 'g-1001', email: 'Gina@gmail.test', email_verified: true, name: 'Gina Google' };
    const g = await googleSignIn({ next: '/account/index.html' });
    assert.equal(g.googleUrl.host, 'accounts.google.com');
    assert.equal(g.googleUrl.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(g.landed, '/account/index.html');
    const me = await asCookie(g.session)('/api/auth/me');
    assert.deepEqual([me.user.email, me.user.emailVerified, me.user.google, me.user.hasPassword], ['gina@gmail.test', true, true, false]);
    const projects = await asCookie(g.session)('/api/projects');
    assert.equal(projects.projects.find(p => p.id === projectId).role, 'viewer');
    // Same Google account again → same user, no duplicate
    const again = await googleSignIn();
    assert.equal((await asCookie(again.session)('/api/auth/me')).user.id, me.user.id);
    // Existing password account with the same email gets Google linked
    googleProfile = { sub: 'g-2002', email: 'ben@acme.dev', email_verified: true, name: 'Ben' };
    const b = await googleSignIn();
    assert.equal((await asCookie(b.session)('/api/auth/me')).user.email, 'ben@acme.dev');
    // Refused: tampered state, bad code, unverified Google email
    assert.match((await googleSignIn({ tamperState: true })).landed, /error=google_expired/);
    assert.match((await googleSignIn({ code: 'bad' })).landed, /error=google_failed/);
    googleProfile = { sub: 'g-3003', email: 'x@gmail.test', email_verified: false };
    assert.match((await googleSignIn()).landed, /error=google_unverified/);
    // A "next" pointing to another site is ignored
    googleProfile = { sub: 'g-1001', email: 'gina@gmail.test', email_verified: true, name: 'Gina Google' };
    assert.equal((await googleSignIn({ next: 'https://evil.example/' })).landed, '/Project_Mangment_Tool/index.html');
});

test('dashboards: course engagement, company storage and staff progress, project and personal usage', async () => {
    // Ana (Acme admin) studies: each newly completed step becomes an engagement event
    await ana('PUT', '/api/me/course', { data: { read: { 1: true }, tried: {}, check: {} } });
    await ana('PUT', '/api/me/course', { data: { read: { 1: true, 2: true }, tried: { 1: true }, check: { 1: 3 } } });
    const c = (await boss('GET', '/api/admin/course')).body;
    assert.equal(c.modules.length, 8);
    assert.ok(c.totals.learners >= 2);
    assert.ok(c.totals.active7 >= 1);
    assert.equal(c.daily.length, 30);
    assert.ok(c.daily.at(-1).steps >= 4);                       // read 1, read 2, tried 1, passed 1
    assert.ok(c.funnel[0].passed >= 2 && c.funnel[0].avgScore >= 2);
    const anaRow = c.learners.find(l => l.email === 'ana@test.dev');
    assert.deepEqual([anaRow.modulesDone, anaRow.steps, anaRow.percent, anaRow.current], [1, 4, 17, 2]);
    assert.equal((await ana('GET', '/api/admin/course')).status, 403);
    // Company dashboard: owners/admins only; includes staff course progress
    assert.equal((await outsiderDashboard()).status, 404);
    const d = (await ben('GET', `/api/companies/${companyId}/dashboard`)).body;
    assert.equal(d.company.name, 'Acme Ltd');
    assert.ok(d.seats.active >= 2);
    assert.equal(d.course.find(x => x.email === 'ana@test.dev').steps, 4);
    assert.ok(d.course.find(x => x.email === 'ana@test.dev').stepsLast30 >= 4);
    assert.ok(Array.isArray(d.projects) && 'bytes' in d.storage);
    // Project usage: managers and owners only
    const proj = (await ben('GET', '/api/projects')).body.projects.find(p => p.companyId === companyId);
    const u = (await ben('GET', `/api/projects/${proj.id}/usage`)).body;
    assert.deepEqual(Object.keys(u.storage), ['bytes', 'files', 'byPerson']);
    // Personal usage
    const mine = (await ana('GET', '/api/me/usage')).body;
    assert.ok(Array.isArray(mine.projects) && typeof mine.totalBytes === 'number');
    assert.ok((await boss('GET', '/api/admin/projects')).body.projects.every(p => typeof p.bytes === 'number'));
});
const outsiderDashboard = async () => {
    // Someone outside the company can't see its dashboard
    const outsider = client();
    await outsider('POST', '/api/auth/register', { name: 'Out', email: 'out@test.dev', password: 'password-7' });
    return outsider('GET', `/api/companies/${companyId}/dashboard`);
};

test('integrations: Slack and Teams messages, GitHub links commits and closes tasks', async () => {
    const { createHmac } = await import('node:crypto');
    const d = { ...doc('Hooks', 'p_hooks1'), key: 'HK', items: [{ id: 'h1', kind: 'item', status: 'todo', number: 1, title: 'Login page' }, { id: 'h2', kind: 'item', status: 'todo', number: 2, title: 'Signup' }] };
    assert.equal((await ana('POST', '/api/projects', { doc: d })).status, 201);
    // Only managers see settings; bad addresses are refused
    assert.equal((await anon('GET', '/api/integrations/p_hooks1')).status, 401);
    assert.equal((await ana('PUT', '/api/integrations/p_hooks1', { slack: { url: 'https://evil.example/hook' } })).status, 400);
    const set = await ana('PUT', '/api/integrations/p_hooks1', { slack: { url: 'https://hooks.slack.com/services/T1/B2/abc123' }, teams: { url: 'https://acme.webhook.office.com/webhookb2/xyz' }, github: { connect: true } });
    assert.equal(set.status, 200);
    assert.equal(set.body.slack.connected, true);
    assert.equal(set.body.slack.hint, '…abc123');
    assert.ok(!JSON.stringify(set.body).includes('services/T1'), 'full webhook address is never sent back');
    const secret = set.body.github.secret;
    assert.match(secret, /^[0-9a-f]{40}$/);
    // Test message
    assert.equal((await ana('POST', '/api/integrations/p_hooks1/test', { kind: 'slack' })).status, 200);
    assert.match(hookPosts.at(-1).body.text, /connected to Hooks/);
    // Finishing a task posts to both channels
    hookPosts.length = 0;
    const cur = await ana('GET', '/api/projects/p_hooks1');
    const next = structuredClone(cur.body.doc); next.items[0].status = 'done';
    assert.equal((await ana('PUT', '/api/projects/p_hooks1', { doc: next, version: cur.body.version })).status, 200);
    await new Promise(r => setTimeout(r, 50));
    assert.ok(hookPosts.some(p => p.url.includes('slack') && /finished 1 task/.test(p.body.text) && /HK-1 Login page/.test(p.body.text)));
    assert.ok(hookPosts.some(p => p.url.includes('office') && p.body.attachments[0].contentType.includes('adaptive')));
    // GitHub: wrong signature refused; a merged PR with "Fixes HK-2" links and closes it
    const gh = (event, payload, sig) => fetch(`${base}/api/integrations/github/p_hooks1`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GitHub-Event': event, 'X-Hub-Signature-256': sig ?? `sha256=${createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex')}` }, body: JSON.stringify(payload) });
    assert.equal((await gh('ping', { zen: 'hi' }, 'sha256=00')).status, 401);
    assert.equal((await gh('ping', { zen: 'hi' })).status, 200);
    const pr = { action: 'closed', pull_request: { number: 7, title: 'Signup form', body: 'Fixes HK-2', html_url: 'https://github.com/acme/app/pull/7', merged: true, state: 'closed', head: { ref: 'hk-2-signup' }, user: { login: 'ana' } } };
    const r = await gh('pull_request', pr);
    assert.deepEqual(await r.json(), { ok: true, linked: 1, closed: 1 });
    const after = (await ana('GET', '/api/projects/p_hooks1')).body.doc.items.find(i => i.id === 'h2');
    assert.equal(after.status, 'done');
    assert.equal(after.dev[0].url, 'https://github.com/acme/app/pull/7');
    assert.equal(after.dev[0].state, 'merged');
});

test('owner deletes; project disappears for everyone', async () => {
    assert.equal((await ana('DELETE', `/api/projects/${projectId}`)).status, 200);
    assert.equal((await ana('GET', `/api/projects/${projectId}`)).status, 404);
    assert.equal((await ben('GET', `/api/projects/${projectId}`)).status, 404);
});

test('backend source is not served as a web page', async () => {
    assert.equal((await fetch(base + '/backend/src/config.js')).status, 404);
    assert.equal((await fetch(base + '/backend/.env.example')).status, 404);
});
