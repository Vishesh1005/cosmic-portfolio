// Cosmos: shared animation loop + the fixed background scene (stars, nebula, Earth horizon, satellites, rocket launch).
// Three.js is loaded from /vendor/three.module.js when you have saved it there, otherwise from the pinned jsDelivr build.
// If WebGL or the library is unavailable the page switches to a CSS-only background (class "no-webgl") and everything else still works.

const THREE_URLS = [new URL("../vendor/three.module.js", import.meta.url).href,
  "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js"];
let threePromise = null;
export function loadThree() {
  if (!threePromise) {
    threePromise = (async () => {
      for (const url of THREE_URLS) {
        try { return await import(url); } catch (_) { /* try the next source */ }
      }
      throw new Error("Three.js could not be loaded");
    })();
  }
  return threePromise;
}

// ---------------------------------------------------------------- shared loop (one requestAnimationFrame for everything)
const tasks = new Map();
let clock = 0, lastNow = 0;
export const Loop = {
  add(name, fn, active) { tasks.set(name, { fn, active }); },
  remove(name) { tasks.delete(name); },
  get time() { return clock; },
};
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastNow) / 1000 || 0.016);
  lastNow = now; clock += dt;
  for (const [name, task] of tasks) {
    if (task.active && !task.active()) continue;
    try { task.fn(dt, clock); } catch (err) { console.error("[cosmos] task failed and was stopped:", name, err); tasks.delete(name); }
  }
}
requestAnimationFrame((t) => { lastNow = t; requestAnimationFrame(frame); });

// ---------------------------------------------------------------- helpers
const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const Cosmos = { hasWebGL: false, introDone: false, reduceMotion: reduce, loop: Loop, loadThree, THREE: null };
window.Cosmos = Cosmos;

function noWebGL(reason) {
  Loop.remove("sky");
  console.warn("[cosmos] using CSS fallback background:", reason);
  document.body.classList.add("no-webgl");
  Cosmos.hasWebGL = false;
  // CSS-only launch: the SVG rocket in the intro overlay lifts off.
  Cosmos.launch = () => new Promise((resolve) => {
    const intro = document.getElementById("intro"); if (intro) intro.classList.add("launching");
    setTimeout(resolve, reduce ? 0 : 1500);
  });
  Cosmos.skipIntro = () => {};
  Cosmos.setLaunchReady = () => {};
  window.__cosmosResolve(Cosmos);
}

async function init() {
  const canvas = document.getElementById("sky");
  let THREE;
  try { THREE = await loadThree(); } catch (e) { return noWebGL(e.message); }
  Cosmos.THREE = THREE;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
    if (!renderer.getContext()) throw new Error("no WebGL context");
  } catch (e) { return noWebGL(e.message); }
  try { buildScene(THREE, renderer, canvas); } catch (e) { console.error(e); return noWebGL("scene build failed: " + e.message); }
  Cosmos.hasWebGL = true;
  window.__cosmosResolve(Cosmos);
}

