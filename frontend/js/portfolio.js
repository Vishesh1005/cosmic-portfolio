// Public portfolio: loads everything from the database (GET /api/portfolio), renders it with safe DOM building (no innerHTML),
// runs the launch intro and wires the interactive sections. No portfolio content is hard-coded in this file.
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
  const paras = (t) => String(t || "").split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  const initials = (n) => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
  const state = { data: null };

  // ================================================================= intro / loading sequence
  const intro = { dataDone: false, cosmosDone: false, fontsDone: false, shown: 0, started: false, finished: false };
  const fill = $("intro-fill"), count = $("intro-count"), status = $("intro-status");
  function finishIntro() {
    if (intro.finished) return; intro.finished = true;
    $("intro").classList.add("done"); document.body.classList.remove("loading");
    setTimeout(() => { $("intro").style.display = "none"; }, 1100);
  }
  function skipIntro() {
    if (window.Cosmos && window.Cosmos.skipIntro) window.Cosmos.skipIntro();
    finishIntro();
  }
  async function beginLaunch() {
    if (intro.started) return; intro.started = true;
    status.textContent = "Ignition"; count.textContent = "100"; fill.style.right = "0%";
    if (window.Cosmos && window.Cosmos.launch && !reduce) {
      setTimeout(() => { if (!intro.finished) status.textContent = "Liftoff"; }, 900);
      await withTimeout(window.Cosmos.launch(), 6000);
    } else if (window.Cosmos && window.Cosmos.skipIntro) window.Cosmos.skipIntro();
    finishIntro();
  }
  (function tick() {
    if (intro.started || intro.finished) return;
    const target = 8 + (intro.dataDone ? 42 : 0) + (intro.cosmosDone ? 36 : 0) + (intro.fontsDone ? 14 : 0);
    intro.shown += (target - intro.shown) * 0.08;
    if (target >= 100 && intro.shown > 99) intro.shown = 100;
    fill.style.right = 100 - intro.shown + "%"; count.textContent = String(Math.min(99, Math.round(intro.shown))).padStart(2, "0");
    status.textContent = !intro.dataDone ? "Fetching mission data" : !intro.cosmosDone ? "Building the scene" : "Final checks";
    if (intro.shown >= 99.5) setTimeout(beginLaunch, 200); else requestAnimationFrame(tick);
  })();
  // never trap a visitor behind a slow CDN or font
  setTimeout(() => { intro.cosmosDone = intro.fontsDone = true; }, 9000);   // data is awaited separately (the API may be waking up)
  $("skip-intro").addEventListener("click", () => { intro.dataDone = true; }, { once: true });
  $("skip-intro").addEventListener("click", skipIntro);
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && !intro.finished) skipIntro(); });
  (document.fonts && document.fonts.ready ? withTimeout(document.fonts.ready, 3500) : Promise.resolve()).then(() => { intro.fontsDone = true; });
  withTimeout(window.cosmosReady, 8000).then((c) => { intro.cosmosDone = true; if (c && c.setLaunchReady) c.setLaunchReady(); });

  // ================================================================= navigation chrome
  const header = $("site-header"), menuBtn = $("menu-btn"), nav = $("site-nav");
  const onScroll = () => { header.classList.toggle("solid", window.scrollY > 40); document.documentElement.style.setProperty("--fade", String(Math.max(0, 1 - window.scrollY / (window.innerHeight * 0.9)).toFixed(2))); };
  window.addEventListener("scroll", onScroll, { passive: true }); onScroll();
  menuBtn.addEventListener("click", () => { const o = nav.classList.toggle("open"); menuBtn.setAttribute("aria-expanded", String(o)); });
  nav.addEventListener("click", (e) => { if (e.target.closest("a")) { nav.classList.remove("open"); menuBtn.setAttribute("aria-expanded", "false"); } });
  const secObs = new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) nav.querySelectorAll("a").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === "#" + en.target.id)); }), { rootMargin: "-40% 0px -55% 0px" });
  document.querySelectorAll("main > section[id]").forEach((s) => secObs.observe(s));
  const revealObs = new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) { en.target.classList.add("in"); revealObs.unobserve(en.target); } }), { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
  const observeReveals = () => document.querySelectorAll(".reveal:not(.in)").forEach((el) => revealObs.observe(el));
  observeReveals();

  // ================================================================= rendering
  function renderHero(p) {
    document.title = [p.name, p.headline].filter(Boolean).join(" | ") || "Portfolio";
    const meta = document.querySelector('meta[name="description"]'); if (meta && p.tagline) meta.setAttribute("content", p.tagline.slice(0, 160));
    $("brand").textContent = p.name || "Portfolio"; $("intro-name").textContent = p.name || "Portfolio";
    setKids($("hero-eyebrow"), p.open_to_work ? [h("span", { class: "dot" }), "Open to work"] : null, p.location ? h("span", {}, (p.open_to_work ? "· " : "") + p.location) : null);
    const words = String(p.name || "").split(/\s+/).filter(Boolean);
    setKids($("hero-name"), words.map((w, i) => h("span", { class: "w" }, h("span", { style: "--i:" + i }, w))));
    $("hero-name").setAttribute("aria-label", p.name || "");
    $("hero-headline").textContent = p.headline || ""; $("hero-tag").textContent = p.tagline || "";
    const resume = safeHref(p.resume_url);
    setKids($("hero-cta"), h("a", { class: "btn btn-primary", href: "#projects" }, "View projects"), h("a", { class: "btn", href: "#contact" }, "Get in touch"),
      resume ? h("a", { class: "btn", href: resume, download: "", rel: "noopener" }, "Resume ↓") : null);
    $("footer-text").textContent = "© " + new Date().getFullYear() + " " + (p.name || "");
  }

  function renderAbout(d) {
    const p = d.profile, av = safeHref(p.avatar_url), body = paras(p.about);
    setKids($("avatar-wrap"), h("div", { class: "orbit" }, h("i")), h("div", { class: "orbit o2" }, h("i")), h("div", { class: "orbit o3" }),
      av ? h("img", { class: "avatar", src: av, alt: "Portrait of " + (p.name || "the owner"), loading: "lazy" }) : h("div", { class: "avatar", "aria-hidden": "true" }, initials(p.name)));
    const facts = h("dl", { class: "facts" },
      p.location ? h("div", {}, h("dt", { class: "mono" }, "Base"), h("dd", {}, p.location)) : null,
      p.email ? h("div", {}, h("dt", { class: "mono" }, "Email"), h("dd", {}, h("a", { href: "mailto:" + p.email }, p.email))) : null,
      h("div", {}, h("dt", { class: "mono" }, "Status"), h("dd", {}, p.open_to_work ? "Open to opportunities" : "Currently not available")));
    const edu = d.education.length ? [h("span", { class: "sub-label mono" }, "Education"), h("ul", { class: "edu-list" }, d.education.map((e) => h("li", {}, h("b", {}, e.institution), e.degree ? h("span", {}, e.degree) : null, e.period ? h("small", {}, " " + e.period) : null, e.description ? h("div", { style: "color:var(--fg-faint);font-size:.92rem" }, e.description) : null)))] : null;
    const interests = p.interests && p.interests.length ? [h("span", { class: "sub-label mono" }, "Areas of interest"), h("div", { class: "chips" }, p.interests.map((i) => h("span", { class: "chip" }, i)))] : null;
    const links = d.links.filter((l) => safeHref(l.url));
    setKids($("about-copy"), body.length ? body.map((t, i) => h("p", { class: i === 0 ? "lead" : "" }, t)) : h("p", { class: "empty" }, "Nothing here yet."), facts, edu, interests,
      links.length ? h("div", { class: "social" }, links.map((l) => h("a", { class: "btn", href: safeHref(l.url), target: "_blank", rel: "noopener noreferrer" }, l.label + " ↗"))) : null);
  }

  function renderProject(p) {
    const img = safeHref(p.image_url), repo = safeHref(p.repo_url), demo = safeHref(p.demo_url);
    const kv = (label, text) => (text ? h("div", { class: "kv" }, h("b", {}, label), h("p", {}, text)) : null);
    setKids($("project-detail"),
      h("div", {}, h("span", { class: "label mono" }, "Mission file"), h("h3", {}, p.title, p.featured ? h("span", { class: "badge-featured" }, "FEATURED") : null), p.summary ? h("p", { style: "color:var(--fg-soft)" }, p.summary) : null,
        kv("Problem", p.problem), kv("Solution", p.solution), kv("My contribution", p.contribution)),
      h("div", {}, img ? h("img", { class: "shot", src: img, alt: "Screenshot of " + p.title, loading: "lazy" }) : null,
        p.tech.length ? h("div", { class: "kv", style: "margin-top:0" }, h("b", {}, "Technologies"), h("div", { class: "chips" }, p.tech.map((t) => h("span", { class: "chip" }, t)))) : null,
        p.features.length ? h("div", { class: "kv" }, h("b", {}, "Key features"), h("ul", {}, p.features.map((f) => h("li", {}, f)))) : null,
        repo || demo ? h("div", { class: "link-row" }, repo ? h("a", { class: "btn", href: repo, target: "_blank", rel: "noopener noreferrer" }, "GitHub ↗") : null, demo ? h("a", { class: "btn btn-primary", href: demo, target: "_blank", rel: "noopener noreferrer" }, "Live demo ↗") : null) : null));
  }

  function renderProjects(d) {
    if (!d.projects.length) { $("planet-stage").hidden = true; setKids($("project-detail"), h("p", { class: "empty" }, "No projects have been published yet.")); return; }
    withTimeout(window.planetsReady, 8000).then((Planets) => {
      if (!Planets) { $("planet-stage").hidden = true; renderProject(d.projects[0]); return; }
      Planets.mount({ projects: d.projects, onSelect: (p) => renderProject(p) }).catch((e) => { console.error(e); renderProject(d.projects[0]); });
    });
  }

  function renderExperience(d) {
    const nodes = d.experience.map((e) => ({ title: e.organization, role: e.role, period: e.period, description: e.description, kind: e.kind || "work" }))
      .concat(d.education.map((e) => ({ title: e.institution, role: e.degree, period: e.period, description: e.description, kind: "academic" })));
    const show = (n) => {
      const k = (window.Widgets.KIND[n.kind] || window.Widgets.KIND.other);
      setKids($("node-detail"), h("div", { class: "dsn-meta" }, h("span", { class: "chip", style: "border-color:" + k[1] }, k[0]), n.period ? h("span", { class: "chip" }, n.period) : null),
        h("h3", {}, n.title), n.role ? h("p", { style: "color:var(--accent);margin-bottom:.6rem" }, n.role) : null, n.description ? h("p", {}, n.description) : null);
    };
    window.Widgets.renderConstellation($("constellation"), nodes, show);
    if (!nodes.length) $("node-detail").hidden = true;
    setKids($("research"), d.research.length ? [h("span", { class: "sub-label mono" }, "Research log"), h("ul", {}, d.research.map((r) => {
      const href = safeHref(r.url);
      return h("li", {}, href ? h("a", { href, target: "_blank", rel: "noopener noreferrer" }, h("b", {}, r.title)) : h("b", {}, r.title),
        h("small", {}, [r.venue, r.year, r.status].filter(Boolean).join(" · ")), r.description ? h("p", { style: "color:var(--fg-soft);margin-top:.4rem" }, r.description) : null);
    }))] : null);
  }

  function renderSkills(d) {
    const sec = $("skills"), cats = [...new Set(d.skills.map((s) => s.category))];
    if (!d.skills.length) { setKids($("sphere-wrap"), h("p", { class: "empty", style: "padding:2rem" }, "No skills have been published yet.")); return; }
    const sphere = window.Widgets.SkillSphere($("sphere")); sphere.setSkills(d.skills);
    const chips = d.skills.map((s) => h("li", {}, h("span", { class: "chip", "data-cat": s.category }, s.name)));
    setKids($("skill-chips"), chips);
    const btns = ["All"].concat(cats).map((c, i) => h("button", { type: "button", "aria-pressed": String(i === 0), onclick: () => {
      btns.forEach((b, k) => b.setAttribute("aria-pressed", String(k === i))); sphere.setFilter(i === 0 ? null : c);
      $("skill-chips").querySelectorAll(".chip").forEach((el) => { el.parentNode.hidden = i !== 0 && el.dataset.cat !== c; });
    } }, c));
    setKids($("skill-filters"), btns);
    const mq = window.matchMedia("(max-width: 600px)"), set = () => sec.classList.toggle("sphere-off", mq.matches || !$("sphere").getContext);
    set(); (mq.addEventListener ? mq.addEventListener("change", set) : mq.addListener(set));
  }

  function renderContact(d) {
    const p = d.profile, resume = safeHref(p.resume_url), gh = d.links.find((l) => /github/i.test(l.label)), li = d.links.find((l) => /linkedin/i.test(l.label));
    const others = d.links.filter((l) => l !== gh && l !== li && safeHref(l.url));
    const ext = (l) => h("a", { class: "btn", href: safeHref(l.url), target: "_blank", rel: "noopener noreferrer" }, l.label + " ↗");
    setKids($("contact-info"), p.email ? h("a", { class: "big", href: "mailto:" + p.email }, p.email) : null, h("p", {}, p.open_to_work ? "I am open to internships, collaborations and full-time roles. Send a message and I will reply as soon as I can." : "Send a message and I will get back to you."),
      h("div", { class: "social" }, gh && safeHref(gh.url) ? ext(gh) : null, li && safeHref(li.url) ? ext(li) : null, others.map(ext), resume ? h("a", { class: "btn btn-primary", href: resume, download: "", rel: "noopener" }, "Download resume ↓") : null));
  }

  // ================================================================= contact form
  (function contactForm() {
    const form = $("contact-form"), msg = $("contact-msg"), btn = $("contact-send");
    const fieldErr = (name, text) => { const slot = $("c-" + name + "-err"); if (!slot) return; slot.textContent = text || ""; slot.closest(".field").classList.toggle("invalid", !!text); };
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault(); ["name", "email", "subject", "message"].forEach((n) => fieldErr(n, "")); msg.replaceChildren();
      const v = { name: form.name.value.trim(), email: form.email.value.trim(), subject: form.subject.value.trim(), message: form.message.value.trim(), website: form.website.value };
      let bad = false;
      if (v.name.length < 2) { fieldErr("name", "Please enter your name (at least 2 characters)."); bad = true; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) { fieldErr("email", "Please enter a valid email address."); bad = true; }
      if (v.message.length < 10) { fieldErr("message", "Your message needs at least 10 characters."); bad = true; }
      if (bad) { const f = form.querySelector(".field.invalid input, .field.invalid textarea"); if (f) f.focus(); return; }
      btn.disabled = true; btn.textContent = "Transmitting…";
      try { await api.post("/api/contact", v); form.reset(); msg.replaceChildren(h("div", { class: "alert ok" }, "Message received. Thank you, I will reply soon.")); }
      catch (e) {
        (e.fields || []).forEach((f) => fieldErr(f.field, f.message.replace(/^Value error, /, "")));
        msg.replaceChildren(h("div", { class: "alert error", role: "alert" }, e.status === 429 ? e.message : e.fields && e.fields.length ? "Please check the highlighted fields." : e.message));
      } finally { btn.disabled = false; btn.textContent = "Transmit message"; }
    });
  })();

  // ================================================================= boot
  async function fetchWithWake() {
    // A free Render service sleeps when idle and needs up to about a minute to wake: retry instead of failing at once.
    let note = null;
    for (let attempt = 0; attempt < 14; attempt++) {
      try { const d = await api.get("/api/portfolio"); if (note) note.remove(); return d; }
      catch (e) {
        if (e.status && e.status < 500) throw e;                       // a real answer (4xx): do not retry
        if (attempt === 13) throw e;
        if (!note) { note = h("div", { class: "wake-note mono", role: "status" }, "Waking the server… free hosting sleeps when idle. This can take up to a minute."); document.body.appendChild(note); }
        status.textContent = "Waking the server"; intro.dataDone = false;
        await new Promise((r) => setTimeout(r, Math.min(2000 + attempt * 800, 6000)));
      }
    }
  }
  async function load() {
    try {
      const d = await fetchWithWake(); state.data = d;
      renderHero(d.profile); renderAbout(d); renderProjects(d); window.Widgets.renderDSN($("dsn"), d.reports || []); renderExperience(d); renderSkills(d); renderContact(d);
      observeReveals(); intro.dataDone = true;
    } catch (e) {
      console.error(e); intro.dataDone = true;
      document.querySelector("main").prepend(h("div", { class: "load-error panel", role: "alert" }, h("h2", { style: "font-size:1.8rem" }, "Signal lost"), h("p", {}, "The portfolio could not be loaded: " + e.message),
        h("button", { class: "btn btn-primary", type: "button", onclick: () => location.reload() }, "Try again")));
    }
  }
  load();
})();
