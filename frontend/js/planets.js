// Project planets: one planet per database project, coverflow layout, drag / hover / click, rings and atmosphere glow.
// Uses the shared loop and the Three.js build loaded by cosmos.js. Falls back to CSS planets without WebGL.
import { Loop, Cosmos, discTexture, fbm, clamp, lerp, smooth } from "./cosmos.js";

const PALETTE = ["#3b86ff", "#a78bfa", "#2dd4bf", "#f59e0b", "#fb7185", "#60a5fa", "#34d399", "#c084fc"];
const hashStr = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const colorFor = (p) => (p.planet_color && /^#[0-9a-fA-F]{6}$/.test(p.planet_color) ? p.planet_color : PALETTE[hashStr(p.slug || p.title) % PALETTE.length]);

function planetTexture(THREE, hex, seed) {
  const W = 512, H = 256, c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d"), img = g.createImageData(W, H), base = new THREE.Color(hex), hsl = {}; base.getHSL(hsl);
  const dark = new THREE.Color().setHSL(hsl.h, Math.min(1, hsl.s + 0.1), Math.max(0.12, hsl.l * 0.45));
  const light = new THREE.Color().setHSL((hsl.h + 0.04) % 1, hsl.s, Math.min(0.85, hsl.l * 1.35));
  const off = (seed % 97) * 1.7;
  for (let y = 0; y < H; y++) {
    const lat = (y / H - 0.5) * Math.PI, cy = Math.sin(lat), r = Math.cos(lat);
    for (let x = 0; x < W; x++) {
      const lon = (x / W) * Math.PI * 2, px = r * Math.cos(lon), pz = r * Math.sin(lon);
      const warp = fbm(px * 2 + off, cy * 2, pz * 2, 4), band = 0.5 + 0.5 * Math.sin(cy * 9 + warp * 5), det = fbm(px * 6 + off, cy * 6, pz * 6, 3);
      const t = clamp(band * 0.7 + det * 0.5 - 0.1, 0, 1), i = (y * W + x) * 4;
      img.data[i] = lerp(dark.r, light.r, t) * 255; img.data[i + 1] = lerp(dark.g, light.g, t) * 255; img.data[i + 2] = lerp(dark.b, light.b, t) * 255; img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping; return tex;
}
function ringTexture(THREE, hex) {
  const c = document.createElement("canvas"); c.width = 512; c.height = 8; const g = c.getContext("2d"), col = new THREE.Color(hex);
  for (let x = 0; x < 512; x++) { const a = (0.25 + 0.55 * Math.abs(Math.sin(x * 0.19) * Math.cos(x * 0.043))) * smooth(0, 30, x) * smooth(0, 30, 512 - x); g.fillStyle = `rgba(${Math.round(col.r * 255 * 0.6 + 100)},${Math.round(col.g * 255 * 0.6 + 100)},${Math.round(col.b * 255 * 0.6 + 100)},${a})`; g.fillRect(x, 0, 1, 8); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

const Planets = {
  async mount({ projects, onSelect }) {
    const stage = document.getElementById("planet-stage"), canvas = document.getElementById("planet-canvas"), cssWrap = document.getElementById("planet-css");
    const prev = document.getElementById("planet-prev"), next = document.getElementById("planet-next"), count = document.getElementById("planet-count"), tip = document.getElementById("planet-tip");
    const nav = stage.querySelector(".planet-nav");
    const titleEl = h("div", { class: "planet-title mono" }); stage.appendChild(titleEl);
    let sel = -1; const N = projects.length;
    if (!N) { canvas.hidden = true; cssWrap.hidden = true; nav.hidden = true; return { select() {} }; }
    const controller = { select(i) { setSel(((i % N) + N) % N, true); } };
    let gl = null;

    function setSel(i, user) {
      if (i === sel) return; sel = i; count.textContent = String(i + 1).padStart(2, "0") + " / " + String(N).padStart(2, "0"); titleEl.textContent = projects[i].title;
      cssWrap.querySelectorAll("button").forEach((b, k) => b.setAttribute("aria-current", String(k === i)));
      if (onSelect) onSelect(projects[i], i, !!user);
    }
    prev.onclick = () => controller.select(sel - 1); next.onclick = () => controller.select(sel + 1);
    stage.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") controller.select(sel - 1); else if (e.key === "ArrowRight") controller.select(sel + 1); });
    stage.tabIndex = 0; stage.setAttribute("role", "group"); stage.setAttribute("aria-label", "Project planets. Use the arrow keys to switch project.");

    // ---- CSS fallback (also the base for screen readers / no WebGL) -----------------------------------------
    function buildCss() {
      canvas.hidden = true; cssWrap.hidden = false;
      cssWrap.replaceChildren(...projects.map((p, i) => h("button", { type: "button", style: "--c:" + colorFor(p), "aria-current": "false", "aria-label": p.title, onclick: () => controller.select(i) }, h("span", {}, p.title))));
      const first = cssWrap.querySelector("button"); if (first) first.scrollIntoView({ block: "nearest", inline: "center" });
    }

    await window.cosmosReady;
    const THREE = Cosmos.THREE;
    if (!Cosmos.hasWebGL || !THREE) { buildCss(); setSel(0); return controller; }

    try {
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
      if (!renderer.getContext()) throw new Error("no context");
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); renderer.setClearColor(0x000000, 0);
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 2, 0.1, 100); camera.position.set(0, 0.2, 12);
      scene.add(new THREE.AmbientLight(0x8fb4ff, 0.7)); const key = new THREE.DirectionalLight(0xffffff, 3); key.position.set(5, 4, 6); scene.add(key);
      const rimL = new THREE.DirectionalLight(0x8fcaff, 1.2); rimL.position.set(-6, 1, -4); scene.add(rimL);
      const glowTex = discTexture(THREE, 128, [[0, "rgba(255,255,255,.55)"], [0.5, "rgba(255,255,255,.12)"], [1, "rgba(255,255,255,0)"]]);
      const items = projects.map((p, i) => {
        const hex = colorFor(p), seed = hashStr(p.slug || p.title), group = new THREE.Group(), tilt = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({ map: planetTexture(THREE, hex, seed), roughness: 0.85, metalness: 0.05, transparent: true });
        const body = new THREE.Mesh(new THREE.SphereGeometry(1.25, 64, 48), mat); body.userData.index = i; tilt.add(body);
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color(hex), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending })); glow.scale.set(5.2, 5.2, 1); group.add(glow);
        let ringMat = null;
        if (p.featured || seed % 3 === 0) {
          ringMat = new THREE.MeshBasicMaterial({ map: ringTexture(THREE, hex), transparent: true, side: THREE.DoubleSide, depthWrite: false });
          const ring = new THREE.Mesh(new THREE.RingGeometry(1.75, 2.7, 96), ringMat);
          const pos = ring.geometry.attributes.position, uv = ring.geometry.attributes.uv, v = new THREE.Vector3();   // radial UVs so the stripe texture runs outward
          for (let k = 0; k < pos.count; k++) { v.fromBufferAttribute(pos, k); uv.setXY(k, (v.length() - 1.75) / 0.95, 0.5); }
          ring.rotation.x = Math.PI / 2.35; tilt.add(ring);
        }
        tilt.rotation.z = ((seed % 40) - 20) * 0.01; group.add(tilt); scene.add(group);
        return { group, body, mat, ringMat, glow, x: i * 3.6, s: 0.7, z: -2, o: 0, spin: 0.2 + (seed % 10) * 0.02, hover: 0 };
      });

      function resize() { const w = stage.clientWidth, h2 = stage.clientHeight; if (!w || !h2) return; renderer.setSize(w, h2, false); camera.aspect = w / h2; camera.fov = w < 600 ? 52 : 38; camera.updateProjectionMatrix(); }
      new ResizeObserver(resize).observe(stage); resize();

      const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let hovered = -1, down = null, visible = false;
      new IntersectionObserver((es) => { visible = es[0].isIntersecting; }, { rootMargin: "100px" }).observe(stage);
      const pick = (e) => {
        const r = canvas.getBoundingClientRect(); ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        ray.setFromCamera(ptr, camera); const hit = ray.intersectObjects(items.filter((it) => it.group.visible).map((it) => it.body), false)[0];
        return hit ? hit.object.userData.index : -1;
      };
      canvas.addEventListener("pointermove", (e) => {
        if (down) { return; }
        hovered = pick(e); canvas.classList.toggle("hover", hovered >= 0);
        if (hovered >= 0) { const r = stage.getBoundingClientRect(); tip.hidden = false; tip.textContent = projects[hovered].title; tip.style.left = e.clientX - r.left + "px"; tip.style.top = e.clientY - r.top + "px"; } else tip.hidden = true;
      });
      canvas.addEventListener("pointerleave", () => { hovered = -1; tip.hidden = true; canvas.classList.remove("hover"); });
      canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; canvas.classList.add("drag"); canvas.setPointerCapture(e.pointerId); });
      const up = (e) => {
        if (!down) return; const dx = e.clientX - down.x, dy = e.clientY - down.y; down = null; canvas.classList.remove("drag");
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) controller.select(sel + (dx < 0 ? 1 : -1));
        else if (Math.abs(dx) < 8 && Math.abs(dy) < 8) { const i = pick(e); if (i >= 0) controller.select(i); }
      };
      canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", () => { down = null; canvas.classList.remove("drag"); });

      Loop.add("planets", (dt, t) => {
        const k = Math.min(1, dt * 5);
        items.forEach((it, i) => {
          const d = i - sel, ad = Math.abs(d), isSel = i === sel, isHover = i === hovered;
          const tx = d * (stage.clientWidth < 600 ? 2.7 : 3.7) + (d === 0 ? 0 : Math.sign(d) * 0.6), ts = (isSel ? 1.3 : 0.72) * (isHover ? 1.1 : 1), tz = isSel ? 0 : -2.2 - ad * 0.5, to = ad > 3 ? 0 : isSel ? 1 : Math.max(0.25, 0.75 - ad * 0.18);
          it.x = lerp(it.x, tx, k); it.s = lerp(it.s, ts, k); it.z = lerp(it.z, tz, k); it.o = lerp(it.o, to, k);
          it.group.position.set(it.x, Math.sin(t * 0.8 + i) * 0.08, it.z); it.group.scale.setScalar(it.s); it.group.visible = it.o > 0.02;
          it.mat.opacity = it.o; if (it.ringMat) it.ringMat.opacity = it.o; it.glow.material.opacity = 0.55 * it.o * (isSel ? 1.25 : isHover ? 1.1 : 0.8);
          it.hover = lerp(it.hover, isHover || isSel ? 1 : 0, k); it.body.rotation.y += dt * (it.spin + it.hover * 0.45);
        });
        renderer.render(scene, camera);
      }, () => visible && !document.hidden);
    } catch (err) { console.error("[planets] WebGL scene failed, using CSS planets:", err); Loop.remove("planets"); buildCss(); }
    setSel(0);
    return controller;
  },
};
window.Planets = Planets;
window.__planetsResolve(Planets);
