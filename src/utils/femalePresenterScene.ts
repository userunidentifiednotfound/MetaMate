import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export type PresenterCameraPreset = 'portrait' | 'desk' | 'orbit';
export type PresenterStudioTheme = 'executive' | 'daylight' | 'keynote';

export interface PresenterDriveState {
  isSpeaking: boolean;
  isListening: boolean;
  isPresentingDemo: boolean;
  isMuted: boolean;
  isPaused: boolean;
  /** 0..1 overall audio amplitude from real AnalyserNode (or 0 if silent) */
  audioLevel: number;
  /** 0..1 low-mid vowel openness band */
  vowelOpenness: number;
  /** 0..1 higher formant width band */
  lipSpread: number;
  /** 0..1 human speaker mic level so she nods attentively while listening */
  listenerRms: number;
}

export interface FemalePresenterRig {
  canvas: HTMLCanvasElement;
  setCameraPreset: (preset: PresenterCameraPreset) => void;
  setStudioTheme: (theme: PresenterStudioTheme) => void;
  setDriveState: (next: Partial<PresenterDriveState>) => void;
  resize: (width: number, height: number) => void;
  triggerGreetingWave: () => void;
  dispose: () => void;
}

// Reusable scratch math objects (zero per-frame GC allocation)
const _targetCamPos = new THREE.Vector3();
const _targetLookAt = new THREE.Vector3();
const _currentLookAt = new THREE.Vector3(0, 1.48, 0);

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------
// PROCEDURAL PBR TEXTURES (ZERO EXTERNAL ASSETS / ZERO 404s)
// ---------------------------------------------------------------------------

function createSkinAlbedoTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  // Warm natural skin base gradient (rich peach-olive studio warmth, avoids washed-out highlight)
  const baseGrad = ctx.createLinearGradient(0, 0, 0, 512);
  baseGrad.addColorStop(0, '#dfa989');
  baseGrad.addColorStop(0.5, '#d89f7e');
  baseGrad.addColorStop(1, '#c98b6c');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, 512, 512);

  // Soft warm cheek blush on UV front face region (u ~ 0.25 is +Z on SphereGeometry)
  const drawBlush = (cx: number, cy: number, r: number, alpha: number) => {
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    g.addColorStop(0, `rgba(202, 88, 82, ${alpha})`);
    g.addColorStop(1, 'rgba(202, 88, 82, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  };
  drawBlush(512 * 0.205, 512 * 0.56, 46, 0.34);
  drawBlush(512 * 0.295, 512 * 0.56, 46, 0.34);

  // Subtle under-cheekbone & jaw contour for realistic facial depth
  const jawShade = ctx.createRadialGradient(512 * 0.25, 512 * 0.72, 18, 512 * 0.25, 512 * 0.72, 95);
  jawShade.addColorStop(0, 'rgba(135, 76, 55, 0.16)');
  jawShade.addColorStop(1, 'rgba(135, 76, 55, 0)');
  ctx.fillStyle = jawShade;
  ctx.fillRect(0, 260, 512, 252);

  // Soft warm forehead/nose-bridge highlight
  const noseHi = ctx.createRadialGradient(512 * 0.25, 512 * 0.43, 4, 512 * 0.25, 512 * 0.43, 62);
  noseHi.addColorStop(0, 'rgba(255, 224, 200, 0.28)');
  noseHi.addColorStop(1, 'rgba(255, 224, 200, 0)');
  ctx.fillStyle = noseHi;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle realistic micro skin grain
  for (let i = 0; i < 4500; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const warm = Math.random() > 0.5;
    ctx.fillStyle = warm ? 'rgba(255,235,220,0.03)' : 'rgba(140,85,60,0.03)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createIrisTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const cx = 128;
  const cy = 128;

  // Sclera outer fill
  ctx.fillStyle = '#f3efea';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle sclera ambient edge shading
  const scleraGrad = ctx.createRadialGradient(cx, cy, 56, cx, cy, 128);
  scleraGrad.addColorStop(0, 'rgba(255,255,255,0)');
  scleraGrad.addColorStop(1, 'rgba(196,182,178,0.48)');
  ctx.fillStyle = scleraGrad;
  ctx.fillRect(0, 0, 256, 256);

  // Larger expressive limbal ring
  ctx.beginPath();
  ctx.arc(cx, cy, 70, 0, Math.PI * 2);
  ctx.fillStyle = '#1f150e';
  ctx.fill();

  // Warm hazel-amber iris body
  const irisGrad = ctx.createRadialGradient(cx, cy, 18, cx, cy, 66);
  irisGrad.addColorStop(0, '#cf9145');
  irisGrad.addColorStop(0.45, '#8a5628');
  irisGrad.addColorStop(0.84, '#45301d');
  irisGrad.addColorStop(1, '#21170f');
  ctx.beginPath();
  ctx.arc(cx, cy, 65, 0, Math.PI * 2);
  ctx.fillStyle = irisGrad;
  ctx.fill();

  // Radial iris fibers
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < 84; i++) {
    ctx.rotate((Math.PI * 2) / 84);
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(235, 188, 114, 0.34)' : 'rgba(54, 34, 18, 0.32)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(22, 0);
    ctx.lineTo(60 + (i % 4), 0);
    ctx.stroke();
  }
  ctx.restore();

  // Deep pupil
  ctx.beginPath();
  ctx.arc(cx, cy, 27, 0, Math.PI * 2);
  ctx.fillStyle = '#09090b';
  ctx.fill();

  // Crisp studio catchlights (makes eyes feel alive immediately)
  ctx.beginPath();
  ctx.ellipse(cx - 17, cy - 18, 10, 8, -0.3, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx + 15, cy + 14, 4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 245, 232, 0.55)';
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createHairStrandTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#4a2d1f');
  grad.addColorStop(0.45, '#633d29');
  grad.addColorStop(0.85, '#472a1c');
  grad.addColorStop(1, '#321c12');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 650; i++) {
    const x = (i / 650) * 512 + (Math.random() - 0.5) * 3;
    const isHighlight = i % 6 === 0;
    ctx.strokeStyle = isHighlight
      ? 'rgba(168, 114, 76, 0.30)'
      : i % 3 === 0
        ? 'rgba(38, 22, 14, 0.32)'
        : 'rgba(112, 70, 46, 0.22)';
    ctx.lineWidth = isHighlight ? 1.6 : 1.1;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + 4, 170, x - 4, 340, x + 2, 512);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createBlazerFabricTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1f232b';
  ctx.fillRect(0, 0, 256, 256);

  // Fine executive herringbone / twill weave
  for (let y = 0; y < 256; y += 4) {
    for (let x = 0; x < 256; x += 4) {
      const diag = ((x + y) % 8 === 0);
      ctx.fillStyle = diag ? 'rgba(255,255,255,0.038)' : 'rgba(0,0,0,0.09)';
      ctx.fillRect(x, y, 2, 2);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createWoodSlatTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#241b15';
  ctx.fillRect(0, 0, 512, 512);

  const slatCount = 16;
  const slatW = 512 / slatCount;
  for (let i = 0; i < slatCount; i++) {
    const x = i * slatW;
    const g = ctx.createLinearGradient(x, 0, x + slatW - 5, 0);
    g.addColorStop(0, '#6a4b35');
    g.addColorStop(0.5, '#825d42');
    g.addColorStop(1, '#583d2a');
    ctx.fillStyle = g;
    ctx.fillRect(x + 2, 0, slatW - 6, 512);

    // Subtle vertical wood grain
    ctx.strokeStyle = 'rgba(42, 25, 14, 0.22)';
    ctx.lineWidth = 1;
    for (let k = 0; k < 5; k++) {
      const gx = x + 4 + ((k + 0.5) / 5) * (slatW - 10);
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx + Math.sin(i + k) * 2, 512);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// SCULPTED FEMALE HEAD GEOMETRY (ANATOMICAL VERTEX DEFORMATION)
// ---------------------------------------------------------------------------

function createSculptedHeadGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.118, 56, 44);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ny = y / 0.118; // -1 (chin) to +1 (crown)
    const nx = x / 0.118;
    const nz = z / 0.118;

    // 1. Balanced feminine oval cranial proportion (natural forehead-to-chin ratio)
    y *= 1.11;

    // 2. Refined cheekbone width & cranial depth
    x *= 0.92;
    z *= 0.95;

    // 3. Slender tapered feminine jawline & soft rounded chin
    if (ny < -0.02) {
      const jawT = Math.min(1, (-0.02 - ny) / 0.98);
      const taper = 1 - jawT * 0.29;
      x *= taper;
      // Gentle forward chin balance (no over-elongation)
      if (nz > 0.12 && ny < -0.52) {
        const chinFactor = Math.max(0, (-0.52 - ny) / 0.48) * Math.max(0, nz);
        z += chinFactor * 0.011;
      }
      // Subtle under-jaw tuck at back
      if (nz < -0.1) {
        z *= 1 - jawT * 0.14;
      }
    }

    // 4. Gentle cheekbone fullness (high cheekbones)
    if (nz > 0.15 && ny > -0.22 && ny < 0.25) {
      const cheekY = 1 - Math.abs(ny - 0.0) / 0.25;
      const cheekX = Math.exp(-Math.pow((Math.abs(nx) - 0.56) / 0.26, 2));
      const cheekBump = Math.max(0, cheekY) * cheekX * Math.max(0, nz);
      x += Math.sign(x) * cheekBump * 0.0065;
      z += cheekBump * 0.0075;
    }

    // 5. Gentle orbital / eye-socket indentation so eyes nest naturally
    if (nz > 0.45 && ny > 0.02 && ny < 0.38) {
      const eyeY = Math.exp(-Math.pow((ny - 0.19) / 0.13, 2));
      const eyeX = Math.exp(-Math.pow((Math.abs(nx) - 0.34) / 0.19, 2));
      const socket = eyeY * eyeX * Math.max(0, (nz - 0.45) / 0.55);
      z -= socket * 0.011;
    }

    // 6. Subtle brow ridge and smooth forehead
    if (nz > 0.45 && ny > 0.30 && ny < 0.58) {
      const brow = Math.exp(-Math.pow((ny - 0.40) / 0.11, 2)) * Math.exp(-Math.pow(nx / 0.65, 2));
      z += brow * 0.0035;
    }

    // 7. Gentle philtrum / mouth-area mound
    if (nz > 0.55 && ny > -0.58 && ny < -0.18) {
      const muzzleY = Math.exp(-Math.pow((ny + 0.36) / 0.18, 2));
      const muzzleX = Math.exp(-Math.pow(nx / 0.42, 2));
      z += muzzleY * muzzleX * 0.007;
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// MAIN 3D FEMALE PRESENTER BUILDER
// ---------------------------------------------------------------------------

export function createFemalePresenterScene(
  container: HTMLElement,
  initialPreset: PresenterCameraPreset = 'portrait',
  initialTheme: PresenterStudioTheme = 'executive'
): FemalePresenterRig {
  const isSoftwareGl = detectSoftwareWebGL();
  const width = Math.max(240, container.clientWidth || 640);
  const height = Math.max(180, container.clientHeight || 360);

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
    alpha: false,
  });
  renderer.setSize(width, height, false);
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';

  container.innerHTML = '';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#18191f');
  scene.fog = new THREE.FogExp2('#18191f', 0.085);

  // Mandatory Studio PBR Environment Map (RoomEnvironment, gently scaled so skin stays dimensional)
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.52;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(30, width / height, 0.1, 30);
  camera.position.set(0, 1.54, 1.18);
  camera.lookAt(0, 1.48, 0);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableZoom = true;
  controls.minDistance = 0.72;
  controls.maxDistance = 2.4;
  controls.minPolarAngle = Math.PI * 0.34;
  controls.maxPolarAngle = Math.PI * 0.62;
  controls.minAzimuthAngle = -Math.PI * 0.36;
  controls.maxAzimuthAngle = Math.PI * 0.36;
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.06;
  controls.target.copy(_currentLookAt);
  controls.enabled = initialPreset === 'orbit';

  let userControlling = false;
  controls.addEventListener('start', () => {
    userControlling = true;
  });

  // -------------------------------------------------------------------------
  // STUDIO 3-POINT + HEMISPHERE LIGHTING RIG (SCULPTURAL 35° KEY ANGLE)
  // -------------------------------------------------------------------------
  const hemiLight = new THREE.HemisphereLight('#d8e6ff', '#3a2b22', 0.56);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight('#ffeedd', 1.58);
  keyLight.position.set(1.85, 2.25, 1.55);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 0.4;
  keyLight.shadow.camera.far = 8;
  keyLight.shadow.camera.left = -1.6;
  keyLight.shadow.camera.right = 1.6;
  keyLight.shadow.camera.top = 1.6;
  keyLight.shadow.camera.bottom = -1.6;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight('#b9d6ff', 0.58);
  fillLight.position.set(-2.0, 1.65, 1.15);
  scene.add(fillLight);

  // Warm MetaMate rim light separating hair & shoulders cleanly from studio wall
  const rimLight = new THREE.SpotLight('#ff9a52', 2.2, 9, Math.PI / 3.2, 0.75, 1.5);
  rimLight.position.set(-1.1, 2.35, -1.35);
  rimLight.target.position.set(0, 1.42, 0);
  scene.add(rimLight);
  scene.add(rimLight.target);

  const practicalAccentLight = new THREE.PointLight('#ff8c42', 1.25, 4.5, 2);
  practicalAccentLight.position.set(0.95, 1.65, -0.78);
  scene.add(practicalAccentLight);

  // -------------------------------------------------------------------------
  // PROCEDURAL TEXTURES & MATERIALS
  // -------------------------------------------------------------------------
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const skinTex = createSkinAlbedoTexture(maxAniso);
  const irisTex = createIrisTexture(maxAniso);
  const hairTex = createHairStrandTexture(maxAniso);
  const blazerTex = createBlazerFabricTexture(maxAniso);
  const woodTex = createWoodSlatTexture(maxAniso);

  const skinMat = new THREE.MeshPhysicalMaterial({
    map: skinTex,
    color: new THREE.Color('#f2d6c4'),
    roughness: 0.62,
    metalness: 0.0,
    sheen: 0.32,
    sheenRoughness: 0.68,
    sheenColor: new THREE.Color('#ffb89c'),
    clearcoat: 0.04,
    clearcoatRoughness: 0.5,
  });

  const lipMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#b64c4a'),
    roughness: 0.28,
    metalness: 0.0,
    clearcoat: 0.48,
    clearcoatRoughness: 0.22,
    sheen: 0.28,
    sheenColor: new THREE.Color('#ec8f89'),
  });

  const innerMouthMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#3a1416'),
    roughness: 0.85,
    metalness: 0.0,
  });

  const teethMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#f7f4ee'),
    roughness: 0.25,
    metalness: 0.0,
  });

  const eyeMat = new THREE.MeshPhysicalMaterial({
    map: irisTex,
    roughness: 0.06,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
  });

  const hairMat = new THREE.MeshPhysicalMaterial({
    map: hairTex,
    color: new THREE.Color('#6b4430'),
    roughness: 0.72,
    metalness: 0.0,
    sheen: 0.34,
    sheenRoughness: 0.62,
    sheenColor: new THREE.Color('#b57d56'),
  });

  const browMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#281912'),
    roughness: 0.72,
    metalness: 0.02,
  });

  const lashMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#140d0a'),
    roughness: 0.55,
    metalness: 0.05,
  });

  const blazerMat = new THREE.MeshPhysicalMaterial({
    map: blazerTex,
    color: new THREE.Color('#252a34'),
    roughness: 0.82,
    metalness: 0.04,
    sheen: 0.32,
    sheenRoughness: 0.7,
    sheenColor: new THREE.Color('#4a5568'),
  });

  const lapelMat = new THREE.MeshPhysicalMaterial({
    map: blazerTex,
    color: new THREE.Color('#1c2028'),
    roughness: 0.68,
    metalness: 0.08,
    sheen: 0.4,
    sheenColor: new THREE.Color('#64748b'),
  });

  const blouseMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#f4efe9'),
    roughness: 0.44,
    metalness: 0.0,
    sheen: 0.55,
    sheenRoughness: 0.35,
    sheenColor: new THREE.Color('#ffffff'),
  });

  const goldMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#e6b96c'),
    metalness: 0.94,
    roughness: 0.17,
    clearcoat: 0.4,
  });

  const orangeAccentMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ff6b1a'),
    emissive: new THREE.Color('#ff6b1a'),
    emissiveIntensity: 0.45,
    roughness: 0.32,
    metalness: 0.2,
  });

  // -------------------------------------------------------------------------
  // STUDIO ARCHITECTURAL OFFICE ENVIRONMENT (BACKGROUND DEPTH)
  // -------------------------------------------------------------------------
  const studioGroup = new THREE.Group();
  scene.add(studioGroup);

  const backWallMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#20232c'),
    roughness: 0.88,
    metalness: 0.05,
  });
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 4.5), backWallMat);
  backWall.position.set(0, 1.5, -1.25);
  backWall.receiveShadow = true;
  studioGroup.add(backWall);

  // Fluted architectural walnut wood acoustic panel on right background
  const woodPanelMat = new THREE.MeshStandardMaterial({
    map: woodTex,
    roughness: 0.72,
    metalness: 0.05,
  });
  const woodPanel = new THREE.Mesh(new THREE.BoxGeometry(1.75, 2.8, 0.05), woodPanelMat);
  woodPanel.position.set(0.95, 1.48, -1.21);
  studioGroup.add(woodPanel);

  // Warm vertical recessed architectural LED bar along the wood panel edge
  const ledStripMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffbe8a'),
    emissive: new THREE.Color('#ff8e47'),
    emissiveIntensity: 1.85,
    roughness: 0.2,
  });
  const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(0.018, 2.35, 0.02), ledStripMat);
  ledStrip.position.set(0.06, 1.48, -1.19);
  studioGroup.add(ledStrip);

  // Minimalist floating studio shelf + ceramic planter + soft foliage on left background
  const shelfMat = new THREE.MeshStandardMaterial({ color: '#2b2e38', roughness: 0.65, metalness: 0.15 });
  const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.036, 0.24), shelfMat);
  shelf.position.set(-0.92, 1.32, -1.08);
  studioGroup.add(shelf);

  const potMat = new THREE.MeshStandardMaterial({ color: '#e6dfd6', roughness: 0.6, metalness: 0.02 });
  const potProfile = [
    new THREE.Vector2(0.0, 0),
    new THREE.Vector2(0.065, 0),
    new THREE.Vector2(0.085, 0.09),
    new THREE.Vector2(0.072, 0.16),
    new THREE.Vector2(0.062, 0.16),
  ];
  const pot = new THREE.Mesh(new THREE.LatheGeometry(potProfile, 24), potMat);
  pot.position.set(-0.74, 1.34, -1.06);
  studioGroup.add(pot);

  const leafMat = new THREE.MeshStandardMaterial({ color: '#3b6a4e', roughness: 0.52, metalness: 0.02 });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(Math.cos(a) * 0.06, 0.14 + (i % 3) * 0.04, Math.sin(a) * 0.06),
      new THREE.Vector3(Math.cos(a) * 0.14, 0.19 + (i % 2) * 0.05, Math.sin(a) * 0.14),
    ]);
    const leaf = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.014, 6, false), leafMat);
    leaf.scale.set(1, 1, 0.45);
    leaf.position.set(-0.74, 1.48, -1.06);
    studioGroup.add(leaf);
  }

  // Minimalist framed architectural glass/artwork on left wall
  const artFrame = new THREE.Mesh(
    new THREE.BoxGeometry(0.56, 0.72, 0.025),
    new THREE.MeshStandardMaterial({ color: '#15171d', roughness: 0.4, metalness: 0.4 })
  );
  artFrame.position.set(-1.12, 1.88, -1.21);
  studioGroup.add(artFrame);
  const artMatte = new THREE.Mesh(
    new THREE.PlaneGeometry(0.49, 0.65),
    new THREE.MeshStandardMaterial({ color: '#2b2f3a', roughness: 0.85 })
  );
  artMatte.position.set(-1.12, 1.88, -1.196);
  studioGroup.add(artMatte);

  // Executive Desk Surface in foreground (visible in Studio Desk / Orbit modes)
  const deskMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#272422'),
    roughness: 0.36,
    metalness: 0.08,
    clearcoat: 0.25,
    clearcoatRoughness: 0.28,
  });
  const desk = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.06, 0.85), deskMat);
  desk.position.set(0, 0.86, 0.32);
  desk.receiveShadow = true;
  studioGroup.add(desk);

  // Sleek anodized laptop edge on desk right-foreground for authentic live-call realism
  const laptopBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.012, 0.25),
    new THREE.MeshStandardMaterial({ color: '#2f343d', roughness: 0.28, metalness: 0.85 })
  );
  laptopBase.position.set(0.32, 0.898, 0.34);
  laptopBase.rotation.y = -0.32;
  studioGroup.add(laptopBase);

  // -------------------------------------------------------------------------
  // COMPOSITE ARTICULATED 3D FEMALE PRESENTER CHARACTER ("ARIA")
  // -------------------------------------------------------------------------
  const characterRoot = new THREE.Group();
  characterRoot.position.set(0, 0, 0);
  scene.add(characterRoot);

  // Upper Torso & Breathing Group
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 0.92, 0);
  characterRoot.add(torsoGroup);

  // Sculpted Torso Core (tailored waist to chest) using LatheGeometry
  const torsoProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.145, 0.0),
    new THREE.Vector2(0.132, 0.14),
    new THREE.Vector2(0.158, 0.27),
    new THREE.Vector2(0.188, 0.37),
    new THREE.Vector2(0.165, 0.43),
    new THREE.Vector2(0.082, 0.45),
    new THREE.Vector2(0.0, 0.45),
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoProfile, 36);
  torsoGeo.scale(1.18, 1.0, 0.68);
  const torsoMesh = new THREE.Mesh(torsoGeo, blazerMat);
  torsoMesh.castShadow = true;
  torsoMesh.receiveShadow = true;
  torsoGroup.add(torsoMesh);

  // Smooth tailored feminine shoulders seamlessly angled into torso & sleeves
  const shoulderGeo = new THREE.SphereGeometry(0.056, 24, 20);
  shoulderGeo.scale(1.18, 0.68, 0.85);
  const leftShoulderCap = new THREE.Mesh(shoulderGeo, blazerMat);
  leftShoulderCap.position.set(-0.182, 0.376, -0.005);
  leftShoulderCap.rotation.z = 0.34;
  leftShoulderCap.castShadow = true;
  torsoGroup.add(leftShoulderCap);

  const rightShoulderCap = new THREE.Mesh(shoulderGeo, blazerMat);
  rightShoulderCap.position.set(0.182, 0.376, -0.005);
  rightShoulderCap.rotation.z = -0.34;
  rightShoulderCap.castShadow = true;
  torsoGroup.add(rightShoulderCap);

  // Ivory silk V-neck blouse insert tapering cleanly inward inside blazer lapels
  const blouseGeo = new THREE.CylinderGeometry(0.068, 0.036, 0.20, 24, 1, false, -Math.PI * 0.32, Math.PI * 0.64);
  const blouseMesh = new THREE.Mesh(blouseGeo, blouseMat);
  blouseMesh.position.set(0, 0.335, 0.056);
  blouseMesh.scale.set(1.04, 1.0, 0.96);
  torsoGroup.add(blouseMesh);

  // Sculpted tailored blazer lapels framing the V-neck smoothly
  const buildLapel = (side: -1 | 1) => {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0.01);
    shape.lineTo(side * 0.048, 0.165);
    shape.lineTo(side * 0.084, 0.145);
    shape.lineTo(side * 0.068, 0.105);
    shape.lineTo(side * 0.088, 0.085);
    shape.lineTo(side * 0.012, -0.015);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: 0.012,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.004,
      bevelSegments: 2,
    });
    const m = new THREE.Mesh(g, lapelMat);
    m.position.set(side * 0.006, 0.252, 0.114);
    m.rotation.y = side * -0.26;
    m.rotation.x = -0.14;
    m.castShadow = true;
    return m;
  };
  torsoGroup.add(buildLapel(-1));
  torsoGroup.add(buildLapel(1));

  // Subtle signature MetaMate lapel pin on left lapel
  const lapelPinGroup = new THREE.Group();
  lapelPinGroup.position.set(0.072, 0.335, 0.116);
  lapelPinGroup.rotation.y = -0.32;
  const pinRing = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.004, 18), goldMat);
  pinRing.rotation.x = Math.PI / 2;
  lapelPinGroup.add(pinRing);
  const pinCore = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.0055, 16), orangeAccentMat);
  pinCore.rotation.x = Math.PI / 2;
  lapelPinGroup.add(pinCore);
  torsoGroup.add(lapelPinGroup);

  // Exposed upper chest / collarbone V-skin area + delicate gold pendant necklace
  const collarSkin = new THREE.Mesh(new THREE.SphereGeometry(0.072, 24, 18), skinMat);
  collarSkin.scale.set(1.22, 0.72, 0.85);
  collarSkin.position.set(0, 0.425, 0.02);
  torsoGroup.add(collarSkin);

  const chainCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.056, 0.448, 0.02),
    new THREE.Vector3(-0.042, 0.402, 0.068),
    new THREE.Vector3(0, 0.376, 0.088),
    new THREE.Vector3(0.042, 0.402, 0.068),
    new THREE.Vector3(0.056, 0.448, 0.02),
  ]);
  const necklaceChain = new THREE.Mesh(new THREE.TubeGeometry(chainCurve, 28, 0.0022, 8, false), goldMat);
  torsoGroup.add(necklaceChain);

  const pendant = new THREE.Mesh(new THREE.OctahedronGeometry(0.0095, 1), goldMat);
  pendant.scale.set(0.85, 1.25, 0.42);
  pendant.position.set(0, 0.368, 0.091);
  torsoGroup.add(pendant);

  // Articulated Arms & Expressive Hands (Left & Right)
  const buildArm = (side: -1 | 1) => {
    const shoulderPivot = new THREE.Group();
    shoulderPivot.position.set(side * 0.194, 0.365, -0.005);

    const upperArmGeo = new THREE.CylinderGeometry(0.048, 0.039, 0.27, 18);
    const upperArm = new THREE.Mesh(upperArmGeo, blazerMat);
    upperArm.position.set(0, -0.13, 0);
    upperArm.castShadow = true;
    shoulderPivot.add(upperArm);

    const elbowPivot = new THREE.Group();
    elbowPivot.position.set(0, -0.26, 0);
    shoulderPivot.add(elbowPivot);

    const forearmGeo = new THREE.CylinderGeometry(0.038, 0.029, 0.24, 18);
    const forearm = new THREE.Mesh(forearmGeo, blazerMat);
    forearm.position.set(0, -0.115, 0);
    forearm.castShadow = true;
    elbowPivot.add(forearm);

    // Subtle ivory cuff + gold bracelet
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.03, 0.022, 16), blouseMat);
    cuff.position.set(0, -0.232, 0);
    elbowPivot.add(cuff);

    if (side === 1) {
      const bracelet = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.0032, 10, 24), goldMat);
      bracelet.rotation.x = Math.PI / 2;
      bracelet.position.set(0, -0.246, 0);
      elbowPivot.add(bracelet);
    }

    // Stylized graceful hand + fingers
    const handGroup = new THREE.Group();
    handGroup.position.set(0, -0.258, 0);
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.03, 14, 12), skinMat);
    palm.scale.set(0.85, 1.12, 0.45);
    palm.position.set(0, -0.015, 0);
    handGroup.add(palm);

    for (let f = 0; f < 4; f++) {
      const finger = new THREE.Mesh(new THREE.CapsuleGeometry(0.0055, 0.032, 4, 8), skinMat);
      finger.position.set((f - 1.5) * 0.012, -0.052 + Math.abs(f - 1.5) * 0.004, 0.003);
      finger.rotation.x = 0.22;
      handGroup.add(finger);
    }
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.006, 0.024, 4, 8), skinMat);
    thumb.position.set(-side * 0.025, -0.026, 0.008);
    thumb.rotation.z = side * 0.55;
    handGroup.add(thumb);

    elbowPivot.add(handGroup);

    // Default relaxed executive seated pose (arms angled gently forward to desk)
    shoulderPivot.rotation.set(-0.22, 0, side * 0.14);
    elbowPivot.rotation.set(-1.12, 0, -side * 0.28);

    return { shoulderPivot, elbowPivot, handGroup };
  };

  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);
  torsoGroup.add(leftArm.shoulderPivot);
  torsoGroup.add(rightArm.shoulderPivot);

  // -------------------------------------------------------------------------
  // NECK & HEAD PIVOT HIERARCHY
  // -------------------------------------------------------------------------
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 0.44, 0.005);
  torsoGroup.add(neckPivot);

  const neckProfile = [
    new THREE.Vector2(0.058, 0.0),
    new THREE.Vector2(0.049, 0.04),
    new THREE.Vector2(0.046, 0.095),
    new THREE.Vector2(0.049, 0.125),
  ];
  const neckMesh = new THREE.Mesh(new THREE.LatheGeometry(neckProfile, 24), skinMat);
  neckMesh.castShadow = true;
  neckPivot.add(neckMesh);

  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.185, 0.01);
  neckPivot.add(headPivot);

  // Sculpted Head Mesh
  const headGeo = createSculptedHeadGeometry();
  const headMesh = new THREE.Mesh(headGeo, skinMat);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  headPivot.add(headMesh);

  // Sculpted Delicate Nose (bridge + tip + nostrils)
  const noseGroup = new THREE.Group();
  noseGroup.position.set(0, 0.003, 0.107);
  const noseBridge = new THREE.Mesh(new THREE.CapsuleGeometry(0.0086, 0.031, 6, 12), skinMat);
  noseBridge.position.set(0, 0.011, 0.002);
  noseBridge.rotation.x = -0.28;
  noseBridge.scale.set(0.86, 1.0, 1.0);
  noseGroup.add(noseBridge);

  const noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.0112, 16, 14), skinMat);
  noseTip.position.set(0, -0.010, 0.0145);
  noseTip.scale.set(1.04, 0.84, 0.96);
  noseGroup.add(noseTip);

  for (const side of [-1, 1] as const) {
    const ala = new THREE.Mesh(new THREE.SphereGeometry(0.007, 12, 10), skinMat);
    ala.position.set(side * 0.0102, -0.0135, 0.0078);
    ala.scale.set(0.96, 0.72, 0.94);
    noseGroup.add(ala);
  }
  headPivot.add(noseGroup);

  // Sculpted Ears + Brushed Gold Hoop Earrings
  for (const side of [-1, 1] as const) {
    const earGroup = new THREE.Group();
    earGroup.position.set(side * 0.097, -0.002, -0.006);
    earGroup.rotation.y = side * 0.25;
    const earOuter = new THREE.Mesh(new THREE.SphereGeometry(0.019, 14, 12), skinMat);
    earOuter.scale.set(0.42, 1.28, 0.78);
    earGroup.add(earOuter);

    // Delicate gold hoop earring
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.0105, 0.0017, 10, 22), goldMat);
    hoop.position.set(side * 0.003, -0.025, 0.002);
    hoop.rotation.y = Math.PI / 2;
    earGroup.add(hoop);
    headPivot.add(earGroup);
  }

  // -------------------------------------------------------------------------
  // EXPRESSIVE EYES, EYELIDS, EYELASHES & ARTICULATED EYEBROWS
  // -------------------------------------------------------------------------
  interface EyeParts {
    eyeBall: THREE.Mesh;
    upperLid: THREE.Mesh;
    lowerLid: THREE.Mesh;
    brow: THREE.Mesh;
    baseBrowY: number;
  }

  const buildEye = (side: -1 | 1): EyeParts => {
    const eyeSocket = new THREE.Group();
    eyeSocket.position.set(side * 0.0365, 0.024, 0.095);
    headPivot.add(eyeSocket);

    const eyeBall = new THREE.Mesh(new THREE.SphereGeometry(0.0168, 24, 20), eyeMat);
    eyeBall.rotation.y = -Math.PI / 2;
    eyeSocket.add(eyeBall);

    // Upper articulated eyelid shell resting warmly at upper iris edge (-0.38 open)
    const upperLidGeo = new THREE.SphereGeometry(
      0.0180,
      20,
      14,
      0,
      Math.PI * 2,
      0,
      Math.PI * 0.48
    );
    const upperLid = new THREE.Mesh(upperLidGeo, skinMat);
    upperLid.rotation.x = -0.38;
    eyeSocket.add(upperLid);

    // Swept dark eyelash curve attached to upper lid so lashes move when blinking!
    const lashCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.014 * side, 0.002, 0.012),
      new THREE.Vector3(-0.004 * side, 0.0045, 0.0180),
      new THREE.Vector3(0.008 * side, 0.0035, 0.0170),
      new THREE.Vector3(0.0185 * side, 0.0055, 0.0095),
    ]);
    const lashMesh = new THREE.Mesh(new THREE.TubeGeometry(lashCurve, 14, 0.00175, 6, false), lashMat);
    lashMesh.position.set(0, 0.0015, 0.001);
    upperLid.add(lashMesh);

    // Subtle lower eyelid contour
    const lowerLidGeo = new THREE.SphereGeometry(
      0.0174,
      18,
      10,
      0,
      Math.PI * 2,
      Math.PI * 0.68,
      Math.PI * 0.32
    );
    const lowerLid = new THREE.Mesh(lowerLidGeo, skinMat);
    lowerLid.rotation.x = 0.24;
    eyeSocket.add(lowerLid);

    // Sculpted arched feminine eyebrow sitting naturally along the brow ridge
    const browCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.021 * side, -0.0015, 0.006),
      new THREE.Vector3(-0.005 * side, 0.0048, 0.0115),
      new THREE.Vector3(0.011 * side, 0.0058, 0.0085),
      new THREE.Vector3(0.023 * side, -0.002, -0.001),
    ]);
    const brow = new THREE.Mesh(new THREE.TubeGeometry(browCurve, 16, 0.0027, 8, false), browMat);
    const baseBrowY = 0.049;
    brow.position.set(side * 0.0365, baseBrowY, 0.0975);
    brow.scale.set(1.0, 0.72, 0.68);
    headPivot.add(brow);

    return { eyeBall, upperLid, lowerLid, brow, baseBrowY };
  };

  const leftEye = buildEye(-1);
  const rightEye = buildEye(1);

  // -------------------------------------------------------------------------
  // ARTICULATED MOUTH & LIP-SYNC RIG (REAL-TIME AUDIO DRIVEN!)
  // -------------------------------------------------------------------------
  const mouthGroup = new THREE.Group();
  mouthGroup.position.set(0, -0.044, 0.1025);
  headPivot.add(mouthGroup);

  // Dark oral cavity interior (visible cleanly when mouth opens)
  const mouthCavity = new THREE.Mesh(new THREE.SphereGeometry(0.024, 16, 12), innerMouthMat);
  mouthCavity.scale.set(1.28, 0.45, 0.62);
  mouthCavity.position.set(0, -0.002, -0.009);
  mouthGroup.add(mouthCavity);

  // Subtle upper teeth arch
  const teethMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0205, 0.0205, 0.009, 16, 1, true, -Math.PI * 0.36, Math.PI * 0.72),
    teethMat
  );
  teethMesh.position.set(0, 0.002, -0.013);
  mouthGroup.add(teethMesh);

  // Sculpted Upper Lip with soft Cupid's bow & fuller smile silhouette
  const upperLipCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.029, -0.0005, -0.006),
    new THREE.Vector3(-0.013, 0.0048, 0.0075),
    new THREE.Vector3(0, 0.0025, 0.0102),
    new THREE.Vector3(0.013, 0.0048, 0.0075),
    new THREE.Vector3(0.029, -0.0005, -0.006),
  ]);
  const upperLip = new THREE.Mesh(new THREE.TubeGeometry(upperLipCurve, 24, 0.0056, 10, false), lipMat);
  upperLip.scale.set(1.0, 0.90, 0.88);
  upperLip.position.set(0, 0.0032, 0.0025);
  mouthGroup.add(upperLip);

  // Articulated Lower Lip Pivot (opens smoothly downward & slightly back on jaw hinge)
  const lowerLipPivot = new THREE.Group();
  lowerLipPivot.position.set(0, -0.001, -0.016);
  mouthGroup.add(lowerLipPivot);

  const lowerLipCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.027, 0.0012, 0.010),
    new THREE.Vector3(-0.012, -0.0048, 0.0235),
    new THREE.Vector3(0, -0.0064, 0.0265),
    new THREE.Vector3(0.012, -0.0048, 0.0235),
    new THREE.Vector3(0.027, 0.0012, 0.010),
  ]);
  const lowerLip = new THREE.Mesh(new THREE.TubeGeometry(lowerLipCurve, 24, 0.0064, 10, false), lipMat);
  lowerLip.scale.set(1.0, 0.94, 0.90);
  lowerLipPivot.add(lowerLip);

  // -------------------------------------------------------------------------
  // LAYERED SCULPTED FEMALE HAIR (OPEN FOREHEAD + SIDE-PARTED WAVES)
  // -------------------------------------------------------------------------
  const hairGroup = new THREE.Group();
  headPivot.add(hairGroup);

  // Crown & occiput hair shell tilted UP in front (+X rotation) so forehead & eyes are 100% open!
  const hairCapGeo = new THREE.SphereGeometry(0.123, 40, 32, 0, Math.PI * 2, 0, Math.PI * 0.56);
  hairCapGeo.scale(0.95, 1.12, 1.04);
  const hairCap = new THREE.Mesh(hairCapGeo, hairMat);
  hairCap.position.set(0, 0.028, -0.028);
  hairCap.rotation.x = 0.52;
  hairCap.castShadow = true;
  hairGroup.add(hairCap);

  // Back flowing hair curtain behind neck/shoulders
  const backHairGeo = new THREE.CylinderGeometry(0.102, 0.138, 0.28, 28, 12, false, Math.PI * 0.62, Math.PI * 0.76);
  const backHair = new THREE.Mesh(backHairGeo, hairMat);
  backHair.position.set(0, -0.092, -0.032);
  backHair.scale.set(1.06, 1.0, 0.86);
  backHair.castShadow = true;
  hairGroup.add(backHair);

  // Sweeping sculpted hair ribbons (side-parted hairline + soft temple/shoulder waves)
  const hairSwayLocks: THREE.Mesh[] = [];
  const addHairStrand = (pts: [number, number, number][], radius: number, scaleX = 1.0, sway = false) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    const geo = new THREE.TubeGeometry(curve, 24, radius, 10, false);
    geo.scale(scaleX, 1, 0.65);
    const mesh = new THREE.Mesh(geo, hairMat);
    mesh.castShadow = true;
    hairGroup.add(mesh);
    if (sway) hairSwayLocks.push(mesh);
  };

  // Side-swept hairline waves framing the forehead cleanly above brows and resting gracefully onto shoulders
  addHairStrand(
    [
      [-0.042, 0.140, 0.028],
      [0.015, 0.126, 0.072],
      [0.074, 0.092, 0.074],
      [0.104, 0.024, 0.046],
      [0.110, -0.068, 0.018],
      [0.096, -0.155, -0.004],
    ],
    0.024,
    1.10,
    true
  );
  addHairStrand(
    [
      [-0.036, 0.144, 0.016],
      [0.032, 0.130, 0.056],
      [0.088, 0.082, 0.046],
      [0.114, -0.015, 0.016],
      [0.116, -0.118, -0.008],
      [0.102, -0.205, -0.014],
    ],
    0.027,
    1.04,
    true
  );
  // Secondary volume wave on right side
  addHairStrand(
    [
      [0.032, 0.134, 0.0],
      [0.096, 0.082, -0.002],
      [0.122, -0.024, -0.016],
      [0.124, -0.128, -0.026],
      [0.106, -0.215, -0.020],
    ],
    0.030,
    1.0,
    true
  );

  // Left-side sleek wave framing temple, cheekbone & resting gently on shoulder
  addHairStrand(
    [
      [-0.046, 0.134, 0.026],
      [-0.088, 0.092, 0.058],
      [-0.104, 0.022, 0.036],
      [-0.108, -0.074, 0.012],
      [-0.094, -0.168, -0.008],
    ],
    0.024,
    1.08,
    true
  );
  addHairStrand(
    [
      [-0.044, 0.138, 0.008],
      [-0.098, 0.078, 0.0],
      [-0.116, -0.028, -0.018],
      [-0.120, -0.132, -0.028],
      [-0.104, -0.214, -0.018],
    ],
    0.030,
    1.0,
    true
  );

  // Back center layered locks for clean 360° orbit inspection
  for (const offset of [-0.07, -0.025, 0.025, 0.07]) {
    addHairStrand(
      [
        [offset * 0.7, 0.12, -0.062],
        [offset, 0.02, -0.120],
        [offset * 1.15, -0.10, -0.116],
        [offset * 1.1, -0.225, -0.088],
      ],
      0.036,
      1.05,
      false
    );
  }

  // -------------------------------------------------------------------------
  // STUDIO THEME & CAMERA PRESET CONTROLLERS
  // -------------------------------------------------------------------------
  let cameraPreset: PresenterCameraPreset = initialPreset;
  let cameraTransitionActive = false;

  const applyStudioTheme = (theme: PresenterStudioTheme) => {
    if (theme === 'daylight') {
      scene.background = new THREE.Color('#dfe6ee');
      scene.fog = new THREE.FogExp2('#dfe6ee', 0.06);
      backWallMat.color.set('#d2dae4');
      hemiLight.color.set('#ffffff');
      hemiLight.groundColor.set('#9ca3af');
      hemiLight.intensity = 0.72;
      keyLight.color.set('#fff9f0');
      keyLight.intensity = 1.55;
      fillLight.color.set('#d4e7ff');
      fillLight.intensity = 0.68;
      rimLight.color.set('#ffbc80');
      rimLight.intensity = 1.5;
      ledStripMat.emissive.set('#ffb478');
      ledStripMat.emissiveIntensity = 1.1;
    } else if (theme === 'keynote') {
      scene.background = new THREE.Color('#0c0e14');
      scene.fog = new THREE.FogExp2('#0c0e14', 0.095);
      backWallMat.color.set('#131620');
      hemiLight.color.set('#8ab4f8');
      hemiLight.groundColor.set('#1f1512');
      hemiLight.intensity = 0.50;
      keyLight.color.set('#fff0e2');
      keyLight.intensity = 1.72;
      fillLight.color.set('#7da8f5');
      fillLight.intensity = 0.54;
      rimLight.color.set('#ff6b1a');
      rimLight.intensity = 2.8;
      ledStripMat.emissive.set('#ff6b1a');
      ledStripMat.emissiveIntensity = 2.6;
    } else {
      // Warm Executive default
      scene.background = new THREE.Color('#191b22');
      scene.fog = new THREE.FogExp2('#191b22', 0.082);
      backWallMat.color.set('#20232c');
      hemiLight.color.set('#d8e6ff');
      hemiLight.groundColor.set('#3a2b22');
      hemiLight.intensity = 0.56;
      keyLight.color.set('#ffeedd');
      keyLight.intensity = 1.58;
      fillLight.color.set('#b9d6ff');
      fillLight.intensity = 0.58;
      rimLight.color.set('#ff9a52');
      rimLight.intensity = 2.2;
      ledStripMat.emissive.set('#ff8e47');
      ledStripMat.emissiveIntensity = 1.85;
    }
  };
  applyStudioTheme(initialTheme);

  const getPresetCameraGoal = (preset: PresenterCameraPreset) => {
    if (preset === 'desk') {
      _targetCamPos.set(0.06, 1.44, 1.68);
      _targetLookAt.set(0, 1.33, 0);
    } else if (preset === 'orbit') {
      _targetCamPos.set(0.38, 1.52, 1.38);
      _targetLookAt.set(0, 1.44, 0);
    } else {
      // Portrait webcam framing (intimate, crystal clear face + shoulders)
      _targetCamPos.set(0, 1.54, 1.06);
      _targetLookAt.set(0, 1.49, 0.02);
    }
  };

  getPresetCameraGoal(cameraPreset);
  camera.position.copy(_targetCamPos);
  _currentLookAt.copy(_targetLookAt);
  camera.lookAt(_currentLookAt);
  controls.target.copy(_currentLookAt);

  // Pre-warm shaders once on hardware GPU
  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }

  // -------------------------------------------------------------------------
  // ANIMATION STATE & REAL-TIME LIP-SYNC / EXPRESSION KINEMATICS
  // -------------------------------------------------------------------------
  const drive: PresenterDriveState = {
    isSpeaking: false,
    isListening: true,
    isPresentingDemo: false,
    isMuted: false,
    isPaused: false,
    audioLevel: 0,
    vowelOpenness: 0,
    lipSpread: 0,
    listenerRms: 0,
  };

  let smoothJaw = 0;
  let smoothLipSpread = 0;
  let smoothBrowRaise = 0;
  let smoothHeadYaw = 0;
  let smoothHeadPitch = 0;
  let smoothHeadRoll = 0;
  let smoothBlink = 0;
  let nextBlinkTime = 2.2;
  let blinkPhase = 0;
  let greetingWaveTimer = 1.8; // Subtle welcoming nod/gesture on arrival

  const clock = new THREE.Clock();
  let disposed = false;
  let frameId = 0;

  function updateAnimation(dt: number, elapsed: number) {
    const safeDt = Math.min(0.1, Math.max(0.001, dt));

    // Smooth camera preset transitions
    if (cameraTransitionActive && !userControlling) {
      getPresetCameraGoal(cameraPreset);
      const damp = 1 - Math.exp(-5.2 * safeDt);
      camera.position.lerp(_targetCamPos, damp);
      _currentLookAt.lerp(_targetLookAt, damp);
      controls.target.copy(_currentLookAt);
      if (camera.position.distanceTo(_targetCamPos) < 0.004) {
        cameraTransitionActive = false;
      }
    }
    if (controls.enabled) {
      controls.update();
    } else {
      camera.lookAt(_currentLookAt);
    }

    // 1. Natural Breathing (torso rises gently)
    const breath = Math.sin(elapsed * 1.45);
    torsoGroup.position.y = 0.92 + breath * 0.0065;
    torsoGroup.rotation.x = Math.sin(elapsed * 0.72) * 0.012 + (drive.isSpeaking ? 0.022 : 0);

    // 2. Natural Blinking Cycle (every 2.8s–5.2s)
    if (elapsed >= nextBlinkTime) {
      blinkPhase = 1.0;
      nextBlinkTime = elapsed + 2.8 + Math.random() * 2.5;
    }
    if (blinkPhase > 0) {
      blinkPhase = Math.max(0, blinkPhase - safeDt * 6.8);
    }
    const targetBlink = blinkPhase > 0 ? Math.sin(blinkPhase * Math.PI) : 0;
    smoothBlink = THREE.MathUtils.damp(smoothBlink, targetBlink, 24, safeDt);

    // Eyelid rotation (-0.38 = relaxed warm open, +0.26 = closed)
    const upperLidRot = -0.38 + smoothBlink * 0.64 + (drive.isPaused ? 0.16 : 0);
    leftEye.upperLid.rotation.x = upperLidRot;
    rightEye.upperLid.rotation.x = upperLidRot;

    // 3. Subtle Eye Saccades (keeps gaze alive and natural)
    const demoGlance = drive.isPresentingDemo ? -0.09 : 0;
    const eyeYaw = demoGlance + Math.sin(elapsed * 0.65) * 0.045 + Math.sin(elapsed * 1.9) * 0.015;
    const eyePitch = Math.sin(elapsed * 0.48) * 0.025;
    leftEye.eyeBall.rotation.y = -Math.PI / 2 + eyeYaw;
    rightEye.eyeBall.rotation.y = -Math.PI / 2 + eyeYaw;
    leftEye.eyeBall.rotation.z = eyePitch;
    rightEye.eyeBall.rotation.z = eyePitch;

    // 4. Real-Time Lip-Sync (Audio-driven OR realistic syllable envelope when speaking)
    let targetJaw = 0;
    let targetSpread = 0;
    if (drive.isSpeaking && !drive.isMuted && !drive.isPaused) {
      if (drive.audioLevel > 0.012) {
        // Real AnalyserNode audio-driven lip-sync
        targetJaw = Math.min(1, drive.vowelOpenness * 1.15 + drive.audioLevel * 0.95);
        targetSpread = Math.min(1, drive.lipSpread * 0.9 + drive.audioLevel * 0.35);
      } else {
        // Smooth speech cadence envelope fallback (when audio analyser is quiet between syllables)
        const syl1 = Math.max(0, Math.sin(elapsed * 13.5));
        const syl2 = Math.max(0, Math.sin(elapsed * 8.3 + 1.4));
        const syl3 = 0.5 + 0.5 * Math.sin(elapsed * 4.1);
        targetJaw = (syl1 * 0.55 + syl2 * 0.35) * (0.45 + syl3 * 0.55);
        targetSpread = 0.35 + syl2 * 0.45;
      }
    }

    smoothJaw = THREE.MathUtils.damp(smoothJaw, targetJaw, 22, safeDt);
    smoothLipSpread = THREE.MathUtils.damp(smoothLipSpread, targetSpread, 16, safeDt);

    // Articulate lower lip / jaw hinge, upper lip lift, and oral cavity opening
    lowerLipPivot.rotation.x = smoothJaw * 0.52;
    lowerLipPivot.position.y = -0.001 - smoothJaw * 0.006;
    upperLip.position.y = 0.0028 + smoothJaw * 0.0018;
    // Slight warm smile width when listening or speaking
    const smileScaleX = 1.0 + 0.05 + smoothLipSpread * 0.12 - smoothJaw * 0.06;
    upperLip.scale.x = smileScaleX;
    lowerLip.scale.x = smileScaleX;
    mouthCavity.scale.y = 0.16 + smoothJaw * 0.68;
    mouthCavity.visible = smoothJaw > 0.06;
    teethMesh.visible = smoothJaw > 0.08;

    // 5. Expressive Eyebrows & Head Choreography
    const activeListeningNod = !drive.isSpeaking && drive.listenerRms > 0.025;
    const targetBrow =
      (drive.isSpeaking ? 0.0022 + smoothJaw * 0.0045 : 0) +
      (greetingWaveTimer > 0 ? 0.003 : 0) +
      (activeListeningNod ? 0.002 : 0);
    smoothBrowRaise = THREE.MathUtils.damp(smoothBrowRaise, targetBrow, 9, safeDt);
    leftEye.brow.position.y = leftEye.baseBrowY + smoothBrowRaise;
    rightEye.brow.position.y = rightEye.baseBrowY + smoothBrowRaise;
    leftEye.brow.rotation.z = smoothBrowRaise * 10;
    rightEye.brow.rotation.z = -smoothBrowRaise * 10;

    let targetYaw = Math.sin(elapsed * 0.42) * 0.065;
    let targetPitch = Math.sin(elapsed * 0.58) * 0.025;
    let targetRoll = Math.sin(elapsed * 0.36) * 0.032;

    if (drive.isSpeaking && !drive.isPaused) {
      targetYaw += Math.sin(elapsed * 1.15) * 0.085 + (drive.isPresentingDemo ? -0.1 : 0);
      targetPitch += Math.sin(elapsed * 2.1) * 0.042 - 0.015;
      targetRoll += Math.cos(elapsed * 0.95) * 0.045;
    } else if (activeListeningNod) {
      // Attentive nod when prospect speaks
      targetPitch += Math.sin(elapsed * 4.8) * 0.055 + 0.02;
      targetRoll += 0.045;
    } else if (drive.isPaused || drive.isMuted) {
      targetPitch += 0.04;
      targetYaw *= 0.3;
    }

    if (greetingWaveTimer > 0) {
      greetingWaveTimer = Math.max(0, greetingWaveTimer - safeDt);
      targetPitch += Math.sin(greetingWaveTimer * 4.2) * 0.05;
    }

    smoothHeadYaw = THREE.MathUtils.damp(smoothHeadYaw, targetYaw, 5.5, safeDt);
    smoothHeadPitch = THREE.MathUtils.damp(smoothHeadPitch, targetPitch, 5.5, safeDt);
    smoothHeadRoll = THREE.MathUtils.damp(smoothHeadRoll, targetRoll, 5.0, safeDt);

    headPivot.rotation.set(smoothHeadPitch, smoothHeadYaw, smoothHeadRoll);
    neckPivot.rotation.set(smoothHeadPitch * 0.35, smoothHeadYaw * 0.35, smoothHeadRoll * 0.25);

    // Subtle secondary hair sway on head movement
    for (let i = 0; i < hairSwayLocks.length; i++) {
      hairSwayLocks[i].rotation.z = -smoothHeadRoll * 0.42 + Math.sin(elapsed * 1.6 + i) * 0.01;
    }

    // 6. Natural Executive Hand & Arm Gestures while Speaking
    const speakEnergy = drive.isSpeaking && !drive.isMuted && !drive.isPaused ? 1 : 0;
    const waveEnergy = greetingWaveTimer > 0 ? Math.sin((greetingWaveTimer / 1.8) * Math.PI) : 0;

    const targetRightShoulderX = -0.22 - speakEnergy * (0.24 + Math.sin(elapsed * 2.1) * 0.14) - waveEnergy * 0.55;
    const targetRightElbowX = -1.12 - speakEnergy * (0.22 + Math.cos(elapsed * 2.6) * 0.18) - waveEnergy * 0.35;
    const targetRightShoulderZ = 0.14 + speakEnergy * 0.08 + waveEnergy * 0.28;

    const targetLeftShoulderX = -0.22 - speakEnergy * (0.16 + Math.cos(elapsed * 1.8 + 0.8) * 0.12);
    const targetLeftElbowX = -1.12 - speakEnergy * (0.18 + Math.sin(elapsed * 2.3) * 0.15);

    rightArm.shoulderPivot.rotation.x = THREE.MathUtils.damp(rightArm.shoulderPivot.rotation.x, targetRightShoulderX, 4.5, safeDt);
    rightArm.shoulderPivot.rotation.z = THREE.MathUtils.damp(rightArm.shoulderPivot.rotation.z, targetRightShoulderZ, 4.5, safeDt);
    rightArm.elbowPivot.rotation.x = THREE.MathUtils.damp(rightArm.elbowPivot.rotation.x, targetRightElbowX, 5.0, safeDt);
    rightArm.handGroup.rotation.z = waveEnergy * Math.sin(elapsed * 11) * 0.35;

    leftArm.shoulderPivot.rotation.x = THREE.MathUtils.damp(leftArm.shoulderPivot.rotation.x, targetLeftShoulderX, 4.5, safeDt);
    leftArm.elbowPivot.rotation.x = THREE.MathUtils.damp(leftArm.elbowPivot.rotation.x, targetLeftElbowX, 5.0, safeDt);
  }

  // Software WebGL safe pacing (afterDraw fenceSync) vs GPU 60fps requestAnimationFrame
  function afterDraw(cb: () => void) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 75);
        }
      };
      frameId = window.setTimeout(poll, 5);
    } else {
      frameId = window.setTimeout(cb, 85);
    }
  }

  function tick() {
    if (disposed) return;
    const dt = clock.getDelta();
    const elapsed = clock.getElapsedTime();
    updateAnimation(dt, elapsed);
    renderer.render(scene, camera);

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = window.requestAnimationFrame(tick);
    }
  }

  tick();

  return {
    canvas: renderer.domElement,
    setCameraPreset(preset: PresenterCameraPreset) {
      cameraPreset = preset;
      userControlling = false;
      cameraTransitionActive = true;
      controls.enabled = preset === 'orbit';
    },
    setStudioTheme(theme: PresenterStudioTheme) {
      applyStudioTheme(theme);
    },
    setDriveState(next: Partial<PresenterDriveState>) {
      Object.assign(drive, next);
    },
    resize(nextW: number, nextH: number) {
      const w = Math.max(160, Math.round(nextW));
      const h = Math.max(120, Math.round(nextH));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    },
    triggerGreetingWave() {
      greetingWaveTimer = 1.85;
    },
    dispose() {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      controls.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.geometry?.dispose();
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => m.dispose());
          } else {
            mesh.material?.dispose();
          }
        }
      });
      skinTex.dispose();
      irisTex.dispose();
      hairTex.dispose();
      blazerTex.dispose();
      woodTex.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    },
  };
}
