// Interactive widgets (classic script): draggable skill sphere, Deep Space Network panel, experience constellation.
// They register with the shared animation loop from cosmos.js when it is available and use a tiny private loop otherwise.
(function () {
  "use strict";
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---- loop adapter ----------------------------------------------------------------------------------------------
  const own = new Map(); let ownRunning = false, ownLast = 0, ownT = 0;
  function ownFrame(now) {
    const dt = Math.min(0.05, (now - ownLast) / 1000 || 0.016); ownLast = now; ownT += dt;
    own.forEach((t, k) => { if (t.active && !t.active()) return; try { t.fn(dt, ownT); } catch (e) { console.error(e); own.delete(k); } });
    requestAnimationFrame(ownFrame);
  }
  function addTask(name, fn, active) {
    if (window.Cosmos && window.Cosmos.loop) { window.Cosmos.loop.add(name, fn, active); return; }
    own.set(name, { fn, active });
    if (!ownRunning) { ownRunning = true; requestAnimationFrame((n) => { ownLast = n; requestAnimationFrame(ownFrame); }); }
  }
  function whenVisible(el, cb) {
    let vis = false; new IntersectionObserver((es) => { vis = es[0].isIntersecting; if (cb) cb(vis); }, { rootMargin: "80px" }).observe(el);
    return () => vis && !document.hidden;
  }
  function fitCanvas(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2), r = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return { w: r.width, h: r.height, dpr };
  }

  // =============================================================================================================
  // Skill sphere (2D canvas, 3D maths: no WebGL needed, so it works everywhere)
  // =============================================================================================================
  const CAT_COLORS = ["#8fcaff", "#a78bfa", "#6ee7b7", "#fbbf24", "#fb7185", "#60a5fa", "#f0abfc", "#34d399"];
  function SkillSphere(canvas) {
    const ctx = canvas.getContext("2d");
    let items = [], cats = [], filter = null, ax = 0.3, ay = 0, vx = 0, vy = reduce ? 0 : 0.25, drag = null, hover = -1, size = { w: 1, h: 1, dpr: 1 }, pointer = null;
    const active = whenVisible(canvas);
    function layout() {
      const shown = items.filter((it) => !filter || it.category === filter), n = shown.length;
      shown.forEach((it, i) => { const y = n === 1 ? 0 : 1 - (i / (n - 1)) * 2, r = Math.sqrt(Math.max(0, 1 - y * y)), th = Math.PI * (3 - Math.sqrt(5)) * i; it.t = [Math.cos(th) * r, y, Math.sin(th) * r]; it.on = true; });
      items.forEach((it) => { if (!shown.includes(it)) it.on = false; });
    }
    function setSkills(list) {
      cats = [...new Set(list.map((s) => s.category))];
      items = list.map((s, i) => ({ name: s.name, category: s.category, color: CAT_COLORS[cats.indexOf(s.category) % CAT_COLORS.length], p: [0, 0, 0], t: [0, 0, 0], a: 0, on: true, sx: 0, sy: 0, sz: 0 }));
      layout(); items.forEach((it) => { it.p = it.t.slice(); });
    }
    function setFilter(cat) { filter = cat; layout(); }
    function project(it) {
      const [x, y, z] = it.p, cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax);
      const x1 = x * cy + z * sy, z1 = -x * sy + z * cy, y1 = y * cx - z1 * sx, z2 = y * sx + z1 * cx; return [x1, y1, z2];
    }
    canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.classList.add("drag"); canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener("pointermove", (e) => {
      const r = canvas.getBoundingClientRect(); pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (drag) { vy = (e.clientX - drag.x) * 0.006; vx = -(e.clientY - drag.y) * 0.006; ay += vy; ax = clamp(ax + vx, -1.3, 1.3); drag = { x: e.clientX, y: e.clientY }; }
    });
    const end = () => { drag = null; canvas.classList.remove("drag"); };
    canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end); canvas.addEventListener("pointerleave", () => { pointer = null; hover = -1; });
    addTask("skillsphere", (dt) => {
      size = fitCanvas(canvas); const { w, h, dpr } = size, R = Math.min(w, h) * 0.38;
      if (!drag) { ay += vy * dt * (Math.abs(vy) > 0.3 ? 1 : 1); vy += ((reduce ? 0 : 0.25) - vy) * Math.min(1, dt * 0.8); vx *= Math.pow(0.05, dt); ax = clamp(ax + vx * dt, -1.3, 1.3); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      const cx = w / 2, cy = h / 2, proj = [];
      items.forEach((it, i) => {
        for (let k = 0; k < 3; k++) it.p[k] = lerp(it.p[k], it.t[k], Math.min(1, dt * 4));
        it.a = lerp(it.a, it.on ? 1 : 0, Math.min(1, dt * 5));
        if (it.a < 0.02) return;
        const [x, y, z] = project(it), persp = 1 / (1.9 - z * 0.7);
        it.sx = cx + x * R * persp * 1.9; it.sy = cy + y * R * persp * 1.9; it.sz = z; proj.push(it);
      });
      // faint guide rings + connecting threads between neighbours
      ctx.strokeStyle = "rgba(143,202,255,.07)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, R * 1.12, 0, 7); ctx.stroke();
      proj.sort((a, b) => a.sz - b.sz);
      hover = -1; let best = 1e9;
      if (pointer && !drag) proj.forEach((it, i) => { const d = Math.hypot(it.sx - pointer.x, it.sy - pointer.y); if (it.sz > -0.2 && d < 36 && d < best) { best = d; hover = i; } });
      proj.forEach((it, i) => {
        const depth = (it.sz + 1) / 2, fs = (w < 700 ? 12 : 14) + depth * (w < 700 ? 6 : 9), isH = i === hover;
        ctx.globalAlpha = clamp((0.22 + depth * 0.8) * it.a, 0, 1); ctx.font = `${isH ? 500 : 400} ${isH ? fs * 1.2 : fs}px "Inter Tight", system-ui, sans-serif`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = isH ? "#ffffff" : it.color;
        if (isH) { ctx.shadowColor = it.color; ctx.shadowBlur = 14; }
        ctx.fillText(it.name, it.sx, it.sy); ctx.shadowBlur = 0;
        if (isH) { ctx.font = '400 10px "JetBrains Mono", monospace'; ctx.globalAlpha = 0.8; ctx.fillStyle = it.color; ctx.fillText(it.category.toUpperCase(), it.sx, it.sy + fs * 0.95); }
      });
      ctx.globalAlpha = 1; canvas.style.cursor = hover >= 0 ? "pointer" : "";
    }, active);
    return { setSkills, setFilter, get categories() { return cats; } };
  }

  // =============================================================================================================
  // Deep Space Network (reports)
  // =============================================================================================================
  function signal(ctx, w, h, t, seed, amp, style) {
    ctx.clearRect(0, 0, w, h); ctx.lineWidth = style.lw; ctx.strokeStyle = style.color; ctx.shadowColor = style.color; ctx.shadowBlur = style.glow; ctx.beginPath();
    for (let x = 0; x <= w; x += style.step) {
      const u = x / w, env = Math.sin(u * Math.PI), n = Math.sin(u * 9 + t * 2.1 + seed) * 0.5 + Math.sin(u * 23 - t * 3.3 + seed * 2) * 0.28 + Math.sin(u * 61 + t * 7 + seed * 3) * 0.12 * (0.5 + 0.5 * Math.sin(t + seed));
      const y = h / 2 + n * env * amp * (h / 2.4); if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke(); ctx.shadowBlur = 0;
  }
  function renderDSN(root, reports) {
    if (!reports.length) { setKids(root, h("p", { class: "empty", style: "padding:1.6rem" }, "No transmissions have been published yet.")); return; }
    let sel = 0, boost = 1; const rowCanvases = [];
    const clock = h("span", {}), scope = h("canvas", { class: "dsn-scope", "aria-hidden": "true" });
    const detail = h("div", { class: "dsn-detail", "aria-live": "polite" });
    const rows = reports.map((r, i) => {
      const cv = h("canvas", { width: 140, height: 52, "aria-hidden": "true" }); rowCanvases.push(cv);
      return h("li", { role: "presentation" }, h("button", { type: "button", class: "dsn-row", role: "option", "aria-selected": String(i === 0), onclick: () => choose(i) },
        h("span", { class: "id mono" }, r.doc_id || "DSN-" + String(i + 1).padStart(3, "0")), h("span", { class: "ti" }, r.title), h("span", { class: "ty mono" }, (r.file_type || "doc").toUpperCase()), cv));
    });
    const list = h("ul", { class: "dsn-list", role: "listbox", "aria-label": "Transmissions" }, rows);
    setKids(root, h("div", { class: "dsn-top mono" }, h("span", {}, "Deep Space Network"), h("span", { class: "lock" }, "Signal lock"), h("span", {}, reports.length + " transmission" + (reports.length === 1 ? "" : "s")), clock), scope, h("div", { class: "dsn-body" }, list, detail));
    function choose(i) {
      sel = i; boost = 2.2; rows.forEach((li, k) => li.firstChild.setAttribute("aria-selected", String(k === i)));
      const r = reports[i], href = safeHref(r.file_url);
      setKids(detail, h("span", { class: "mono", style: "color:var(--accent)" }, "Incoming / " + (r.doc_id || "DSN-" + String(i + 1).padStart(3, "0"))), h("h3", {}, r.title),
        r.description ? h("p", {}, r.description) : null,
        h("div", { class: "dsn-meta" }, h("span", { class: "chip" }, (r.file_type || "doc").toUpperCase()), r.file_size ? h("span", { class: "chip" }, fmtBytes(r.file_size)) : null),
        href ? h("div", {}, h("a", { class: "btn btn-primary", href, download: "", rel: "noopener" }, "Downlink document ↓")) : h("p", { class: "empty" }, "No file is attached to this transmission yet."));
    }
    choose(0);
    const active = whenVisible(root);
    addTask("dsn", (dt, t) => {
      boost = lerp(boost, 1, Math.min(1, dt * 1.5));
      const a = fitCanvas(scope), sctx = scope.getContext("2d"); sctx.setTransform(a.dpr, 0, 0, a.dpr, 0, 0);
      signal(sctx, a.w, a.h, t, sel * 1.7, 0.9 * boost, { lw: 1.6, color: "#8fcaff", glow: 10, step: 3 });
      rowCanvases.forEach((cv, i) => { const c = cv.getContext("2d"); signal(c, cv.width, cv.height, t, i * 2.3, i === sel ? 1 : 0.55, { lw: 2, color: i === sel ? "#8fcaff" : "rgba(143,202,255,.5)", glow: 0, step: 4 }); });
      const d = new Date(); clock.textContent = "UTC " + d.toISOString().slice(11, 19);
    }, active);
  }

  // =============================================================================================================
  // Constellation timeline
  // =============================================================================================================
  const KIND = { work: ["Work", "#8fcaff"], internship: ["Internship", "#a78bfa"], academic: ["Academic", "#6ee7b7"], other: ["Other", "#fbbf24"] };
  const SIZE = { work: 15, internship: 12, academic: 11, other: 10 };            // visual hierarchy: work > internship > academic
  const rnd = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };   // deterministic jitter (same layout every visit)

  function renderConstellation(root, nodes, onSelect) {
    if (!nodes.length) { setKids(root, h("p", { class: "empty", style: "padding:1.6rem" }, "No experience has been published yet.")); return { select() {} }; }
    let sel = -1, built = null, edges = [];
    function layout(w, H, vertical) {
      const n = nodes.length, padX = vertical ? 0.2 : 0.1, padY = vertical ? 0.07 : 0.2;
      return nodes.map((_, i) => {
        const f = n === 1 ? 0.5 : i / (n - 1), drift = Math.sin(i * 1.15 + 0.7) * 0.6 + (rnd(i + 1) - 0.5) * 0.7;
        return vertical
          ? [w * clamp(0.5 + drift * 0.3, padX + 0.04, 1 - padX - 0.04), H * (padY + f * (1 - 2 * padY))]
          : [w * (padX + f * (1 - 2 * padX) + (rnd(i + 9) - 0.5) * 0.025), H * clamp(0.5 + drift * 0.3, padY, 1 - padY)];
      });
    }
    function build() {
      const w = root.clientWidth || 800, vertical = w < 600;
      root.style.height = vertical ? Math.max(380, nodes.length * 104) + "px" : "";
      const H = root.clientHeight || 380, pos = layout(w, H, vertical);
      const s = svg("svg", { viewBox: `0 0 ${w} ${H}`, "aria-hidden": "true" });
      // soft colour wash + background stars (a few twinkle)
      const defs = svg("defs", {}, svg("radialGradient", { id: "cg1", cx: "30%", cy: "40%", r: "70%" }, svg("stop", { offset: "0", "stop-color": "#3b86ff", "stop-opacity": ".13" }), svg("stop", { offset: "1", "stop-color": "#3b86ff", "stop-opacity": "0" })),
        svg("radialGradient", { id: "cg2", cx: "75%", cy: "65%", r: "60%" }, svg("stop", { offset: "0", "stop-color": "#a78bfa", "stop-opacity": ".10" }), svg("stop", { offset: "1", "stop-color": "#a78bfa", "stop-opacity": "0" })));
      s.appendChild(defs); s.appendChild(svg("rect", { width: w, height: H, fill: "url(#cg1)" })); s.appendChild(svg("rect", { width: w, height: H, fill: "url(#cg2)" }));
      const starN = vertical ? 46 : 80;
      for (let i = 0; i < starN; i++) s.appendChild(svg("circle", { cx: (rnd(i * 3 + 1) * w).toFixed(1), cy: (rnd(i * 3 + 2) * H).toFixed(1), r: (0.4 + rnd(i * 3 + 3) * 1.1).toFixed(2), fill: "rgba(205,222,255," + (0.18 + rnd(i + 50) * 0.4).toFixed(2) + ")", class: i % 7 === 0 ? "bg-twinkle" : "", style: i % 7 === 0 ? `animation-delay:${(-rnd(i) * 4).toFixed(1)}s` : null }));
      // faint secondary threads (skip-one links) make it a web instead of a chain
      for (let i = 0; i < nodes.length - 2; i++) s.appendChild(svg("path", { d: curve(pos[i], pos[i + 2], 0.12 * (i % 2 ? 1 : -1)), class: "thread" }));
      // main path: gently curved segments
      edges = []; for (let i = 0; i < nodes.length - 1; i++) { const e = svg("path", { d: curve(pos[i], pos[i + 1], 0.16 * (i % 2 ? -1 : 1)), class: "edge", style: `transition-delay:${i * 0.3}s` }); edges.push(e); s.appendChild(e); }
      const btns = nodes.map((n, i) => {
        const k = KIND[n.kind] || KIND.other, size = SIZE[n.kind] || SIZE.other, x = pos[i][0], y = pos[i][1];
        // label sits on the side with the most free room: above/below in the horizontal layout, left/right in the vertical one
        const side = vertical ? (x > w / 2 ? "left" : "right") : (y > H / 2 ? "up" : "down");
        return h("button", { type: "button", class: "star-node side-" + side, style: `left:${(x / w * 100).toFixed(2)}%;top:${(y / H * 100).toFixed(2)}%;--c:${k[1]};--s:${size}px;--i:${i}`, "aria-current": String(i === sel),
          "aria-label": `${n.title}, ${k[0]}${n.period ? ", " + n.period : ""}`, onclick: () => choose(i) },
          h("b", { class: "ring" }), h("i", {}), h("span", { class: "lab" }, h("strong", {}, n.title), n.period ? h("small", {}, n.period) : null));
      });
      setKids(root, s, btns); built = btns;
      edges.forEach((e) => { const L = Math.ceil(e.getTotalLength ? e.getTotalLength() : 400); e.style.setProperty("--len", L + "px"); });
      paint();
    }
    function curve(a, b, bend) { const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1]; return `M${a[0].toFixed(1)} ${a[1].toFixed(1)} Q${(mx - dy * bend).toFixed(1)} ${(my + dx * bend).toFixed(1)} ${b[0].toFixed(1)} ${b[1].toFixed(1)}`; }
    function paint() {
      if (built) built.forEach((b, k) => b.setAttribute("aria-current", String(k === sel)));
      edges.forEach((e, k) => e.classList.toggle("hot", k === sel || k === sel - 1));
    }
    function choose(i) { sel = i; paint(); onSelect(nodes[i], i); }
    build(); choose(0);
    let lastW = root.clientWidth; new ResizeObserver(() => { if (Math.abs(root.clientWidth - lastW) > 40) { lastW = root.clientWidth; build(); } }).observe(root);
    return { select: choose };
  }

  window.Widgets = { SkillSphere, renderDSN, renderConstellation, KIND };
})();
