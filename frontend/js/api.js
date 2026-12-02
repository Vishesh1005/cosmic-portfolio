// Shared helpers: API client, safe DOM builder (no innerHTML with data), small utilities. No framework.
(function () {
  "use strict";
  const BASE = (window.PORTFOLIO_API_BASE || "").replace(/\/$/, "");
  const TOKEN_KEY = "portfolio.admin.token";

  const store = {
    get(area, key) { try { return window[area].getItem(key); } catch (_) { return null; } },
    set(area, key, value) { try { window[area].setItem(key, value); } catch (_) { /* storage may be blocked */ } },
    del(area, key) { try { window[area].removeItem(key); } catch (_) { /* ignore */ } },
  };

  class ApiError extends Error {
    constructor(message, status, fields) { super(message); this.status = status; this.fields = fields || []; }
  }

  async function parse(res, opts) {
    if (res.status === 204) return null;
    let data = null;
    try { data = await res.json(); } catch (_) { /* non-JSON body */ }
    if (!res.ok) {
      const err = (data && data.error) || {};
      if (res.status === 401 && opts.auth) window.dispatchEvent(new CustomEvent("portfolio:unauthorized"));
      throw new ApiError(err.message || (data && data.detail) || ("Request failed (" + res.status + ")"), res.status, err.fields);
    }
    return data;
  }

  function authHeaders(opts, headers) {
    if (opts.auth) {
      const t = store.get("sessionStorage", TOKEN_KEY);
      if (t) headers.Authorization = "Bearer " + t;
    }
    return headers;
  }

  async function request(method, path, body, opts) {
    opts = opts || {};
    const headers = authHeaders(opts, { Accept: "application/json" });
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res;
    try {
      res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (_) {
      throw new ApiError("Cannot reach the server. Check your connection and try again.", 0);
    }
    return parse(res, opts);
  }

  // Raw file upload (admin only): the file is the request body, its name travels in X-Filename.
  async function upload(file, kind) {
    const headers = authHeaders({ auth: true }, { Accept: "application/json", "X-Filename": file.name, "Content-Type": "application/octet-stream" });
    let res;
    try { res = await fetch(BASE + "/api/admin/uploads?kind=" + encodeURIComponent(kind), { method: "POST", headers, body: file }); }
    catch (_) { throw new ApiError("Cannot reach the server. Check your connection and try again.", 0); }
    return parse(res, { auth: true });
  }

  window.api = {
    base: BASE,
    get: (p, o) => request("GET", p, undefined, o),
    post: (p, b, o) => request("POST", p, b === undefined ? {} : b, o),
    put: (p, b, o) => request("PUT", p, b, o),
    patch: (p, b, o) => request("PATCH", p, b === undefined ? {} : b, o),
    del: (p, o) => request("DELETE", p, undefined, o),
    upload,
    token: {
      get: () => store.get("sessionStorage", TOKEN_KEY),
      set: (t) => store.set("sessionStorage", TOKEN_KEY, t),
      clear: () => store.del("sessionStorage", TOKEN_KEY),
    },
    ApiError,
  };
  window.safeStore = store;

  // h("div", {class: "x", onclick: fn}, "text", childNode) -> element. Text is always inserted as text.
  const SVG_NS = "http://www.w3.org/2000/svg";
  function build(el, attrs, kids) {
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.setAttribute("class", v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    kids.forEach((c) => append(el, c));
    return el;
  }
  window.h = function h(tag, attrs, ...kids) { return build(document.createElement(tag), attrs, kids); };
  window.svg = function svg(tag, attrs, ...kids) { return build(document.createElementNS(SVG_NS, tag), attrs, kids); };
  function append(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach((x) => append(el, x));
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }

  // replaceChildren() turns arrays and null into text. setKids() flattens arrays and drops null/false first.
  window.setKids = function (el, ...kids) {
    el.replaceChildren(...kids.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  };

  // Only http(s) / mailto / relative links are ever put into href attributes.
  window.safeHref = function (url) {
    const u = String(url || "").trim();
    if (u.startsWith("/uploads/")) return BASE + u;                     // files saved on the API server (frontend hosted elsewhere)
    if (/^(https?:\/\/|mailto:)/i.test(u) || (u.startsWith("/") && !u.startsWith("//"))) return u;
    return "";
  };

  window.fmtBytes = function (n) {
    if (!n) return "";
    if (n < 1024) return n + " B";
    if (n < 1048576) return Math.round(n / 1024) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  };
})();

// Hand-off between the classic scripts and the ES modules (modules run after classic scripts).
window.cosmosReady = new Promise((resolve) => { window.__cosmosResolve = resolve; });
window.planetsReady = new Promise((resolve) => { window.__planetsResolve = resolve; });