// ---------------------------------------------------------------- procedural textures
function discTexture(THREE, size = 64, stops = [[0, "rgba(255,255,255,1)"], [0.35, "rgba(255,255,255,.55)"], [1, "rgba(255,255,255,0)"]]) {
  const c = document.createElement("canvas"); c.width = c.height = size;
  const g = c.getContext("2d"), grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([o, col]) => grad.addColorStop(o, col));
  g.fillStyle = grad; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function hash3(x, y, z) { let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), u), l(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), u), v),
    l(l(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), u), l(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), u), v), w);
}
function fbm(x, y, z, oct) { let a = 0.5, s = 0, f = 1; for (let i = 0; i < oct; i++) { s += a * vnoise(x * f, y * f, z * f); f *= 2.03; a *= 0.5; } return s; }
function earthTextures(THREE) {
  const W = 640, H = 320, land = document.createElement("canvas"), cloud = document.createElement("canvas");
  land.width = cloud.width = W; land.height = cloud.height = H;
  const lg = land.getContext("2d"), cg = cloud.getContext("2d"), li = lg.createImageData(W, H), ci = cg.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const lat = (y / H - 0.5) * Math.PI, cy = Math.sin(lat), r = Math.cos(lat);
    for (let x = 0; x < W; x++) {
      const lon = (x / W) * Math.PI * 2, px = r * Math.cos(lon), pz = r * Math.sin(lon), i = (y * W + x) * 4;
      const e = fbm(px * 2.2 + 9, cy * 2.2, pz * 2.2, 5);
      let R, G, B;
      if (e < 0.54) { const d = clamp((0.54 - e) * 5, 0, 1); R = lerp(20, 4, d); G = lerp(78, 24, d); B = lerp(150, 78, d); }   // shallow to deep ocean
      else { const h = clamp((e - 0.54) * 4, 0, 1); R = lerp(38, 128, h); G = lerp(92, 104, h); B = lerp(58, 74, h); }              // green lowlands to brown highlands
      if (Math.abs(cy) > 0.9) { const k = smooth(0.9, 0.98, Math.abs(cy)) * 0.85; R = lerp(R, 214, k); G = lerp(G, 224, k); B = lerp(B, 238, k); }
      li.data[i] = R; li.data[i + 1] = G; li.data[i + 2] = B; li.data[i + 3] = 255;
      const n = fbm(px * 3.4 + 40, cy * 3.4 + 7, pz * 3.4, 5), a = smooth(0.58, 0.8, n) * 150;
      ci.data[i] = ci.data[i + 1] = ci.data[i + 2] = 255; ci.data[i + 3] = a;
    }
  }
  lg.putImageData(li, 0, 0); cg.putImageData(ci, 0, 0);
  const lt = new THREE.CanvasTexture(land), ct = new THREE.CanvasTexture(cloud);
  lt.colorSpace = ct.colorSpace = THREE.SRGBColorSpace; lt.wrapS = ct.wrapS = THREE.RepeatWrapping;
  return { lt, ct };
}

