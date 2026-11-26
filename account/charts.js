/* Small chart helpers for the admin and company dashboards (plain HTML + CSS, no library).
   window.PMCharts:
     columns({ data: [{ label, value, tip }], max, color, height, axisEvery })  → vertical bars over time/categories
     funnel({ rows: [{ label, values: [n, n, n] }], series: [{ name, color }], max }) → grouped horizontal bars
     progress(percent, { label })                                                → one progress bar
     bytes(n)                                                                    → "1.2 MB"
   Bars carry data-tip; one tooltip follows the pointer (and keyboard focus). */
(function () {
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    // Reference palette: categorical slots 1–3 (validated CVD-safe as a set)
    const SERIES = ['#2a78d6', '#eb6834', '#1baf7a'];

    // A "nice" top for the axis: 1, 2, 5 × 10^n
    function niceMax(v) {
        if (v <= 0) return 1;
        const p = Math.pow(10, Math.floor(Math.log10(v)));
        return [1, 2, 5, 10].map(m => m * p).find(n => n >= v);
    }

    // integer: counts (no "2.5 learners"); a given max is used as-is (e.g. a score out of 3)
    function columns({ data, max, color = SERIES[0], height = 160, axisEvery = 1, label = 'Chart', integer = true }) {
        const top = max != null ? max : niceMax(Math.max(0, ...data.map(d => d.value)));
        const ticks = [0, top / 2, top].filter(t => !integer || Number.isInteger(t));
        return `<div class="pc-cols" role="img" aria-label="${esc(label)}" style="--h:${height}px">
            <div class="pc-grid">${ticks.slice().reverse().map(t => `<div><span>${Number.isInteger(t) ? t : t.toFixed(1)}</span></div>`).join('')}</div>
            <div class="pc-bars">${data.map(d => `<div class="pc-col" tabindex="0" data-tip="${esc(d.tip ?? `${d.label}: ${d.value}`)}">
                <i style="height:${top ? d.value / top * 100 : 0}%;background:${color}"></i></div>`).join('')}</div>
            <div class="pc-x">${data.map((d, i) => { const last = data.length - 1;
                // Every n-th label, plus the last one, skipping a label that would crowd the last
                const show = i === last || (i % axisEvery === 0 && last - i >= Math.ceil(axisEvery / 2));
                return `<span>${show ? esc(d.label) : ''}</span>`; }).join('')}</div>
        </div>`;
    }

    function funnel({ rows, series, max }) {
        const top = Math.max(1, max ?? Math.max(0, ...rows.flatMap(r => r.values)));
        return `<div class="pc-legend">${series.map((s, i) => `<span><i style="background:${s.color || SERIES[i]}"></i>${esc(s.name)}</span>`).join('')}</div>
            <div class="pc-funnel">${rows.map(r => `<div class="pc-frow">
                <div class="pc-flabel">${esc(r.label)}</div>
                <div class="pc-fbars">${r.values.map((v, i) => `<div class="pc-fbar" tabindex="0" data-tip="${esc(`${r.label} · ${series[i].name}: ${v}`)}">
                    <i style="width:${v / top * 100}%;background:${series[i].color || SERIES[i]}"></i><span>${v}</span></div>`).join('')}</div>
            </div>`).join('')}</div>`;
    }

    const progress = (percent, { label } = {}) => `<div class="pc-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" ${label ? `aria-label="${esc(label)}"` : ''}>
        <div class="pc-prog-bar"><i style="width:${Math.max(0, Math.min(100, percent))}%"></i></div><span>${percent}%</span></div>`;

    const bytes = n => !n ? '0 B' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;

    // One shared tooltip
    let tip;
    function show(el, x, y) {
        if (!tip) { tip = document.createElement('div'); tip.className = 'pc-tip'; tip.setAttribute('role', 'tooltip'); document.body.appendChild(tip); }
        tip.textContent = el.dataset.tip;
        tip.hidden = false;
        const r = tip.getBoundingClientRect();
        tip.style.left = `${Math.min(window.innerWidth - r.width - 8, Math.max(8, x - r.width / 2))}px`;
        tip.style.top = `${Math.max(8, y - r.height - 12)}px`;
    }
    const hide = () => { if (tip) tip.hidden = true; };
    document.addEventListener('pointermove', e => { const el = e.target.closest?.('[data-tip]'); if (el) show(el, e.clientX, e.clientY); else hide(); });
    document.addEventListener('focusin', e => { const el = e.target.closest?.('[data-tip]'); if (el) { const r = el.getBoundingClientRect(); show(el, r.left + r.width / 2, r.top); } });
    document.addEventListener('focusout', hide);
    document.addEventListener('scroll', hide, true);

    window.PMCharts = { columns, funnel, progress, bytes, SERIES };
})();
