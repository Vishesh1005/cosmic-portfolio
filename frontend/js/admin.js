(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const AUTH = { auth: true };

  // ---- what each content type looks like (drives both the table and the edit form) -------------------
  const F = {
    text: (key, label, extra) => Object.assign({ key, label, type: "text" }, extra),
    area: (key, label, extra) => Object.assign({ key, label, type: "textarea" }, extra),
    url: (key, label, extra) => Object.assign({ key, label, type: "url" }, extra),
    list: (key, label, extra) => Object.assign({ key, label, type: "list" }, extra),
    bool: (key, label, extra) => Object.assign({ key, label, type: "bool" }, extra),
    select: (key, label, options, extra) => Object.assign({ key, label, type: "select", options }, extra),
    number: (key, label, extra) => Object.assign({ key, label, type: "number" }, extra),
    image: (key, label, extra) => Object.assign({ key, label, type: "image" }, extra),   // URL + upload + live preview
    file: (key, label, extra) => Object.assign({ key, label, type: "file" }, extra),     // URL + document upload
  };
  const ENTITIES = [
    { key: "projects", label: "Projects", one: "project", title: "title", sub: "slug", fields: [
      F.text("title", "Title", { required: true, max: 160 }), F.text("slug", "Slug (used in links)", { required: true, hint: "lowercase letters, digits and hyphens", auto: "title" }),
      F.text("summary", "Short description", { max: 500 }), F.area("problem", "Problem statement"), F.area("solution", "Solution"), F.area("contribution", "My contribution"),
      F.list("tech", "Technologies", { hint: "one per line" }), F.list("features", "Key features", { hint: "one per line" }),
      F.image("image_url", "Screenshot"), F.url("repo_url", "GitHub repository URL"), F.url("demo_url", "Live demo URL"), F.text("planet_color", "Planet colour", { hint: "optional, like #3b86ff. Leave empty for an automatic colour", max: 20 }), F.bool("featured", "Featured project (gets rings)") ], thumb: "image_url" },
    { key: "skills", label: "Skills", one: "skill", title: "name", sub: "category", fields: [F.text("name", "Skill", { required: true, max: 80 }), F.text("category", "Category", { required: true, max: 80, hint: "for example Languages, Frameworks, Tools" })] },
    { key: "education", label: "Education", one: "education entry", title: "institution", sub: "degree", fields: [F.text("institution", "Institution", { required: true }), F.text("degree", "Degree / programme"), F.text("period", "Period", { hint: "for example 2023 - 2026" }), F.area("description", "Details")] },
    { key: "experience", label: "Experience", one: "experience entry", title: "organization", sub: "role", fields: [F.text("organization", "Organisation", { required: true }), F.text("role", "Role"), F.select("kind", "Type", [["work", "Work"], ["internship", "Internship"], ["academic", "Academic"], ["other", "Other"]]), F.text("period", "Period"), F.area("description", "Details")] },
    { key: "research", label: "Research", one: "research entry", title: "title", sub: "venue", fields: [F.text("title", "Title", { required: true }), F.text("venue", "Venue / institution"), F.text("year", "Year"), F.text("status", "Status", { hint: "published, in review, in progress…" }), F.url("url", "Link"), F.area("description", "Summary")] },
    { key: "reports", label: "Reports", one: "report", title: "title", sub: "doc_id", fields: [F.text("title", "Title", { required: true, max: 200 }), F.text("doc_id", "Document ID", { hint: "for example DSN-001 (shown in the Deep Space Network panel)", max: 40 }),
      F.area("description", "Description"), F.file("file_url", "Document (PDF, DOCX...)"), F.text("file_type", "File type", { hint: "filled automatically after an upload", max: 20 }), F.number("file_size", "File size in bytes", { hint: "filled automatically after an upload" })] },
    { key: "links", label: "Social links", one: "link", title: "label", sub: "url", fields: [F.text("label", "Label", { required: true, hint: "GitHub, LinkedIn…" }), F.url("url", "URL", { required: true })] },
  ];
  const PROFILE_FIELDS = [F.text("name", "Full name", { max: 120 }), F.text("headline", "Headline"), F.area("tagline", "Tagline (one or two sentences)"), F.area("about", "About me", { hint: "blank line = new paragraph", rows: 8 }),
    F.text("location", "Location"), F.text("email", "Public contact email"), F.list("interests", "Areas of interest", { hint: "one per line" }), F.image("avatar_url", "Profile picture", { hint: "shown in a circle with orbit rings" }), F.bool("open_to_work", "Show the “open to work” badge")];

  const state = { tab: "dashboard", summary: null };

  // ---- toasts / confirm ------------------------------------------------------------------------------
  function toast(msg, kind) {
    const t = h("div", { class: "toast " + (kind || "ok") }, msg); $("toasts").appendChild(t);
    setTimeout(() => t.remove(), kind === "err" ? 7000 : 3500);
  }
  function confirmDialog(text) {
    return new Promise((resolve) => {
      const d = $("confirm-dialog"); $("confirm-text").textContent = text;
      const done = (v) => { d.close(); $("confirm-yes").onclick = $("confirm-no").onclick = null; resolve(v); };
      $("confirm-yes").onclick = () => done(true); $("confirm-no").onclick = () => done(false);
      d.addEventListener("cancel", () => resolve(false), { once: true });
      d.showModal(); $("confirm-no").focus();
    });
  }
  const msgOf = (e) => (e && e.message) || "Something went wrong.";

  // ---- auth ----------------------------------------------------------------------------------------------
  function showLogin(message) {
    api.token.clear(); $("app-view").hidden = true; $("login-view").hidden = false;
    $("login-msg").replaceChildren(message ? h("div", { class: "alert error" }, message) : "");
  }
  async function showApp() {
    $("login-view").hidden = true; $("app-view").hidden = false;
    try { const me = await api.get("/api/auth/me", AUTH); $("who").textContent = "Signed in as " + me.username; }
    catch (e) { return showLogin("Your session has expired. Please sign in again."); }
    buildNav(); go(state.tab);
  }
  $("login-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = ev.target, btn = $("login-btn");
    if (!f.username.value.trim() || !f.password.value) return $("login-msg").replaceChildren(h("div", { class: "alert error" }, "Enter your username and password."));
    btn.disabled = true; btn.textContent = "Signing in…";
    try {
      const r = await api.post("/api/auth/login", { username: f.username.value.trim(), password: f.password.value });
      api.token.set(r.access_token); f.password.value = ""; showApp();
    } catch (e) { $("login-msg").replaceChildren(h("div", { class: "alert error" }, e.status === 401 ? "Invalid username or password." : msgOf(e))); }
    finally { btn.disabled = false; btn.textContent = "Sign in"; }
  });
  $("logout-btn").addEventListener("click", () => showLogin("You have been signed out."));
  window.addEventListener("portfolio:unauthorized", () => showLogin("Your session has expired. Please sign in again."));

  // ---- navigation ------------------------------------------------------------------------------------------
  const TABS = [{ key: "dashboard", label: "Overview" }, { key: "profile", label: "Profile" }, ...ENTITIES.map((e) => ({ key: e.key, label: e.label })),
    { key: "resume", label: "Resume" }, { key: "messages", label: "Messages" }];
  function buildNav() {
    $("side-nav").replaceChildren(...TABS.map((t) => h("button", { type: "button", "data-tab": t.key, onclick: () => go(t.key) }, h("span", {}, t.label), h("span", { class: "count", id: "cnt-" + t.key }))));
  }
  function go(tab) {
    state.tab = tab;
    document.querySelectorAll("#side-nav button").forEach((b) => { if (b.dataset.tab === tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    const panel = $("panel"); panel.replaceChildren(h("div", { class: "skeleton" }));
    const ent = ENTITIES.find((e) => e.key === tab);
    const job = tab === "dashboard" ? renderDashboard : tab === "profile" ? renderProfile : tab === "messages" ? renderMessages : tab === "resume" ? renderResume : () => renderEntity(ent);
    job().catch((e) => panel.replaceChildren(h("div", { class: "alert error", role: "alert" }, msgOf(e), " ", h("button", { class: "btn btn-sm", type: "button", onclick: () => go(tab) }, "Retry"))));
    $("admin-main").focus({ preventScroll: true });
  }

  // ---- dashboard -----------------------------------------------------------------------------------------------
  async function renderDashboard() {
    const d = await api.get("/api/admin/dashboard", AUTH);
    const stat = (n, l) => h("div", { class: "card stat" }, h("b", {}, String(n)), h("span", {}, l));
    setKids($("panel"), 
      h("h1", {}, "Mission overview"), h("p", { class: "sub" }, "Changes saved here appear on the public portfolio immediately. No rebuild or redeploy is needed."),
      h("div", { class: "stats" }, stat(d.projects.total, "projects (" + d.projects.published + " published)"), stat(d.skills, "skills"), stat(d.education + d.experience, "education + experience"),
        stat(d.research, "research entries"), stat(d.reports, "reports"), stat(d.links, "social links"), stat(d.unread_messages, "unread messages")),
      h("h2", { style: "font-size:1.2rem" }, "Recent changes"),
      d.recent_changes.length ? h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["When", "Who", "What", "Item"].map((x) => h("th", { scope: "col" }, x)))),
        h("tbody", {}, d.recent_changes.map((c) => h("tr", {}, h("td", {}, new Date(c.at).toLocaleString()), h("td", {}, c.actor), h("td", {}, c.action + " " + c.entity), h("td", {}, c.detail)))))) : h("div", { class: "empty" }, "No changes recorded yet."));
    const c = $("cnt-messages"); if (c) c.textContent = d.unread_messages ? String(d.unread_messages) : "";
    ENTITIES.forEach((e) => { const el = $("cnt-" + e.key); if (el) el.textContent = e.key === "projects" ? d.projects.total : e.key === "skills" ? d.skills : e.key === "education" ? d.education : e.key === "experience" ? d.experience : e.key === "research" ? d.research : e.key === "reports" ? d.reports : d.links; });
  }

  // ---- form builder (shared by profile + entity dialogs) ------------------------------------------------------------
  function buildFields(fields, values) {
    return fields.map((f) => {
      const id = "f-" + f.key, v = values[f.key];
      let input;
      if (f.type === "textarea") input = h("textarea", { id, name: f.key, rows: f.rows || 4, maxlength: f.max }, v || "");
      else if (f.type === "list") input = h("textarea", { id, name: f.key, rows: 4 }, (v || []).join("\n"));
      else if (f.type === "select") { input = h("select", { id, name: f.key }, f.options.map(([val, lab]) => h("option", { value: val }, lab))); input.value = v || f.options[0][0]; }
      else if (f.type === "number") { input = h("input", { id, name: f.key, type: "number", min: 0 }); input.value = v || 0; }
      else if (f.type === "image" || f.type === "file") return uploadField(f, id, v);
      else if (f.type === "bool") { input = h("input", { id, name: f.key, type: "checkbox" }); input.checked = !!v; return h("div", { class: "field checkline" }, input, h("label", { for: id }, f.label)); }
      else { input = h("input", { id, name: f.key, type: f.type === "url" ? "url" : "text", maxlength: f.max || (f.type === "url" ? 500 : 300) }); input.value = v || ""; }
      if (f.required) input.setAttribute("required", "");
      if (f.hint) input.setAttribute("aria-describedby", id + "-hint");
      return h("div", { class: "field" }, h("label", { for: id }, f.label, f.required ? " *" : ""), input, f.hint ? h("span", { class: "hint", id: id + "-hint" }, f.hint) : null, h("div", { class: "field-error", id: id + "-err" }));
    });
  }
  // URL input + file picker + (for images) a live preview. Uploading fills the URL; documents also fill type and size.
  function uploadField(f, id, value) {
    const isImg = f.type === "image", input = h("input", { id, name: f.key, type: "text", maxlength: 500, placeholder: isImg ? "/uploads/images/... or https://..." : "/uploads/documents/... or https://..." });
    input.value = value || "";
    const preview = isImg ? h("img", { class: "preview", alt: "Preview", hidden: true }) : null, note = h("span", { class: "hint", id: id + "-up" }, "");
    const sync = () => { if (!preview) return; const src = safeHref(input.value); preview.hidden = !src; if (src) preview.src = src; };
    preview && (preview.onerror = () => { preview.hidden = true; });
    input.addEventListener("input", sync); sync();
    const picker = h("input", { type: "file", accept: isImg ? ".png,.jpg,.jpeg,.webp,.gif,image/*" : ".pdf,.docx,.doc,.pptx,.xlsx,.txt,.md,.csv", class: "sr-only", tabindex: "-1" });
    const btn = h("button", { type: "button", class: "btn btn-sm", onclick: () => picker.click() }, isImg ? "Upload image" : "Upload file");
    picker.addEventListener("change", async () => {
      const file = picker.files[0]; if (!file) return; btn.disabled = true; note.textContent = "Uploading " + file.name + "…";
      try {
        const r = await api.upload(file, isImg ? "image" : "document"); input.value = r.url; sync(); note.textContent = "Uploaded: " + r.original_name + " (" + Math.round(r.size / 1024) + " KB)";
        if (!isImg) { const form = input.closest("form"), t = form && form.querySelector("[name=file_type]"), z = form && form.querySelector("[name=file_size]"); if (t) t.value = r.file_type; if (z) z.value = r.size; }
        toast("File uploaded.");
      } catch (e) { note.textContent = ""; toast(msgOf(e), "err"); } finally { btn.disabled = false; picker.value = ""; }
    });
    return h("div", { class: "field" }, h("label", { for: id }, f.label, f.required ? " *" : ""), h("div", { class: "upload-row" }, input, btn, picker), preview, note, f.hint ? h("span", { class: "hint" }, f.hint) : null, h("div", { class: "field-error", id: id + "-err" }));
  }
  function readFields(root, fields) {
    const out = {};
    fields.forEach((f) => {
      const el = root.querySelector("[name=" + f.key + "]");
      out[f.key] = f.type === "bool" ? el.checked : f.type === "number" ? Math.max(0, parseInt(el.value, 10) || 0) : f.type === "list" ? el.value.split("\n").map((s) => s.trim()).filter(Boolean) : el.value.trim();
    });
    return out;
  }
  function showFieldErrors(root, e) {
    root.querySelectorAll(".field").forEach((x) => x.classList.remove("invalid"));
    root.querySelectorAll(".field-error").forEach((x) => (x.textContent = ""));
    (e.fields || []).forEach((fe) => { const slot = root.querySelector("#f-" + fe.field + "-err"); if (slot) { slot.textContent = fe.message.replace(/^Value error, /, ""); slot.closest(".field").classList.add("invalid"); } });
    const first = root.querySelector(".field.invalid input, .field.invalid textarea"); if (first) first.focus();
  }
  function clientValidate(root, fields, data) {
    let ok = true;
    fields.forEach((f) => { const slot = root.querySelector("#f-" + f.key + "-err"); if (!slot) return;
      const bad = f.required && !String(data[f.key] || "").trim(); slot.textContent = bad ? "This field is required." : ""; slot.closest(".field").classList.toggle("invalid", bad); ok = ok && !bad; });
    if (!ok) { const first = root.querySelector(".field.invalid input, .field.invalid textarea"); if (first) first.focus(); }
    return ok;
  }
  const slugify = (s) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100);

  function openEditor({ title, fields, values, onSave }) {
    const d = $("edit-dialog"), form = $("edit-form");
    $("edit-title").textContent = title; $("edit-msg").textContent = "";
    $("edit-fields").replaceChildren(...buildFields(fields, values));
    const slugField = fields.find((f) => f.auto);
    if (slugField) {
      const src = form.querySelector("[name=" + slugField.auto + "]"), dst = form.querySelector("[name=" + slugField.key + "]");
      let touched = !!values[slugField.key]; dst.addEventListener("input", () => (touched = true));
      src.addEventListener("input", () => { if (!touched) dst.value = slugify(src.value); });
    }
    const close = () => d.close();
    $("edit-close").onclick = $("edit-cancel").onclick = close;
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const data = readFields(form, fields); if (!clientValidate(form, fields, data)) return;
      const btn = $("edit-save"); btn.disabled = true; btn.textContent = "Saving…"; $("edit-msg").textContent = "";
      try { await onSave(data); close(); }
      catch (e) { showFieldErrors(form, e); $("edit-msg").textContent = e.fields && e.fields.length ? "Please fix the highlighted fields." : msgOf(e); }
      finally { btn.disabled = false; btn.textContent = "Save"; }
    };
    d.showModal(); const first = form.querySelector("input:not([type=checkbox]),textarea"); if (first) first.focus();
  }

  // ---- profile -------------------------------------------------------------------------------------------------
  async function renderProfile() {
    const p = await api.get("/api/admin/profile", AUTH);
    const form = h("form", { class: "form card", style: "max-width:760px", novalidate: true }, ...buildFields(PROFILE_FIELDS, p), h("div", { id: "p-msg", role: "alert" }), h("div", {}, h("button", { class: "btn btn-primary", type: "submit" }, "Save profile")));
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      try { const latest = await api.get("/api/admin/profile", AUTH); await api.put("/api/admin/profile", Object.assign({}, latest, readFields(form, PROFILE_FIELDS)), AUTH); toast("Profile saved. The public site shows it now."); }
      catch (e) { showFieldErrors(form, e); toast(msgOf(e), "err"); }
    });
    setKids($("panel"), h("h1", {}, "Profile"), h("p", { class: "sub" }, "Name, headline, about text, public email, picture and interests. The resume has its own tab."), form);
  }

  // ---- generic list manager ---------------------------------------------------------------------------------------
  async function renderEntity(ent) {
    const rows = await api.get("/api/admin/" + ent.key, AUTH);
    const cnt = $("cnt-" + ent.key); if (cnt) cnt.textContent = String(rows.length);
    const reload = () => go(ent.key);
    const move = async (i, dir) => {
      const ids = rows.map((r) => r.id); const j = i + dir; if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      try { await api.post("/api/admin/" + ent.key + "/reorder", { ids }, AUTH); reload(); } catch (e) { toast(msgOf(e), "err"); }
    };
    const toggle = async (r) => {
      const { id, updated_at, ...body } = r; body.published = !r.published;
      try { await api.put("/api/admin/" + ent.key + "/" + id, body, AUTH); toast(body.published ? "Published." : "Moved to drafts. Hidden from the public site."); reload(); } catch (e) { toast(msgOf(e), "err"); }
    };
    const remove = async (r) => {
      if (!(await confirmDialog("“" + (r[ent.title] || "this item") + "” will be permanently deleted from the database. This cannot be undone."))) return;
      try { await api.del("/api/admin/" + ent.key + "/" + r.id, AUTH); toast("Deleted."); reload(); } catch (e) { toast(msgOf(e), "err"); }
    };
    const edit = (r) => {
      const isNew = !r; const base = r || { published: true, sort_order: rows.length };
      openEditor({ title: (isNew ? "Add " : "Edit ") + ent.one, fields: ent.fields, values: base, onSave: async (data) => {
        const body = Object.assign({}, data, { published: base.published, sort_order: base.sort_order });
        if (isNew) await api.post("/api/admin/" + ent.key, body, AUTH); else await api.put("/api/admin/" + ent.key + "/" + r.id, body, AUTH);
        toast(isNew ? "Created." : "Saved. The public site is updated."); reload(); } });
    };
    const table = rows.length ? h("div", { class: "table-wrap" }, h("table", {}, h("caption", { class: "sr-only" }, ent.label),
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Item"), h("th", { scope: "col" }, "Status"), h("th", { scope: "col", style: "text-align:right" }, "Actions"))),
      h("tbody", {}, rows.map((r, i) => h("tr", {},
        h("td", {}, h("div", { class: "cell-title" }, ent.thumb && safeHref(r[ent.thumb]) ? h("img", { class: "thumb", src: safeHref(r[ent.thumb]), alt: "" }) : null, r[ent.title], r.featured ? h("span", { class: "badge-featured" }, "FEATURED") : null), h("div", { class: "cell-sub" }, String(r[ent.sub] || "").slice(0, 70))),
        h("td", {}, h("button", { class: "state " + (r.published ? "live" : ""), type: "button", "aria-label": (r.published ? "Published" : "Draft") + ": click to " + (r.published ? "unpublish " : "publish ") + r[ent.title], onclick: () => toggle(r) }, r.published ? "PUBLISHED" : "DRAFT")),
        h("td", { class: "actions" },
          h("button", { class: "btn btn-sm", type: "button", "aria-label": "Move " + r[ent.title] + " up", disabled: i === 0, onclick: () => move(i, -1) }, "↑"),
          h("button", { class: "btn btn-sm", type: "button", "aria-label": "Move " + r[ent.title] + " down", disabled: i === rows.length - 1, onclick: () => move(i, 1) }, "↓"),
          h("button", { class: "btn btn-sm", type: "button", onclick: () => edit(r) }, "Edit"),
          h("button", { class: "btn btn-sm btn-danger", type: "button", onclick: () => remove(r) }, "Delete")))))))
      : h("div", { class: "empty" }, "Nothing here yet. Add the first " + ent.one + ".");
    setKids($("panel"), h("h1", {}, ent.label), h("p", { class: "sub" }, "Drafts are hidden from the public site. Use the arrows to change the display order."),
      h("div", { class: "toolbar" }, h("span", { class: "chip" }, rows.length + " total"), h("button", { class: "btn btn-primary", type: "button", onclick: () => edit(null) }, "+ Add " + ent.one)), table);
  }

  // ---- resume ----------------------------------------------------------------------------------------------
  async function renderResume() {
    const p = await api.get("/api/admin/profile", AUTH), href = safeHref(p.resume_url);
    const picker = h("input", { type: "file", accept: ".pdf,.docx,.doc", class: "sr-only", tabindex: "-1" });
    const save = async (url, okMsg) => { try { const latest = await api.get("/api/admin/profile", AUTH); await api.put("/api/admin/profile", Object.assign({}, latest, { resume_url: url }), AUTH); toast(okMsg); go("resume"); } catch (e) { toast(msgOf(e), "err"); } };
    picker.addEventListener("change", async () => {
      const file = picker.files[0]; if (!file) return;
      try { const r = await api.upload(file, "document"); await save(r.url, "Resume uploaded. The Download resume buttons now use it."); } catch (e) { toast(msgOf(e), "err"); } finally { picker.value = ""; }
    });
    const urlInput = h("input", { type: "text", id: "resume-url", maxlength: 500, placeholder: "https://… (optional, if the resume is hosted elsewhere)" }); urlInput.value = href;
    setKids($("panel"), h("h1", {}, "Resume"), h("p", { class: "sub" }, "Upload a PDF or Word file, or paste a link. Visitors get it from the hero and the contact section."),
      h("div", { class: "card", style: "max-width:760px" },
        href ? h("p", {}, "Current resume: ", h("a", { href, target: "_blank", rel: "noopener" }, href)) : h("p", { class: "empty" }, "No resume has been set. The download buttons are hidden on the public site."),
        h("div", { class: "toolbar" }, h("button", { class: "btn btn-primary", type: "button", onclick: () => picker.click() }, "Upload resume (PDF / DOCX)"), picker,
          href ? h("button", { class: "btn btn-danger", type: "button", onclick: async () => { if (await confirmDialog("Remove the resume from the public site? The uploaded file stays on disk.")) save("", "Resume removed."); } }, "Remove") : null),
        h("div", { class: "field", style: "margin-top:1.2rem" }, h("label", { for: "resume-url" }, "Or use a link"), urlInput, h("div", { class: "field-error", id: "resume-err" })),
        h("button", { class: "btn", type: "button", onclick: () => save(urlInput.value.trim(), "Resume link saved.") }, "Save link")));
  }

  // ---- messages ---------------------------------------------------------------------------------------------
  async function renderMessages() {
    const rows = await api.get("/api/admin/messages", AUTH);
    const act = async (fn) => { try { await fn(); go("messages"); } catch (e) { toast(msgOf(e), "err"); } };
    setKids($("panel"), h("h1", {}, "Messages"), h("p", { class: "sub" }, "Contact-form submissions are private: only you can see them here. Email notification is not configured."),
      ...(rows.length ? rows.map((m) => h("article", { class: "card msg-card" + (m.is_read ? "" : " unread") },
        h("h3", { style: "font-size:1.05rem;margin-bottom:.2rem" }, m.subject || "(no subject)"),
        h("div", { class: "msg-meta" }, m.name + " · ", h("a", { href: "mailto:" + m.email }, m.email), " · " + new Date(m.created_at).toLocaleString()),
        h("div", { class: "msg-body" }, m.message),
        h("div", { style: "margin-top:1rem;display:flex;gap:.5rem" },
          h("button", { class: "btn btn-sm", type: "button", onclick: () => act(() => api.patch("/api/admin/messages/" + m.id + "/read?read=" + !m.is_read, {}, AUTH)) }, m.is_read ? "Mark unread" : "Mark read"),
          h("button", { class: "btn btn-sm btn-danger", type: "button", onclick: async () => { if (await confirmDialog("Delete the message from " + m.name + "?")) act(() => api.del("/api/admin/messages/" + m.id, AUTH)); } }, "Delete")))) : [h("div", { class: "empty" }, "No messages yet.")]));
  }
  if (api.token.get()) showApp(); else showLogin();
})();
