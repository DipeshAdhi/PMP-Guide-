/* ===================================================================
   Settings → Integrations (server mode, owners and managers)
   Slack and Microsoft Teams webhooks, the GitHub webhook, and how
   Google Drive links work.
   =================================================================== */
(function () {
    const A = PMT.app;
    const { esc, toast } = PMT.ui;
    const LABEL = { created: 'New tasks', done: 'Tasks finished', status: 'Other status changes', comment: 'Comments', github: 'GitHub activity' };
    let data = null;
    const url = () => `/integrations/${encodeURIComponent(A.P.id)}`;

    const channel = (kind, name, icon, how, placeholder) => {
        const c = data[kind];
        return `<div class="int-box" data-kind="${kind}">
            <div class="int-head"><span class="int-ico" aria-hidden="true">${icon}</span><strong>${name}</strong>${c.connected ? `<span class="pill" style="color: var(--ok)">● Connected ${esc(c.hint)}</span>` : '<span class="pill">Not connected</span>'}</div>
            <p class="muted small">${how}</p>
            <div class="int-row"><label class="sr-only" for="int-${kind}">${name} webhook address</label><input class="input" id="int-${kind}" type="url" placeholder="${c.connected ? 'Paste a new address to replace it' : placeholder}" autocomplete="off">
                <button class="btn btn-primary btn-sm" data-act="intSave" data-v="${kind}">${c.connected ? 'Replace' : 'Connect'}</button>
                ${c.connected ? `<button class="btn btn-ghost btn-sm" data-act="intTest" data-v="${kind}">Send test</button><button class="btn btn-ghost btn-sm" data-act="intOff" data-v="${kind}">Disconnect</button>` : ''}</div>
            <div class="tchips" style="margin-top: 0.5rem;">${data.events.map(e => `<label class="tchip"><input type="checkbox" data-change="intEvent" data-kind="${kind}" data-v="${e}" ${c.events.includes(e) ? 'checked' : ''}><span>${LABEL[e]}</span></label>`).join('')}</div>
        </div>`;
    };

    function draw() {
        const el = document.getElementById('intCard');
        if (!el || !data) return;
        const g = data.github, key = A.P.key;
        el.innerHTML = `<h3>🔌 Integrations</h3>
            <p class="small muted" style="margin-bottom: 0.8rem;">Send project updates to your team chat, and link code to tasks. Only owners and managers see this card; webhook addresses and the GitHub secret are stored on the server, not in the project.</p>
            <div class="int-grid">
            ${channel('slack', 'Slack', '💬', 'In Slack: <b>Apps → Incoming Webhooks → Add to Slack</b>, pick a channel, then copy the Webhook URL here.', 'https://hooks.slack.com/services/…')}
            ${channel('teams', 'Microsoft Teams', '🟪', 'In Teams: on the channel, <b>⋯ → Workflows → “Post to a channel when a webhook request is received”</b>, then copy the address here.', 'https://….webhook.office.com/… or a Workflows URL')}
            <div class="int-box">
                <div class="int-head"><span class="int-ico" aria-hidden="true">🐙</span><strong>GitHub</strong>${g.connected ? `<span class="pill" style="color: var(--ok)">● On${g.lastEventAt ? ` · last ${esc(g.lastEvent)} ${new Date(g.lastEventAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : ' · waiting for GitHub'}</span>` : '<span class="pill">Not connected</span>'}</div>
                <p class="muted small">Mention a task key such as <span class="key">${esc(key)}-12</span> in a commit, branch, or pull request and it is linked to that task. Write <b>Fixes ${esc(key)}-12</b> to mark it done when the pull request is merged.</p>
                ${g.connected ? `<ol class="small int-steps">
                    <li>In GitHub, open the repository → <b>Settings → Webhooks → Add webhook</b>.</li>
                    <li>Payload URL: <code class="int-code">${esc(g.payloadUrl)}</code> <button class="btn btn-ghost btn-sm" data-act="intCopy" data-v="${esc(g.payloadUrl)}">Copy</button></li>
                    <li>Content type: <b>application/json</b></li>
                    <li>Secret: <code class="int-code">${esc(g.secret)}</code> <button class="btn btn-ghost btn-sm" data-act="intCopy" data-v="${esc(g.secret)}">Copy</button></li>
                    <li>Events: <b>Pushes</b> and <b>Pull requests</b>, then <b>Add webhook</b>.</li></ol>
                    ${/localhost|127\.0\.0\.1/.test(g.payloadUrl) ? '<p class="small" style="color: var(--warn)">⚠ This server runs on your computer, so GitHub can\'t reach it. It works once PM Ready is hosted (see deploy/README.md).</p>' : ''}
                    <div class="int-row"><label class="small check-row"><input type="checkbox" data-change="intAutoDone" ${g.autoDone ? 'checked' : ''}> <span>“Fixes ${esc(key)}-12” marks the task done</span></label>
                    <button class="btn btn-ghost btn-sm" data-act="intGh" data-v="regenerate">New secret</button><button class="btn btn-ghost btn-sm" data-act="intGh" data-v="off">Disconnect</button></div>`
                    : '<button class="btn btn-primary btn-sm" data-act="intGh" data-v="on">Connect GitHub</button>'}
            </div>
            <div class="int-box">
                <div class="int-head"><span class="int-ico" aria-hidden="true">🟩</span><strong>Google Drive</strong><span class="pill">Works with links</span></div>
                <p class="muted small">Paste any Google Drive, Docs, Sheets, or Slides link on a task (🔗 Links) or on the <a href="#files">Files</a> page. It shows with the right icon next to uploaded files, so everything for the project is in one place. Sharing stays as set in Google Drive. OneDrive, Dropbox, Figma, and Notion links work the same way.</p>
            </div></div>`;
    }

    A.loadIntegrations = async () => {
        if (!document.getElementById('intCard')) return;
        try { data = await PMAccount.api('GET', url()); draw(); }
        catch (e) { document.getElementById('intCard').innerHTML = `<h3>🔌 Integrations</h3><p class="muted small">${esc(e.userMessage || 'Could not load integrations.')}</p>`; }
    };
    async function put(body, msg) {
        try { data = await PMAccount.api('PUT', url(), body); draw(); if (msg) toast(msg, 'good'); return true; }
        catch (e) { toast(e.userMessage || e.message || 'Could not save.', 'bad'); return false; }
    }
    const NAME = { slack: 'Slack', teams: 'Microsoft Teams' };
    A.action('intSave', async el => {
        const kind = el.dataset.v, input = document.getElementById(`int-${kind}`), v = input.value.trim();
        if (!v) { toast('Paste the webhook address first.', 'warn'); input.focus(); return; }
        if (await put({ [kind]: { url: v } }, `${NAME[kind]} connected. Send a test to check it.`)) document.querySelector(`[data-act="intTest"][data-v="${kind}"]`)?.focus();
    });
    A.action('intOff', el => { if (confirm(`Disconnect ${NAME[el.dataset.v]}? Messages stop until you connect it again.`)) put({ [el.dataset.v]: { url: '' } }, `${NAME[el.dataset.v]} disconnected`); });
    A.action('intEvent', el => {
        const kind = el.dataset.kind, set = new Set(data[kind].events);
        el.checked ? set.add(el.dataset.v) : set.delete(el.dataset.v);
        put({ [kind]: { events: [...set] } });
    });
    A.action('intTest', async el => {
        el.disabled = true;
        try { await PMAccount.api('POST', `${url()}/test`, { kind: el.dataset.v }); toast(`Test message sent to ${NAME[el.dataset.v]}`, 'good'); }
        catch (e) { toast(e.userMessage || 'Could not send.', 'bad'); }
        el.disabled = false;
    });
    A.action('intGh', el => {
        const v = el.dataset.v;
        if (v === 'off' && !confirm('Disconnect GitHub? Remove the webhook in GitHub too.')) return;
        if (v === 'regenerate' && !confirm('Make a new secret? Paste it into the GitHub webhook, or GitHub deliveries will be refused.')) return;
        put({ github: v === 'on' ? { connect: true } : v === 'off' ? { connect: false } : { regenerate: true } }, v === 'on' ? 'GitHub connected. Follow the steps to add the webhook.' : v === 'off' ? 'GitHub disconnected' : 'New secret made');
    });
    A.action('intAutoDone', el => put({ github: { autoDone: el.checked } }));
    A.action('intCopy', async el => {
        try { await navigator.clipboard.writeText(el.dataset.v); toast('Copied', 'good'); }
        catch (e) { toast('Could not copy. Select the text and copy it.', 'warn'); }
    });
})();
