import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

THREE.ColorManagement.enabled = false;

const META = window.DEM_META;
const BLD = window.BUILDINGS;
const W = META.W, H = META.H, RES = META.res;
const $ = (id) => document.getElementById(id);

/* ---------------- DEM ---------------- */
const Z = new Float32Array(W * H);
{
  const bin = atob(window.DEM_B64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const u16 = new Uint16Array(u8.buffer);
  for (let i = 0; i < u16.length; i++) Z[i] = u16[i] === 65535 ? NaN : u16[i] / 100 - 5;
}
const zAt = (c, r) => (c < 0 || r < 0 || c >= W || r >= H) ? NaN : Z[r * W + c];
function heightAt(x, z) { // local metres (x east from origin, z south from origin)
  const fx = x / RES - 0.5, fz = z / RES - 0.5;
  const c = Math.floor(fx), r = Math.floor(fz), tx = fx - c, tz = fz - r;
  const a = zAt(c, r), b = zAt(c + 1, r), d = zAt(c, r + 1), e = zAt(c + 1, r + 1);
  if ([a, b, d, e].some(Number.isNaN)) return zAt(Math.round(fx), Math.round(fz));
  return (a * (1 - tx) + b * tx) * (1 - tz) + (d * (1 - tx) + e * tx) * tz;
}

/* ---------------- state ---------------- */
const S = {
  fh: 3.5, ra: 1.0, ref: 30, refOn: true, mode: 'roof', exag: 1,
  labels: true, contours: true, sel: null, hover: null,
  sortKey: 'roof', sortDir: -1, filter: '', overrides: new Map(),
};

/* ---------------- renderer / scene ---------------- */
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, 1, 1, 8000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.09;
controls.maxPolarAngle = Math.PI * 0.495;
controls.minDistance = 25;
controls.maxDistance = 2600;
controls.screenSpacePanning = false;
// Map-style mouse: left-drag moves, right-drag (or Shift/Ctrl + left-drag) rotates and tilts,
// wheel zooms toward the pointer. Touch: one finger moves, two fingers zoom and rotate.
controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
controls.zoomToCursor = true;
controls.zoomSpeed = 1.2;
controls.panSpeed = 1.1;
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

const world = new THREE.Group();          // y scaled by exaggeration
scene.add(world);
// centre on the buildings
const allPts = BLD.flatMap((b) => b.rings.flat());
const bx0 = Math.min(...allPts.map((p) => p[0])), bx1 = Math.max(...allPts.map((p) => p[0]));
const bz0 = Math.min(...allPts.map((p) => p[1])), bz1 = Math.max(...allPts.map((p) => p[1]));
const CX = (bx0 + bx1) / 2, CZ = (bz0 + bz1) / 2;
world.position.set(-CX, 0, -CZ);

const LIGHT = new THREE.Vector3(-0.55, 0.75, -0.35).normalize(); // from north-west, as on a map

/* ---------------- roads ----------------
   Painted together onto one high-resolution map texture that the terrain shader drapes over the ground:
   every road's edge (casing) first, then every road's fill, so junctions merge cleanly. */
const ROAD_W = { primary: 10, secondary: 9, tertiary: 7.5, unclassified: 6.5, residential: 5.5, living_street: 4.5, service: 4 };
const ROAD_RANK = { service: 0, living_street: 1, residential: 2, unclassified: 3, tertiary: 4, secondary: 5, primary: 6 };
const ROAD_KIND = { primary: 'Main road', secondary: 'Main road', tertiary: 'Road', unclassified: 'Road', residential: 'Road', living_street: 'Lane', service: 'Access road' };
const ROADS = (window.ROADS || []).slice().sort((a, b) => (ROAD_RANK[a.cls] ?? 0) - (ROAD_RANK[b.cls] ?? 0));
function makeRoadTexture() {
  const Wm = W * RES, Hm = H * RES, ppm = 4096 / Math.max(Wm, Hm);
  const cv = document.createElement('canvas');
  cv.width = Math.round(Wm * ppm); cv.height = Math.round(Hm * ppm);
  const cx = cv.getContext('2d');
  cx.lineJoin = 'round'; cx.lineCap = 'round';
  const path = (rd) => { cx.beginPath(); rd.pts.forEach(([x, z], i) => (i ? cx.lineTo(x * ppm, z * ppm) : cx.moveTo(x * ppm, z * ppm))); };
  const major = (c) => (ROAD_RANK[c] ?? 0) >= 4;
  // soft ground shadow, then casing, then fill
  for (const rd of ROADS) { path(rd); cx.strokeStyle = 'rgba(60,50,40,0.10)'; cx.lineWidth = ((ROAD_W[rd.cls] || 4) + 4) * ppm; cx.stroke(); }
  for (const rd of ROADS) { path(rd); cx.strokeStyle = major(rd.cls) ? '#b88f45' : '#a69e90'; cx.lineWidth = ((ROAD_W[rd.cls] || 4) + 1.4) * ppm; cx.stroke(); }
  for (const rd of ROADS) { path(rd); cx.strokeStyle = major(rd.cls) ? '#f7dc9c' : '#fdfcf9'; cx.lineWidth = (ROAD_W[rd.cls] || 4) * ppm; cx.stroke(); }
  const t = new THREE.CanvasTexture(cv);
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
function roadAt(x, z) {
  let best = null, bd = Infinity;
  for (const rd of ROADS) {
    const half = (ROAD_W[rd.cls] || 4) / 2 + 0.8, p = rd.pts;
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, az] = p[i], [bx, bz] = p[i + 1], dx = bx - ax, dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(x - ax - t * dx, z - az - t * dz);
      if (d < half && d - half < bd) { bd = d - half; best = rd; }
    }
  }
  return best;
}