// ---------------------------------------------------------------- the scene
function buildScene(THREE, renderer, canvas) {
  const isSmall = Math.min(window.innerWidth, window.innerHeight) < 640;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isSmall ? 1.5 : 1.75));
  renderer.setClearColor(0x05070f, 1);
  const scene = new THREE.Scene();
  scene.fog = null;
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 4000);
  // Horizon sits about three quarters of the way down the hero so it never runs behind the headline or the buttons.
  const EARTH_R = 60, EARTH_TOP = -8, EARTH_Z = -10;
  const HERO_CAM = new THREE.Vector3(0, 0, 14), PAD_CAM = new THREE.Vector3(0, EARTH_TOP + 2.2, 13);

  scene.add(new THREE.AmbientLight(0x3a5fb0, 0.35));
  const sun = new THREE.DirectionalLight(0xfff4e0, 1.9); sun.position.set(-26, 34, 30); scene.add(sun);   // warm key from upper left
  const rim = new THREE.DirectionalLight(0x5b8dff, 0.5); rim.position.set(30, 6, -30); scene.add(rim);

  // stars
  const disc = discTexture(THREE);
  const starCount = isSmall ? 1500 : 2800, sp = new Float32Array(starCount * 3), sc = new Float32Array(starCount * 3), tint = new THREE.Color();
  for (let i = 0; i < starCount; i++) {
    const r = 400 + Math.random() * 1400, th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
    sp[i * 3] = r * Math.sin(ph) * Math.cos(th); sp[i * 3 + 1] = r * Math.sin(ph) * Math.sin(th); sp[i * 3 + 2] = r * Math.cos(ph);
    const k = Math.random(); tint.setHSL(k < 0.6 ? 0.6 : k < 0.85 ? 0.72 : 0.1, 0.5, 0.65 + Math.random() * 0.3);
    sc[i * 3] = tint.r; sc[i * 3 + 1] = tint.g; sc[i * 3 + 2] = tint.b;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute("position", new THREE.BufferAttribute(sp, 3)); starGeo.setAttribute("color", new THREE.BufferAttribute(sc, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ size: 5, map: disc, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
  scene.add(stars);
  // near dust (gives depth when the mouse moves)
  const dustN = 260, dp = new Float32Array(dustN * 3);
  for (let i = 0; i < dustN; i++) { dp[i * 3] = (Math.random() - 0.5) * 60; dp[i * 3 + 1] = (Math.random() - 0.5) * 36; dp[i * 3 + 2] = -Math.random() * 40; }
  const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute("position", new THREE.BufferAttribute(dp, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ size: 0.16, map: disc, color: 0xbcd6ff, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  scene.add(dust);

  // subtle blue / violet nebula (big additive sprites)
  const nebulaTex = discTexture(THREE, 128, [[0, "rgba(255,255,255,.9)"], [0.4, "rgba(255,255,255,.28)"], [1, "rgba(255,255,255,0)"]]);
  const nebula = new THREE.Group(); scene.add(nebula);
  [[0x2a5bd7, -520, 260, -1200, 1700, 0.22], [0x6d4bd8, 640, -120, -1400, 1500, 0.15], [0x1c3f9a, -80, -420, -1000, 1800, 0.2],
   [0x3b86ff, 420, 380, -1500, 1300, 0.13], [0x4b2fa8, -700, -300, -1300, 1200, 0.12]].forEach(([col, x, y, z, s, o]) => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: nebulaTex, color: col, transparent: true, opacity: o, depthWrite: false, blending: THREE.AdditiveBlending }));
    sprite.position.set(x, y, z); sprite.scale.set(s, s * 0.75, 1); sprite.userData.o = o; nebula.add(sprite);
  });

  // Earth horizon
  const { lt, ct } = earthTextures(THREE);
  const earth = new THREE.Group(); earth.position.set(0, EARTH_TOP - EARTH_R, EARTH_Z); scene.add(earth);
  // The camera looks at the top of the sphere. Tilting the axis by ~72 degrees makes that part mid-latitude land and sea
  // (an untilted planet shows its white polar cap there, which is what made it look like a bright moon).
  const tilt = new THREE.Group(); tilt.rotation.z = 1.25; earth.add(tilt);
  const surface = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R, 96, 64), new THREE.MeshStandardMaterial({ map: lt, roughness: 0.95, metalness: 0 }));
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R * 1.012, 72, 48), new THREE.MeshStandardMaterial({ map: ct, transparent: true, opacity: 0.6, depthWrite: false, roughness: 1 }));
  const atmoVert = "varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }";
  // outer halo: seen from behind the planet, strongest right at the silhouette, fading to nothing; capped at 0.5
  const halo = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R * 1.035, 64, 48), new THREE.ShaderMaterial({
    transparent: true, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: atmoVert,
    fragmentShader: "varying vec3 vN; varying vec3 vV; void main(){ float r = clamp(-dot(vN, vV) / 0.28, 0.0, 1.0); float i = pow(r, 2.2) * 0.5; gl_FragColor = vec4(vec3(0.16, 0.42, 0.95) * i, 1.0); }",
  }));
  // inner limb: a faint blue sheen on the lit surface near the edge (the thin blue line seen from orbit)
  const limb = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R * 1.004, 64, 48), new THREE.ShaderMaterial({
    transparent: true, side: THREE.FrontSide, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: atmoVert,
    fragmentShader: "varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0 - clamp(dot(vN, vV), 0.0, 1.0), 4.0); gl_FragColor = vec4(vec3(0.22, 0.5, 1.0) * f * 0.45, 1.0); }",
  }));
  tilt.add(surface, clouds); earth.add(halo, limb);

  // satellites
  function satellite() {
    const g = new THREE.Group(), body = new THREE.MeshStandardMaterial({ color: 0xd7e2f5, roughness: 0.4, metalness: 0.6 }), panel = new THREE.MeshStandardMaterial({ color: 0x1e3f8f, roughness: 0.3, metalness: 0.5, emissive: 0x0a1c4a });
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.7), body));
    [-1, 1].forEach((s) => { const p = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.03, 0.5), panel); p.position.x = s * 0.95; g.add(p); });
    const dish = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), body); dish.position.set(0, 0.32, 0); g.add(dish);
    const blink = new THREE.Sprite(new THREE.SpriteMaterial({ map: disc, color: 0xff7a7a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); blink.scale.set(0.35, 0.35, 1); blink.position.set(0, 0.45, 0); g.add(blink);
    g.userData.blink = blink; return g;
  }
  const sats = [0, 1, 2].map((i) => { const s = satellite(); s.userData = Object.assign(s.userData, { phase: i / 3, speed: 0.012 + i * 0.004, y: 1.5 + i * 2.2, z: -3 - i * 3.5, s: 1 - i * 0.18 }); s.visible = false; scene.add(s); return s; });

  // rocket + pad
  const rocket = new THREE.Group(), rocketY0 = EARTH_TOP + 0.55;
  const profile = [new THREE.Vector2(0.01, 0), new THREE.Vector2(0.46, 0.05), new THREE.Vector2(0.5, 0.4), new THREE.Vector2(0.5, 3.3)];
  for (let i = 1; i <= 14; i++) { const t = i / 14; profile.push(new THREE.Vector2(0.5 * Math.pow(Math.cos(t * Math.PI * 0.5), 0.6), 3.3 + t * 1.9)); }
  profile.push(new THREE.Vector2(0.01, 5.2));
  const hull = new THREE.Mesh(new THREE.LatheGeometry(profile, 48), new THREE.MeshStandardMaterial({ color: 0xe8eef9, roughness: 0.34, metalness: 0.45 }));
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.505, 0.505, 0.3, 48), new THREE.MeshStandardMaterial({ color: 0x2a5bd7, roughness: 0.4, metalness: 0.5 })); band.position.y = 2.6;
  const win = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), new THREE.MeshStandardMaterial({ color: 0x8fcaff, emissive: 0x3b86ff, emissiveIntensity: 1.2 })); win.position.set(0, 3.6, 0.43);
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 0.55, 24), new THREE.MeshStandardMaterial({ color: 0x1b212b, roughness: 0.4, metalness: 0.8 })); nozzle.position.y = -0.2;
  rocket.add(hull, band, win, nozzle);
  const finShape = new THREE.Shape(); finShape.moveTo(0, 0); finShape.lineTo(0.8, -0.55); finShape.lineTo(0.8, -0.1); finShape.lineTo(0, 1.1); finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.05, bevelEnabled: false }), finMat = new THREE.MeshStandardMaterial({ color: 0x8fb4ff, roughness: 0.4, metalness: 0.5 });
  for (let i = 0; i < 3; i++) { const g = new THREE.Group(), f = new THREE.Mesh(finGeo, finMat); f.position.set(0.46, 0.7, -0.025); g.add(f); g.rotation.y = (i * Math.PI * 2) / 3; rocket.add(g); }
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.34, 2.6, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0x9fd0ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  flame.rotation.x = Math.PI; flame.position.y = -1.55;
  const core = new THREE.Mesh(new THREE.ConeGeometry(0.17, 1.6, 20, 1, true), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  core.rotation.x = Math.PI; core.position.y = -1.1;
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: disc, color: 0x6fb2ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false })); glow.scale.set(4, 4, 1); glow.position.y = -0.8;
  const engineLight = new THREE.PointLight(0x8fcaff, 40, 24, 2); engineLight.position.y = -1;
  rocket.add(flame, core, glow, engineLight);
  rocket.position.set(0, rocketY0, 0); scene.add(rocket);

  const pad = new THREE.Group();
  const padMat = new THREE.MeshStandardMaterial({ color: 0x1a2236, roughness: 0.7, metalness: 0.4, transparent: true });
  const slab = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.5, 3.4), padMat); slab.position.set(0, EARTH_TOP + 0.25 - 0.5, 0);
  const tower = new THREE.Mesh(new THREE.BoxGeometry(0.22, 6, 0.22), padMat); tower.position.set(1.9, EARTH_TOP + 2.7, 0);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.12), padMat); arm.position.set(1.2, EARTH_TOP + 3.2, 0);
  pad.add(slab, tower, arm); scene.add(pad);
  const groundMat = new THREE.MeshBasicMaterial({ color: 0x070b16, transparent: true, depthWrite: true });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 120), groundMat); ground.rotation.x = -Math.PI / 2; ground.position.set(0, EARTH_TOP - 0.52, -20); scene.add(ground);
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.35, 64), new THREE.MeshBasicMaterial({ color: 0x3b86ff, transparent: true, opacity: 0.6, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })); ring.rotation.x = -Math.PI / 2; ring.position.set(0, EARTH_TOP - 0.48, 0); scene.add(ring);

  // exhaust particles (world space so they trail behind the rocket)
  const EX = 320, exPos = new Float32Array(EX * 3), exCol = new Float32Array(EX * 3), exVel = new Float32Array(EX * 3), exLife = new Float32Array(EX).fill(-1);
  const exGeo = new THREE.BufferGeometry(); exGeo.setAttribute("position", new THREE.BufferAttribute(exPos, 3)); exGeo.setAttribute("color", new THREE.BufferAttribute(exCol, 3));
  const exhaust = new THREE.Points(exGeo, new THREE.PointsMaterial({ size: 0.9, map: disc, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true })); exhaust.frustumCulled = false; scene.add(exhaust);
  let exRate = 0.12;
  function updateExhaust(dt) {
    for (let i = 0; i < EX; i++) {
      if (exLife[i] <= 0) {
        if (Math.random() < exRate * 0.5 && rocket.visible) {
          exLife[i] = 0.7 + Math.random() * 0.9;
          exPos[i * 3] = (Math.random() - 0.5) * 0.3; exPos[i * 3 + 1] = rocket.position.y - 0.5; exPos[i * 3 + 2] = (Math.random() - 0.5) * 0.3;
          const spread = 0.6 + exRate * 1.8; exVel[i * 3] = (Math.random() - 0.5) * spread; exVel[i * 3 + 1] = -(3 + Math.random() * 6) * (0.4 + exRate); exVel[i * 3 + 2] = (Math.random() - 0.5) * spread;
        } else { exCol[i * 3] = exCol[i * 3 + 1] = exCol[i * 3 + 2] = 0; continue; }
      }
      exLife[i] -= dt;
      exPos[i * 3] += exVel[i * 3] * dt; exPos[i * 3 + 1] += exVel[i * 3 + 1] * dt; exPos[i * 3 + 2] += exVel[i * 3 + 2] * dt;
      const k = clamp(exLife[i], 0, 1.4) / 1.4;
      exCol[i * 3] = 0.55 * k + 0.2 * k * k; exCol[i * 3 + 1] = 0.75 * k; exCol[i * 3 + 2] = 1.0 * k;
    }
    exGeo.attributes.position.needsUpdate = true; exGeo.attributes.color.needsUpdate = true;
  }

  // ---- intro state machine --------------------------------------------------------------------------------------
  const LAUNCH_S = 3.6, IGNITE_S = 0.9;
  let phase = "pad", phaseT = 0, ready = false, introFinished = false, launchResolve = null;
  Cosmos.setLaunchReady = () => { ready = true; };
  Cosmos.launch = () => new Promise((resolve) => { launchResolve = resolve; phase = "ignite"; phaseT = 0; document.getElementById("intro")?.classList.add("launching"); });
  Cosmos.skipIntro = () => { finishIntro(); };
  function finishIntro() {
    if (introFinished) return; introFinished = true; Cosmos.introDone = true; phase = "done";
    rocket.visible = false; pad.visible = false; ground.visible = false; ring.visible = false; exhaust.visible = false; engineLight.intensity = 0;
    sats.forEach((s) => (s.visible = true)); camera.position.copy(HERO_CAM);
    if (launchResolve) { launchResolve(); launchResolve = null; }
  }
  if (reduce) finishIntro();

  // ---- interaction + sizing ------------------------------------------------------------------------------------
  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
  window.addEventListener("pointermove", (e) => { mouse.x = (e.clientX / window.innerWidth - 0.5) * 2; mouse.y = (e.clientY / window.innerHeight - 0.5) * 2; }, { passive: true });
  function resize() {
    const w = window.innerWidth, h = window.innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h;
    camera.position.z = h > w ? 17 : 14; HERO_CAM.z = camera.position.z; camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", resize); resize();
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); noWebGL("context lost"); }, false);

  let scrollY = window.scrollY, shownScroll = scrollY;
  const look = new THREE.Vector3();
  Loop.add("sky", (dt, t) => {
    // scroll (smoothed) in viewport heights
    scrollY = window.scrollY; shownScroll += (scrollY - shownScroll) * Math.min(1, dt * 6);
    const sY = shownScroll / Math.max(1, window.innerHeight);
    mouse.sx += (mouse.x - mouse.sx) * Math.min(1, dt * 3); mouse.sy += (mouse.y - mouse.sy) * Math.min(1, dt * 3);

    stars.rotation.y = t * 0.004 + sY * 0.18; stars.rotation.x = sY * 0.1;
    dust.position.y = sY * 6; dust.rotation.y = mouse.sx * 0.04;
    nebula.rotation.z = t * 0.002 + sY * 0.05; nebula.position.y = sY * 40;
    nebula.children.forEach((s, i) => { s.material.opacity = s.userData.o * (0.7 + 0.2 * clamp(sY / 2.5, 0, 1)) * (0.9 + 0.1 * Math.sin(t * 0.3 + i)); });
    surface.rotation.y += dt * 0.012; clouds.rotation.y += dt * 0.018;
    earth.position.y = EARTH_TOP - EARTH_R - sY * 22; earth.visible = sY < 1.3;
    // satellites drift across the hero, then out of the way
    sats.forEach((s, i) => {
      const u = s.userData, a = (t * u.speed + u.phase) % 1;
      s.position.set(lerp(-22, 22, a), u.y + Math.sin(t * 0.4 + i) * 0.4 + sY * 7, u.z); s.rotation.set(Math.sin(t * 0.3 + i) * 0.3, t * 0.2 + i, 0.25); s.scale.setScalar(u.s);
      u.blink.material.opacity = 0.35 + 0.65 * (Math.sin(t * 3 + i * 2) > 0.6 ? 1 : 0.1); s.visible = introFinished && sY < 2.2;
    });

    if (!introFinished) {
      phaseT += dt;
      rocket.visible = true;
      if (phase === "pad") {
        exRate = 0.12; flame.scale.set(0.5, 0.35, 0.5); core.scale.set(0.5, 0.3, 0.5); glow.material.opacity = 0.25; engineLight.intensity = 6;
        camera.position.lerp(PAD_CAM, 0.05); look.set(0, EARTH_TOP + 2.7, 0); camera.lookAt(look);
        rocket.position.set(Math.sin(t * 40) * 0.003, rocketY0, 0);
      } else if (phase === "ignite") {
        const k = clamp(phaseT / IGNITE_S, 0, 1);
        exRate = 0.12 + k * 0.88; flame.scale.set(0.5 + k * 0.5, 0.35 + k * 0.8 + Math.random() * 0.15, 0.5 + k * 0.5); core.scale.set(0.6 + k * 0.4, 0.3 + k, 0.6 + k * 0.4);
        glow.material.opacity = 0.25 + k * 0.6; engineLight.intensity = 6 + k * 50;
        rocket.position.set(Math.sin(t * 90) * 0.012 * k, rocketY0, Math.cos(t * 80) * 0.012 * k);
        camera.position.set(PAD_CAM.x + Math.sin(t * 70) * 0.03 * k, PAD_CAM.y, PAD_CAM.z); look.set(0, EARTH_TOP + 2.7, 0); camera.lookAt(look);
        if (k >= 1) { phase = "launch"; phaseT = 0; }
      } else if (phase === "launch") {
        const L = clamp(phaseT / LAUNCH_S, 0, 1), y = 80 * Math.pow(L, 2.3);
        rocket.position.set(0, rocketY0 + y, 0); exRate = 1; flame.scale.set(1, 1.2 + Math.random() * 0.25, 1); core.scale.set(1, 1.3 + Math.random() * 0.2, 1);
        const follow = smooth(0, 0.5, L) * 0.8 + smooth(0.5, 1, L) * 0.2;      // camera chases the rocket, then settles
        const settle = smooth(0.55, 1, L);
        camera.position.set(lerp(PAD_CAM.x, HERO_CAM.x, settle), lerp(PAD_CAM.y, HERO_CAM.y, settle) + Math.min(y, 14) * 0.45 * (1 - settle), lerp(PAD_CAM.z, HERO_CAM.z, settle));
        look.set(0, lerp(EARTH_TOP + 2.7 + Math.min(y, 22) * follow, 0, settle), 0); camera.lookAt(look);
        const fade = 1 - smooth(0.05, 0.7, L); groundMat.opacity = fade; padMat.opacity = fade; ring.material.opacity = 0.6 * fade; ground.visible = fade > 0.01; pad.visible = fade > 0.01; ring.visible = fade > 0.01;
        if (launchResolve && L > 0.5) { launchResolve(); launchResolve = null; }
        if (L >= 1) finishIntro();
      }
    } else {
      // hero camera with gentle mouse parallax
      camera.position.x = HERO_CAM.x + mouse.sx * 0.9; camera.position.y = HERO_CAM.y - mouse.sy * 0.5 - sY * 0.6; camera.position.z = HERO_CAM.z;
      look.set(0, -sY * 0.6, 0); camera.lookAt(look);
    }
    updateExhaust(dt);
    renderer.render(scene, camera);
  });
}

init();

export { discTexture, fbm, clamp, lerp, smooth };