/* ---------------- terrain ---------------- */
const BASE = Math.floor(META.zmin) - 5;
const terrainUniforms = {
  uLight: { value: LIGHT }, uZmin: { value: META.zmin }, uZmax: { value: META.zmax },
  uPlane: { value: S.ref }, uPlaneOn: { value: 1 }, uContours: { value: 1 },
  uRoads: { value: makeRoadTexture() }, uRoadsOn: { value: 1 }, uSize: { value: new THREE.Vector2(W * RES, H * RES) },
};
{
  const pos = new Float32Array(W * H * 3);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const i = r * W + c, z = Z[i];
    pos[i * 3] = (c + 0.5) * RES; pos[i * 3 + 1] = Number.isNaN(z) ? BASE : z; pos[i * 3 + 2] = (r + 0.5) * RES;
  }
  const cellOk = (c, r) => c >= 0 && r >= 0 && c < W - 1 && r < H - 1 &&
    !Number.isNaN(Z[r * W + c]) && !Number.isNaN(Z[r * W + c + 1]) && !Number.isNaN(Z[(r + 1) * W + c]) && !Number.isNaN(Z[(r + 1) * W + c + 1]);
  const idx = [];
  const wall = [], wallTop = [];
  const pushWall = (i0, i1) => {
    const x0 = pos[i0 * 3], y0 = pos[i0 * 3 + 1], z0 = pos[i0 * 3 + 2];
    const x1 = pos[i1 * 3], y1 = pos[i1 * 3 + 1], z1 = pos[i1 * 3 + 2];
    wall.push(x0, y0, z0, x0, BASE, z0, x1, y1, z1, x1, y1, z1, x0, BASE, z0, x1, BASE, z1);
    wallTop.push(y0, y0, y1, y1, y0, y1);
  };
  for (let r = 0; r < H - 1; r++) for (let c = 0; c < W - 1; c++) {
    if (!cellOk(c, r)) continue;
    const a = r * W + c, b = a + 1, d = a + W, e = d + 1;
    idx.push(a, d, b, b, d, e);
    if (!cellOk(c, r - 1)) pushWall(b, a);
    if (!cellOk(c, r + 1)) pushWall(d, e);
    if (!cellOk(c - 1, r)) pushWall(a, d);
    if (!cellOk(c + 1, r)) pushWall(e, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  g.computeVertexNormals();
  const mat = new THREE.ShaderMaterial({
    uniforms: terrainUniforms,
    extensions: { derivatives: true },
    vertexShader: /* glsl */`
      varying float vElev; varying vec3 vN; varying vec3 vL; varying vec2 vXZ; varying vec3 vWN;
      uniform vec3 uLight;
      void main(){
        vElev = position.y; vXZ = position.xz; vWN = normal;
        vN = normalize(normalMatrix * normal);
        vL = normalize((viewMatrix * vec4(uLight, 0.0)).xyz);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      varying float vElev; varying vec3 vN; varying vec3 vL; varying vec2 vXZ; varying vec3 vWN;
      uniform float uZmin, uZmax, uPlane, uPlaneOn, uContours, uRoadsOn;
      uniform sampler2D uRoads; uniform vec2 uSize; uniform vec3 uLight;
      // anti-aliased line of constant pixel width w along iso-values of v
      float iso(float v, float w){ float f = abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-4); return 1.0 - smoothstep(w - 0.6, w + 0.6, f); }
      void main(){
        float t = clamp((vElev - uZmin) / (uZmax - uZmin), 0.0, 1.0);
        // calm site-model board: cool stone on low ground warming to paper on the hill tops
        vec3 c = mix(vec3(0.835, 0.83, 0.80), vec3(0.972, 0.962, 0.932), smoothstep(0.0, 1.0, t));
        c = mix(vec3(0.74, 0.80, 0.815), c, smoothstep(0.2, 1.1, vElev));     // wet low ground by the lake

        // soft hillshade, no harsh blacks
        float d = dot(normalize(vN), normalize(vL));
        float shade = 0.78 + 0.26 * clamp(d, 0.0, 1.0);

        vec4 rd = uRoadsOn > 0.5 ? texture2D(uRoads, vec2(vXZ.x / uSize.x, 1.0 - vXZ.y / uSize.y)) : vec4(0.0);
        float k = (1.0 - rd.a) * smoothstep(0.8, 1.6, vElev);   // no contours on the noisy wet ground by the lake
        if (uContours > 0.5) {
          float fw = fwidth(vElev);
          // stacked-layer look: each 1 m board casts a thin shadow onto the one below, or catches light
          vec2 nh = vWN.xz; float sl = length(nh);
          float face = dot(nh / max(sl, 1e-4), normalize(uLight.xz));
          float below = (1.0 - fract(vElev)) / max(fw, 1e-4);          // px below the next contour up
          float lip = (1.0 - smoothstep(0.0, 5.0, below)) * smoothstep(0.03, 0.12, sl) * (1.0 - smoothstep(0.12, 0.35, fw));
          shade *= 1.0 - 0.16 * lip * clamp(-face, 0.0, 1.0);
          shade *= 1.0 + 0.06 * lip * clamp(face, 0.0, 1.0);
          // 1 m hairlines fade out before they crowd, 5 m index contours stay
          float fine = iso(vElev, 0.55) * (1.0 - smoothstep(0.18, 0.5, fw));
          float idx = iso(vElev / 5.0, 0.95) * (1.0 - smoothstep(0.5, 1.6, fw));
          vec3 ink = vec3(0.29, 0.26, 0.23);
          c = mix(c, ink, fine * 0.30 * k);
          c = mix(c, ink, idx * 0.72 * k);
        }
        c *= mix(shade, 0.9 + 0.12 * clamp(d, 0.0, 1.0), rd.a);
        c = mix(c, rd.rgb * (0.9 + 0.12 * clamp(d, 0.0, 1.0)), rd.a);
        if (uPlaneOn > 0.5) {
          float v = vElev - uPlane; float f = abs(v) / max(fwidth(v), 1e-4);
          c = mix(c, vec3(0.85, 0.26, 0.16), (1.0 - smoothstep(1.0, 2.2, f)));
          if (v > 0.0) c = mix(c, vec3(0.85, 0.26, 0.16), 0.16);
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  world.add(new THREE.Mesh(g, mat));

  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(wall), 3));
  wg.setAttribute('aTop', new THREE.BufferAttribute(new Float32Array(wallTop), 1));
  wg.computeVertexNormals();
  // cut edge of the model, drawn like a laser-cut site model: 1 m boards, 5 m joints, dark plinth
  const wmat = new THREE.ShaderMaterial({
    uniforms: { uLight: { value: LIGHT }, uBase: { value: BASE } },
    extensions: { derivatives: true },
    vertexShader: `attribute float aTop; varying vec3 vN; varying vec3 vL; varying float vY; varying float vTop; uniform vec3 uLight;
      void main(){ vY = position.y; vTop = aTop; vN = normalize(normalMatrix*normal); vL = normalize((viewMatrix*vec4(uLight,0.)).xyz);
      gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec3 vN; varying vec3 vL; varying float vY; varying float vTop; uniform float uBase;
      float iso(float v, float w){ float f = abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-4); return 1.0 - smoothstep(w - 0.6, w + 0.6, f); }
      void main(){
        float d = abs(dot(normalize(vN), normalize(vL)));
        float layer = floor(vY);
        vec3 c = vec3(0.86, 0.835, 0.79) * (0.985 + 0.03 * mod(layer, 2.0) * (1.0 - smoothstep(0.08, 0.25, fwidth(vY))));    // alternating boards
        c = mix(c, c * 0.8, iso(vY, 0.5) * (1.0 - smoothstep(0.08, 0.25, fwidth(vY))));
        c = mix(c, vec3(0.42, 0.39, 0.35), iso(vY / 5.0, 0.6) * 0.6 * (1.0 - smoothstep(0.4, 1.2, fwidth(vY))));
        c *= 0.8 + 0.22 * d;
        c = mix(c, vec3(0.2, 0.19, 0.18) * (0.85 + 0.2 * d), step(vY, uBase + 1.6));
        // crisp ink line where the cut meets the ground surface
        float top = (vTop - vY) / max(fwidth(vY), 1e-4);
        c = mix(c, vec3(0.2, 0.18, 0.16), 1.0 - smoothstep(0.6, 1.6, top));
        gl_FragColor = vec4(c, 1.);
      }`,
    side: THREE.DoubleSide,
  });
  world.add(new THREE.Mesh(wg, wmat));
}

/* ---------------- reference plane ---------------- */
const plane = (() => {
  const sx = W * RES, sz = H * RES;
  const g = new THREE.PlaneGeometry(sx, sz).rotateX(-Math.PI / 2).translate(sx / 2, 0, sz / 2);
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    extensions: { derivatives: true },
    uniforms: { uCx: { value: CX }, uCz: { value: CZ } },
    vertexShader: `varying vec2 vXZ; void main(){ vXZ = position.xz; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vXZ; uniform float uCx, uCz;
      float grid(vec2 p, float s){ vec2 g = abs(fract(p/s - 0.5) - 0.5) / fwidth(p/s); return 1.0 - clamp(min(g.x,g.y), 0.0, 1.0); }
      void main(){
        float r = length(vXZ - vec2(uCx, uCz));
        float fade = 1.0 - smoothstep(260.0, 460.0, r);
        float a = 0.055 + grid(vXZ, 50.0) * 0.16;
        gl_FragColor = vec4(vec3(0.80, 0.24, 0.15), a * fade);
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = 10;
  world.add(mesh);
  return mesh;
})();

/* ---------------- colour ramp ---------------- */
const RAMP = ['#f1f0df', '#cfe3c8', '#93c7b6', '#58a2ad', '#33739d', '#2a4683', '#221f52'].map((h) => new THREE.Color(h));
function rampAt(t) {
  t = Math.min(1, Math.max(0, t)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(t));
  return RAMP[i].clone().lerp(RAMP[i + 1], t - i);
}
{
  const cv = $('ramp'), cx = cv.getContext('2d');
  for (let x = 0; x < cv.width; x++) { cx.fillStyle = '#' + rampAt(x / (cv.width - 1)).getHexString(); cx.fillRect(x, 0, 1, cv.height); }
}

/* ---------------- buildings ---------------- */
const bldVS = `
  varying vec3 vP; varying vec3 vN; varying vec3 vL; varying float vUp;
  uniform vec3 uLight;
  void main(){
    vP = position; vUp = normal.y;
    vN = normalize(normalMatrix * normal);
    vL = normalize((viewMatrix * vec4(uLight, 0.0)).xyz);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const bldFS = `
  varying vec3 vP; varying vec3 vN; varying vec3 vL; varying float vUp;
  uniform vec3 uColor; uniform float uGround, uFloorH, uTopFloor, uPlane, uPlaneOn, uHi;
  void main(){
    float d = max(dot(normalize(vN), normalize(vL)), 0.0);
    bool roof = vUp > 0.5;
    vec3 c = uColor * (roof ? 1.02 : 0.6 + 0.42 * d);
    if (!roof) {
      float f = (vP.y - uGround) / uFloorH;
      float ln = 1.0 - clamp(abs(fract(f - 0.5) - 0.5) / max(fwidth(f), 1e-4) / 0.9, 0.0, 1.0);
      ln *= step(uGround + 0.3, vP.y) * step(vP.y, uTopFloor + 0.02);
      c = mix(c, c * 0.7, ln * 0.85);
    }
    if (uPlaneOn > 0.5 && vP.y > uPlane) {
      float s = step(0.5, fract((vP.x + vP.z + vP.y * 1.4) / 2.6));
      vec3 a = mix(vec3(0.85, 0.26, 0.16), vec3(0.97, 0.62, 0.48), s);
      c = a * (roof ? 1.0 : 0.72 + 0.3 * d);
    }
    c = mix(c, vec3(1.0, 0.98, 0.9), uHi * 0.22);
    gl_FragColor = vec4(c, 1.0);
  }`;

const bGroup = new THREE.Group();
world.add(bGroup);
const edgeMat = new THREE.LineBasicMaterial({ color: 0x23211d, transparent: true, opacity: 0.55 });
const edgeSel = new THREE.LineBasicMaterial({ color: 0x111111 });

function polyCentroid(ring) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length];
    const k = x0 * z1 - x1 * z0; a += k; cx += (x0 + x1) * k; cz += (z0 + z1) * k;
  }
  return a ? [cx / (3 * a), cz / (3 * a), Math.abs(a / 2)] : [ring[0][0], ring[0][1], 0];
}

const items = BLD.map((b) => {
  const cents = b.rings.map(polyCentroid);
  const big = cents.reduce((p, q) => (q[2] > p[2] ? q : p));
  const xs = b.rings.flat().map((p) => p[0]), zs = b.rings.flat().map((p) => p[1]);
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
  const uniforms = {
    uLight: { value: LIGHT }, uColor: { value: new THREE.Color() }, uGround: { value: b.g.med },
    uFloorH: { value: S.fh }, uTopFloor: { value: 0 }, uPlane: { value: S.ref }, uPlaneOn: { value: 1 }, uHi: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: bldVS, fragmentShader: bldFS, extensions: { derivatives: true } });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  const edges = new THREE.LineSegments(new THREE.BufferGeometry(), edgeMat);
  mesh.userData.item = null;
  bGroup.add(mesh, edges);
  const name = b.name || (b.dept ? b.dept : `Unnamed building ${b.id + 1}`);
  const it = { b, name, mesh, edges, uniforms, cx: big[0], cz: big[1], size, geomKey: '', label: null };
  mesh.userData.item = it;
  return it;
});

function surveyedFloors(b) { return b.floors.length ? Math.max(...b.floors) : null; }

function buildGeom(it, base, top) {
  const shapes = it.b.rings.map((ring, k) => {
    const s = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)));
    (it.b.holes[k] || []).forEach((h) => s.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z)))));
    return s;
  });
  const g = new THREE.ExtrudeGeometry(shapes, { depth: top - base, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, base, 0);
  return g;
}

/* ---------------- computation ---------------- */
let domain = [0, 50];
function compute() {
  for (const it of items) {
    const sf = surveyedFloors(it.b);
    const ov = S.overrides.get(it.b.id);
    it.floors = ov ?? sf ?? 1;
    it.unknown = sf == null;
    it.modified = ov != null && ov !== sf;
    it.ground = it.b.g.med;
    it.height = it.floors * S.fh + S.ra;
    it.roof = it.ground + it.height;
    it.delta = it.roof - S.ref;
    it.maxFloors = Math.max(0, Math.floor((S.ref - it.ground - S.ra) / S.fh + 1e-6));
    const key = `${it.roof.toFixed(3)}`;
    if (key !== it.geomKey) {
      it.geomKey = key;
      it.mesh.geometry.dispose(); it.edges.geometry.dispose();
      it.mesh.geometry = buildGeom(it, it.b.g.min - 0.6, it.roof);
      it.edges.geometry = new THREE.EdgesGeometry(it.mesh.geometry, 28);
    }
    it.uniforms.uFloorH.value = S.fh;
    it.uniforms.uTopFloor.value = it.ground + it.floors * S.fh;
  }
  const vals = items.map((it) => it[S.mode]);
  const lo = Math.floor(Math.min(...vals) / 5) * 5, hi = Math.ceil(Math.max(...vals) / 5) * 5;
  domain = [lo, hi === lo ? lo + 5 : hi];
  for (const it of items) it.uniforms.uColor.value.copy(rampAt((it[S.mode] - domain[0]) / (domain[1] - domain[0])));
  refreshPlane();
  $('calcSum').textContent = `${S.fh} m per floor`;
  renderLegend();
  renderTable();
  renderCard();
  renderRefStat();
  dirty = true;
}

function refreshPlane() {
  plane.position.y = S.ref;
  plane.visible = S.refOn;
  terrainUniforms.uPlane.value = S.ref;
  terrainUniforms.uPlaneOn.value = S.refOn ? 1 : 0;
  for (const it of items) { it.uniforms.uPlane.value = S.ref; it.uniforms.uPlaneOn.value = S.refOn ? 1 : 0; }
}

/* ---------------- UI: legend / stats ---------------- */
const fmt = (v, d = 1) => (v == null || Number.isNaN(v) ? 'n/a' : v.toFixed(d));
const sgn = (v) => (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(1);
const vsLimit = (v) => Math.abs(v) < 0.05 ? 'at the limit' : `${Math.abs(v).toFixed(1)} m ${v > 0 ? 'above' : 'below'} the limit`;

function renderLegend() {
  const [lo, hi] = domain, step = (hi - lo) / 5 >= 5 ? 10 : 5;
  const t = $('ticks'); t.innerHTML = '';
  for (let v = lo; v <= hi + 1e-6; v += step) {
    const s = document.createElement('span');
    s.style.left = `${((v - lo) / (hi - lo)) * 100}%`; s.textContent = v;
    t.appendChild(s);
  }
  $('legendCap').textContent = { roof: 'Top of building, metres above MSL', height: 'Building height from its own ground, metres', ground: 'Ground level where the building stands, metres above MSL' }[S.mode];
}

function renderRefStat() {
  const el = $('refStat');
  el.classList.toggle('off', !S.refOn);
  if (!S.refOn) { el.innerHTML = 'Switch on to compare buildings with a height limit.'; return; }
  const over = items.filter((it) => it.roof > S.ref);
  const top = items.reduce((p, q) => (q.roof > p.roof ? q : p));
  el.innerHTML = `<b>${over.length}</b> of ${items.length} buildings go above ${fmt(S.ref)} m.<br>` +
    `Highest building top: ${fmt(top.roof)} m (${esc(top.name)})`;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------------- table ---------------- */
const tbody = document.querySelector('#tbl tbody');
function renderTable() {
  const q = S.filter.trim().toLowerCase();
  const rows = items.filter((it) => !q || `${it.name} ${it.b.dept || ''} ${it.b.code || ''}`.toLowerCase().includes(q));
  rows.sort((a, b) => {
    const k = S.sortKey;
    if (k === 'name') return S.sortDir * a.name.localeCompare(b.name);
    return S.sortDir * (a[k] - b[k]);
  });
  $('count').textContent = `${rows.length}${rows.length !== items.length ? ' / ' + items.length : ''}`;
  tbody.innerHTML = rows.map((it) => {
    const c = '#' + it.uniforms.uColor.value.getHexString();
    const dc = S.refOn ? (it.delta > 0 ? 'pos' : 'neg') : 'neg';
    return `<tr data-id="${it.b.id}" class="${S.sel === it ? 'sel' : ''}">
      <td class="name" title="${esc(it.name)}"><span class="sw" style="background:${c}"></span>${esc(it.name)}</td>
      <td class="n">${it.modified ? `<span class="m">${it.floors}</span>` : it.floors}${it.unknown && !it.modified ? '?' : ''}</td>
      <td class="n">${fmt(it.ground)}</td>
      <td class="n"><b>${fmt(it.roof)}</b></td>
      <td class="n ${dc}">${S.refOn ? sgn(it.delta) : ''}</td></tr>`;
  }).join('');
  document.querySelectorAll('#tbl th').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.k === S.sortKey);
    th.classList.toggle('asc', th.dataset.k === S.sortKey && S.sortDir === 1);
  });
}
tbody.addEventListener('click', (e) => {
  const tr = e.target.closest('tr'); if (!tr) return;
  select(items.find((it) => it.b.id === +tr.dataset.id), true);
});
document.querySelectorAll('#tbl th').forEach((th) => th.addEventListener('click', () => {
  const k = th.dataset.k;
  if (S.sortKey === k) S.sortDir *= -1; else { S.sortKey = k; S.sortDir = k === 'name' ? 1 : -1; }
  renderTable();
}));
$('q').addEventListener('input', (e) => { S.filter = e.target.value; renderTable(); });

/* ---------------- selection card ---------------- */
function sectionSVG(it) {
  // small elevation section: MSL datum, ground, building, reference level
  const w = 104, h = 132, top = Math.max(domain[1], S.refOn ? S.ref + 3 : 0, it.roof + 3);
  const y = (v) => h - 12 - (v / top) * (h - 22);
  let s = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-size="9" font-family="inherit">`;
  s += `<rect x="0" y="${y(it.ground)}" width="${w}" height="${y(0) - y(it.ground)}" fill="#d9d3c4"/>`;
  s += `<line x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}" stroke="#7fa3ad" stroke-width="1.2"/>`;
  s += `<text x="${w - 2}" y="${y(0) + 9}" text-anchor="end" fill="#6f6a60">Sea level 0</text>`;
  for (let f = 0; f < it.floors; f++) {
    s += `<rect x="34" y="${y(it.ground + (f + 1) * S.fh)}" width="32" height="${y(it.ground + f * S.fh) - y(it.ground + (f + 1) * S.fh)}" fill="#${it.uniforms.uColor.value.getHexString()}" stroke="#23211d" stroke-width=".6"/>`;
  }
  s += `<rect x="34" y="${y(it.roof)}" width="32" height="${y(it.ground + it.floors * S.fh) - y(it.roof)}" fill="none" stroke="#23211d" stroke-width=".6" stroke-dasharray="2 1.5"/>`;
  if (S.refOn) {
    s += `<line x1="0" x2="${w}" y1="${y(S.ref)}" y2="${y(S.ref)}" stroke="#d9432a" stroke-width="1.2" stroke-dasharray="4 2"/>`;
    s += `<text x="2" y="${y(S.ref) - 3}" fill="#d9432a">limit ${fmt(S.ref)}</text>`;
  }
  return s + '</svg>';
}

function renderCard() {
  const el = $('card'), it = S.sel;
  if (!it) { el.hidden = true; el.innerHTML = ''; sideState(); return; }
  const b = it.b, sf = surveyedFloors(b);
  el.hidden = false;
  el.innerHTML = `
    <button class="close" id="cardClose" title="Close" aria-label="Close">&times;</button>
    <h3>${esc(it.name)}</h3>
    <div class="meta">${[b.dept, b.code ? 'Building no. ' + b.code : null, b.zone ? 'Zone ' + b.zone : null].filter(Boolean).map(esc).join(', ') || '&nbsp;'}</div>
    <div class="stack">
      ${sectionSVG(it)}
      <dl style="flex:1">
        <dt>Top height</dt><dd class="big ${S.refOn && it.delta > 0 ? 'over' : ''}">${fmt(it.roof)} m</dd>
        <dt>Ground level</dt><dd>${fmt(it.ground)} m</dd>
        <dt>Ground varies</dt><dd>${fmt(b.g.min)} to ${fmt(b.g.max)} m</dd>
        <dt>Building height</dt><dd>${fmt(it.height)} m</dd>
        ${S.refOn ? `<dt>Compared with limit</dt><dd class="${it.delta > 0 ? 'over' : ''}">${Math.abs(it.delta) < 0.05 ? 'Level with it' : `${Math.abs(it.delta).toFixed(1)} m ${it.delta > 0 ? 'above' : 'below'}`}</dd>
        <dt>Floors allowed</dt><dd>${it.maxFloors}</dd>` : ''}
      </dl>
    </div>
    <div class="whatif">
      <span class="lab">Try more or fewer floors ${it.modified ? '<span class="mod">(changed)</span>' : ''}</span>
      <button id="fMinus" title="One floor less">−</button><b>${it.floors}</b><button id="fPlus" title="One floor more">+</button>
      <button id="fReset" ${it.modified ? '' : 'disabled'}>Original: ${sf ?? 'not known'}</button>
    </div>
    ${b.floorsRaw && b.floorsRaw.includes(',') ? `<div class="note">This building has parts with ${esc(b.floorsRaw.replace(/,/g, ', '))} floors. The tallest part is shown.</div>` : ''}
    ${it.unknown ? '<div class="note">The number of floors is not recorded, so 1 floor is assumed.</div>' : ''}
    ${b.note ? `<div class="note">${esc(b.note)}</div>` : ''}`;
  $('fMinus').onclick = () => { S.overrides.set(b.id, Math.max(1, it.floors - 1)); compute(); };
  $('fPlus').onclick = () => { S.overrides.set(b.id, Math.min(30, it.floors + 1)); compute(); };
  $('fReset').onclick = () => { S.overrides.delete(b.id); compute(); };
  $('cardClose').onclick = () => select(null);
  sideState();
}

/* ---------------- selection / hover ---------------- */
function select(it, fly) {
  if (S.sel) { S.sel.edges.material = edgeMat; S.sel.uniforms.uHi.value = 0; }
  S.sel = it || null;
  if (S.sel) { S.sel.edges.material = edgeSel; S.sel.uniforms.uHi.value = 0.6; }
  renderCard(); renderTable();
  if (S.sel) {
    const tr = tbody.querySelector(`tr[data-id="${S.sel.b.id}"]`);
    if (tr) tr.scrollIntoView({ block: 'nearest' });
    if (fly) flyTo(S.sel);
  }
  dirty = true;
}

/* ---------------- camera moves ---------------- */
let anim = null;
function animateTo(pos, target, ms = 750) {
  anim = { t0: performance.now(), ms, p0: camera.position.clone(), q0: controls.target.clone(), p1: pos, q1: target };
}
function worldOf(x, y, z) { return new THREE.Vector3(x - CX, y * S.exag, z - CZ); }
function flyTo(it) {
  const tgt = worldOf(it.cx, (it.ground + it.roof) / 2, it.cz);
  const dir = camera.position.clone().sub(controls.target).normalize();
  if (dir.y < 0.35) { dir.y = 0.35; dir.normalize(); }
  const dist = Math.max(150, it.size * 3.5);
  animateTo(tgt.clone().add(dir.multiplyScalar(dist)), tgt);
}
function homeView(ms = 900) {
  const t = worldOf(CX - 58, 10, CZ - 36); // shifted so the campus sits right of the side panel
  animateTo(new THREE.Vector3(t.x - 300, 305, t.z + 485), t, ms);
}
function planView() {
  const t = worldOf(CX, 10, CZ);
  animateTo(new THREE.Vector3(t.x, 1050, t.z + 1), t);
}

/* ---------------- labels ---------------- */
const labelLayer = $('labels');
for (const it of items) {
  const d = document.createElement('div'); d.className = 'lb'; labelLayer.appendChild(d); it.label = d;
}
const tmpV = new THREE.Vector3();
function placeLabels() {
  const Wd = canvas.clientWidth, Hd = canvas.clientHeight;
  const placed = [];
  const order = [...items].sort((a, b) => (b === S.sel) - (a === S.sel) || b.roof - a.roof);
  for (const it of order) {
    const el = it.label;
    if (!S.labels && it !== S.sel) { el.style.display = 'none'; continue; }
    tmpV.copy(worldOf(it.cx, it.roof, it.cz)).project(camera);
    if (tmpV.z > 1 || Math.abs(tmpV.x) > 1.05 || Math.abs(tmpV.y) > 1.05) { el.style.display = 'none'; continue; }
    const x = (tmpV.x + 1) / 2 * Wd, y = (1 - tmpV.y) / 2 * Hd;
    const txt = fmt(it.roof) + ' m';
    if (el.textContent !== txt) el.textContent = txt;
    const w = txt.length * 6 + 8, h = 15;
    const r = [x - w / 2, y - h - 4, x + w / 2, y - 4];
    if (it !== S.sel && placed.some((p) => r[0] < p[2] + 2 && r[2] > p[0] - 2 && r[1] < p[3] + 1 && r[3] > p[1] - 1)) { el.style.display = 'none'; continue; }
    placed.push(r);
    el.style.display = 'block';
    el.className = 'lb' + (it === S.sel ? ' sel' : S.refOn && it.roof > S.ref ? ' over' : '');
    el.style.transform = `translate(${Math.round(r[0])}px,${Math.round(r[1])}px)`;
  }
  placeContourLabels(placed);
}

/* ---------------- contour labels ----------------
   Elevation figures set into the 5 m index contours, as on a survey plan:
   rotated to follow the line, always upright, and kept clear of buildings. */
const contourLabels = (() => {
  const near = (x, z, pad) => items.some((it) => {
    const r = it.size / 2 + pad;
    return Math.abs(x - it.cx) < r && Math.abs(z - it.cz) < r;
  });
  const out = [], step = 3;
  for (let lv = Math.ceil(META.zmin / 5) * 5 || 5; lv <= META.zmax; lv += 5) {
    if (lv <= 0) continue;
    const mine = [];
    for (let r = 0; r < H - step; r += step) for (let c = 0; c < W - step; c += step) {
      const a = zAt(c, r), b = zAt(c + step, r);
      if (Number.isNaN(a) || Number.isNaN(b) || (a - lv) * (b - lv) > 0 || a === b) continue;
      const x = (c + 0.5 + step * (lv - a) / (b - a)) * RES, z = (r + 0.5) * RES;
      const gx = (heightAt(x + 2, z) - heightAt(x - 2, z)) / 4, gz = (heightAt(x, z + 2) - heightAt(x, z - 2)) / 4;
      const gm = Math.hypot(gx, gz);
      if (!(gm > 0.04 && gm < 1.2)) continue;                     // a clear, not noisy, line
      // the line should run straight for a few metres either side, so the figure sits on it cleanly
      const tx = -gz / gm, tz = gx / gm;
      if (Math.abs(heightAt(x + tx * 5, z + tz * 5) - lv) > 0.45 || Math.abs(heightAt(x - tx * 5, z - tz * 5) - lv) > 0.45) continue;
      if (near(x, z, 10) || roadAt(x, z)) continue;
      if (mine.some((m) => Math.hypot(m.x - x, m.z - z) < 85) || out.some((m) => Math.hypot(m.x - x, m.z - z) < 22)) continue;
      mine.push({ x, z, lv, tx, tz });
    }
    out.push(...mine);
  }
  for (const m of out) {
    m.el = document.createElement('div'); m.el.className = 'cl'; m.el.textContent = m.lv;
    labelLayer.appendChild(m.el);
  }
  return out;
})();
const clA = new THREE.Vector3(), clB = new THREE.Vector3();
const toScreen = (v, Wd, Hd) => [(v.x + 1) / 2 * Wd, (1 - v.y) / 2 * Hd];
function placeContourLabels(placed) {
  const on = terrainUniforms.uContours.value > 0.5;
  const Wd = canvas.clientWidth, Hd = canvas.clientHeight;
  const meshes = items.map((it) => it.mesh);
  for (const m of contourLabels) {
    const el = m.el;
    if (!on) { el.style.display = 'none'; continue; }
    const p = worldOf(m.x, m.lv, m.z);
    clA.copy(p).project(camera);
    if (clA.z > 1 || Math.abs(clA.x) > 0.98 || Math.abs(clA.y) > 0.98) { el.style.display = 'none'; continue; }
    const [x, y] = toScreen(clA, Wd, Hd);
    const [x1, y1] = toScreen(clB.copy(worldOf(m.x + m.tx * 4, m.lv, m.z + m.tz * 4)).project(camera), Wd, Hd);
    const len = Math.hypot(x1 - x, y1 - y);
    if (len < 4) { el.style.display = 'none'; continue; }       // too far away to read
    let th = Math.atan2(y1 - y, x1 - x);
    // follow the line but never upside down
    if (th > Math.PI / 2) th -= Math.PI; else if (th < -Math.PI / 2) th += Math.PI;
    const r = [x - 10, y - 7, x + 10, y + 7];
    if (placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) { el.style.display = 'none'; continue; }
    // hidden behind a building?
    ray.set(camera.position, clB.copy(p).sub(camera.position).normalize());
    const dist = camera.position.distanceTo(p);
    const hit = ray.intersectObjects(meshes, false)[0];
    if (hit && hit.distance < dist - 2) { el.style.display = 'none'; continue; }
    placed.push(r);
    el.style.display = 'block';
    el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%) rotate(${th.toFixed(3)}rad)`;
  }
}

/* ---------------- picking / readout ---------------- */
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let mouse = null, downAt = null;
canvas.addEventListener('pointermove', (e) => { mouse = { x: e.offsetX, y: e.offsetY, cx: e.clientX, cy: e.clientY }; dirtyPick = true; });
canvas.addEventListener('pointerleave', () => { mouse = null; dirtyPick = true; });
canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (e.button !== 0 || !downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
  const hit = pickBuilding(e.offsetX, e.offsetY);
  select(hit, false);
});
canvas.addEventListener('dblclick', (e) => { const hit = pickBuilding(e.offsetX, e.offsetY); if (hit) select(hit, true); });

function setRay(x, y) {
  ndc.set(x / canvas.clientWidth * 2 - 1, -(y / canvas.clientHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
}
function pickBuilding(x, y) {
  setRay(x, y);
  const hits = ray.intersectObjects(items.map((it) => it.mesh), false);
  return hits.length ? hits[0].object.userData.item : null;
}
function pickGround(x, y) {
  setRay(x, y);
  const o = ray.ray.origin, d = ray.ray.direction;
  let prevAbove = true;
  for (let t = 0; t < 4000; t += t < 400 ? 0.7 : 2) {
    const px = o.x + d.x * t, py = o.y + d.y * t, pz = o.z + d.z * t;
    const lx = px + CX, lz = pz + CZ;
    const h = heightAt(lx, lz);
    if (!Number.isNaN(h) && py <= h * S.exag) return { e: META.originE + lx, n: META.originN - lz, z: h };
    if (py < (META.zmin - 10) * S.exag && d.y < 0) break;
    prevAbove = true;
  }
  return null;
}
let dirtyPick = false;
const tip = $('tip');
function updatePick() {
  if (!dirtyPick) return; dirtyPick = false;
  let hov = null;
  if (mouse) hov = pickBuilding(mouse.x, mouse.y);
  if (hov !== S.hover) {
    if (S.hover && S.hover !== S.sel) S.hover.uniforms.uHi.value = 0;
    S.hover = hov;
    if (hov && hov !== S.sel) hov.uniforms.uHi.value = 0.35;
    dirty = true;
  }
  if (hov) {
    tip.hidden = false;
    tip.innerHTML = `<b>${esc(hov.name)}</b><br><span class="r">${hov.floors} floor${hov.floors > 1 ? 's' : ''}, ground at ${fmt(hov.ground)} m<br>Top at ${fmt(hov.roof)} m above MSL${S.refOn ? `<br>${vsLimit(hov.delta)}` : ''}</span>`;
    const tx = Math.min(mouse.cx + 14, innerWidth - tip.offsetWidth - 8);
    tip.style.left = tx + 'px'; tip.style.top = (mouse.cy + 16) + 'px';
    canvas.style.cursor = 'pointer';
  } else {
    let rd = null;
    if (mouse && terrainUniforms.uRoadsOn.value) { const gp = pickGround(mouse.x, mouse.y); if (gp) rd = roadAt(gp.e - META.originE, META.originN - gp.n); }
    if (rd) {
      const r = rd;
      tip.hidden = false;
      tip.innerHTML = `<b>${esc(r.name || 'Unnamed road')}</b><br><span class="r">${ROAD_KIND[r.cls] || 'Road'}</span>`;
      tip.style.left = Math.min(mouse.cx + 14, innerWidth - tip.offsetWidth - 8) + 'px'; tip.style.top = (mouse.cy + 16) + 'px';
    } else tip.hidden = true;
    canvas.style.cursor = '';
  }
  const g = mouse ? pickGround(mouse.x, mouse.y) : null;
  $('readout').textContent = g ? `Ground level here: ${g.z.toFixed(2)} m above MSL` : 'Point at the ground to read its level';
}

/* ---------------- hud: north arrow + scale ---------------- */
function updateHud() {
  const az = controls.getAzimuthalAngle();
  $('needle').setAttribute('transform', `rotate(${(az * 180 / Math.PI).toFixed(2)})`);
  const flat = controls.getPolarAngle() < 0.12;
  const tilt = $('tilt');
  if (tilt.textContent !== (flat ? '3D' : '2D')) {
    tilt.textContent = flat ? '3D' : '2D';
    tilt.title = flat ? 'Switch to a tilted 3D view' : 'Switch to a flat view from above';
  }
  const dist = camera.position.distanceTo(controls.target);
  const mpp = 2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / canvas.clientHeight;
  const want = mpp * 80, p = Math.pow(10, Math.floor(Math.log10(want)));
  const nice = [1, 2, 5, 10].map((k) => k * p).filter((v) => v / mpp <= 110).pop() || p;
  $('scaleBar').style.width = (nice / mpp).toFixed(0) + 'px';
  $('scaleTxt').textContent = nice >= 1000 ? `${nice / 1000} km` : `${nice} m`;
}

/* compass, zoom and 2D/3D: keep the current centre, change only the camera around it */
function orbitTo({ az, polar, dist }, ms = 650) {
  const off = camera.position.clone().sub(controls.target);
  const sph = new THREE.Spherical().setFromVector3(off);
  if (az != null) {
    let d = az - sph.theta; d = Math.atan2(Math.sin(d), Math.cos(d)); sph.theta += d;
  }
  if (polar != null) sph.phi = polar;
  if (dist != null) sph.radius = THREE.MathUtils.clamp(dist, controls.minDistance, controls.maxDistance);
  sph.makeSafe();
  animateTo(controls.target.clone().add(new THREE.Vector3().setFromSpherical(sph)), controls.target.clone(), ms);
}
$('compass').onclick = () => orbitTo({ az: 0 });
$('zoomIn').onclick = () => orbitTo({ dist: camera.position.distanceTo(controls.target) / 1.6 }, 350);
$('zoomOut').onclick = () => orbitTo({ dist: camera.position.distanceTo(controls.target) * 1.6 }, 350);
$('tilt').onclick = () => {
  const flat = controls.getPolarAngle() < 0.12;
  orbitTo(flat ? { polar: 0.95 } : { polar: 0.001, az: 0 });
};

/* ---------------- controls wiring ---------------- */
function bindPair(numId, rangeId, key, after) {
  const n = $(numId), r = $(rangeId);
  const set = (v) => { v = parseFloat(v); if (Number.isNaN(v)) return; S[key] = v; n.value = v; r.value = v; (after || compute)(); };
  n.addEventListener('change', () => set(n.value));
  r.addEventListener('input', () => set(r.value));
}
bindPair('fh', 'fhR', 'fh');
bindPair('ra', 'raR', 'ra');
bindPair('ref', 'refR', 'ref');
$('refOn').addEventListener('change', (e) => { S.refOn = e.target.checked; compute(); });
$('mode').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  S.mode = b.dataset.m;
  document.querySelectorAll('#mode button').forEach((x) => x.classList.toggle('on', x === b));
  compute();
});
$('ex').addEventListener('input', (e) => {
  const old = S.exag; S.exag = +e.target.value; $('exV').textContent = S.exag === 1 ? 'Actual' : S.exag.toFixed(1) + ' times';
  world.scale.y = S.exag;
  controls.target.y *= S.exag / old;
  dirty = true;
});
$('lbl').addEventListener('change', (e) => { S.labels = e.target.checked; dirty = true; });
$('rds').addEventListener('change', (e) => { terrainUniforms.uRoadsOn.value = e.target.checked ? 1 : 0; dirtyPick = true; dirty = true; });
$('cnt').addEventListener('change', (e) => { terrainUniforms.uContours.value = e.target.checked ? 1 : 0; dirty = true; });
$('resetView').onclick = () => homeView();
$('csv').onclick = () => {
  const head = ['Building no.', 'Zone', 'Building', 'Department', 'Floors (recorded)', 'Floors (used)', 'Ground level (m above MSL)', 'Lowest ground (m)', 'Highest ground (m)',
    'Building height (m)', 'Top height (m above MSL)', 'Above (+) or below (-) limit (m)', 'Floors allowed under limit'];
  const q = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
  const lines = [...items].sort((a, b) => b.roof - a.roof).map((it) => [it.b.code, it.b.zone, it.name, it.b.dept, it.b.floorsRaw, it.floors,
    it.ground.toFixed(2), it.b.g.min.toFixed(2), it.b.g.max.toFixed(2), it.height.toFixed(2), it.roof.toFixed(2),
    S.refOn ? it.delta.toFixed(2) : '', S.refOn ? it.maxFloors : ''].map(q).join(','));
  const txt = `Height of one floor: ${S.fh} m. Extra height for roof: ${S.ra} m. Height limit: ${S.refOn ? S.ref + ' m above MSL (mean sea level)' : 'off'}.\n` + head.join(',') + '\n' + lines.join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv' }));
  a.download = 'UoM_building_heights.csv'; a.click();
};
addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!$('help').hidden) toggle('help', 'helpBtn', false); else select(null); } });
function toggle(panelId, btnId, force) {
  const p = $(panelId), open = force ?? p.hidden;
  p.hidden = !open; $(btnId).setAttribute('aria-expanded', String(open));
  sideState();
}
function sideState() {
  $('app').classList.toggle('side-open', !$('card').hidden || !$('listPanel').hidden || !$('help').hidden);
}
$('listBtn').onclick = () => { toggle('listPanel', 'listBtn'); if (!$('listPanel').hidden && S.sel) tbody.querySelector(`tr[data-id="${S.sel.b.id}"]`)?.scrollIntoView({ block: 'nearest' }); };
$('helpBtn').onclick = () => toggle('help', 'helpBtn');
$('listCount').textContent = items.length;
{ // first-use hint: fades after the first interaction with the map, or after 10 s
  const hint = $('hint'); let gone = false;
  const hide = () => { if (gone) return; gone = true; hint.classList.add('gone'); setTimeout(() => (hint.hidden = true), 600); };
  canvas.addEventListener('pointerdown', () => setTimeout(hide, 1500), { once: true });
  canvas.addEventListener('wheel', () => setTimeout(hide, 1500), { once: true, passive: true });
  setTimeout(hide, 10000);
}

/* ---------------- loop ---------------- */
let dirty = true;
controls.addEventListener('change', () => { dirty = true; });
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix(); dirty = true;
}
addEventListener('resize', resize);

function frame(now) {
  requestAnimationFrame(frame);
  if (anim) {
    let k = Math.min(1, (now - anim.t0) / anim.ms); const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    camera.position.lerpVectors(anim.p0, anim.p1, e);
    controls.target.lerpVectors(anim.q0, anim.q1, e);
    if (k >= 1) anim = null;
    dirty = true;
  }
  controls.update();
  updatePick();
  if (!dirty) return;
  dirty = false;
  renderer.render(scene, camera);
  placeLabels();
  updateHud();
}

resize();
compute();
{
  const t = worldOf(CX - 58, 10, CZ - 36);
  camera.position.set(t.x - 300, 305, t.z + 485);
  controls.target.copy(t);
}
requestAnimationFrame(frame);
window.__app = { S, items, compute, select };
