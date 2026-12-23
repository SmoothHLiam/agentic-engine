import * as THREE from 'three';
import type { Rgba } from '../shared/values.ts';

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
}`;

const FRAG = /* glsl */ `
uniform vec3 uSky, uHorizon, uGround, uSunDir, uSunColor;
uniform float uSun, uStars, uExposure, uMode;
uniform sampler2D uMap;
varying vec3 vDir;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main() {
  vec3 d = normalize(vDir);
  vec3 c;
  if (uMode > 2.5) {
    vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
    c = textureLod(uMap, uv, 0.0).rgb;
  } else if (uMode > 1.5) {
    c = uSky;
  } else {
    float up = max(d.y, 0.0);
    c = d.y >= 0.0 ? mix(uHorizon, uSky, pow(up, 0.55)) : mix(uHorizon, uGround, pow(min(1.0, -d.y * 6.0), 0.6));
    if (uMode < 0.5) {
      float s = max(dot(d, uSunDir), 0.0);
      float fade = smoothstep(-0.02, 0.03, d.y);
      float r = cos(uSun);
      c += uSunColor * (pow(s, 6.0) * 0.12 + pow(s, 90.0) * 0.35) * fade;
      if (uSun > 0.0) c += uSunColor * smoothstep(r, r + (1.0 - r) * 0.35, s) * 12.0 * fade;
    }
  }
  if (uStars > 0.0 && d.y > -0.05) {
    vec3 g = d * 160.0, id = floor(g), f = fract(g) - 0.5;
    float h = hash(id);
    float on = step(1.0 - 0.02 * uStars, h);
    vec3 o = vec3(hash(id + 1.7), hash(id + 5.3), hash(id + 9.1)) - 0.5;
    float star = on * smoothstep(0.16, 0.0, length(f - o * 0.6)) * (0.35 + 1.5 * hash(id + 3.9));
    c += star * vec3(0.9, 0.95, 1.0) * smoothstep(-0.02, 0.25, d.y);
  }
  gl_FragColor = vec4(c * uExposure, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const MODES: Record<string, number> = { procedural: 0, gradient: 1, color: 2, texture: 3 };

/** The skybox, drawn as a dome that always sits behind everything. */
export class Sky {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private envScene = new THREE.Scene();
  private envMesh: THREE.Mesh;
  private target: THREE.WebGLRenderTarget | null = null;
  private key = '';

  constructor() {
    const material = new THREE.ShaderMaterial({
      name: 'Skybox', vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
      uniforms: {
        uSky: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGround: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color(1, 1, 1) },
        uSun: { value: 0.04 }, uStars: { value: 0 }, uExposure: { value: 1 }, uMode: { value: 0 }, uMap: { value: null },
      },
    });
    const geo = new THREE.SphereGeometry(1, 48, 24);
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.name = 'Skybox';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.raycast = () => {};
    this.envMesh = new THREE.Mesh(geo, material);
    this.envMesh.frustumCulled = false;
    this.envScene.add(this.envMesh);
  }

  update(s: { skybox: string; skyColor: Rgba; horizonColor: Rgba; groundColor: Rgba; sunSize: number; stars: number; skyExposure: number }, map: THREE.Texture | null, sun: { dir: THREE.Vector3; color: THREE.Color } | null): void {
    const u = this.mesh.material.uniforms;
    const set = (c: THREE.Color, v: Rgba) => c.setRGB(v.r, v.g, v.b, THREE.SRGBColorSpace);
    set(u.uSky.value, s.skyColor); set(u.uHorizon.value, s.horizonColor); set(u.uGround.value, s.groundColor);
    u.uMode.value = s.skybox === 'texture' && !map ? 2 : MODES[s.skybox] ?? 0;
    u.uSun.value = sun ? s.sunSize : 0;
    u.uStars.value = s.stars;
    u.uExposure.value = s.skyExposure;
    u.uMap.value = map;
    if (sun) { u.uSunDir.value.copy(sun.dir).negate().normalize(); u.uSunColor.value.copy(sun.color); } else u.uSunColor.value.setRGB(0, 0, 0);
  }

  /** Image-based light from the sky. Rebuilt only when the sky changes. */
  environment(renderer: THREE.WebGLRenderer, flat: THREE.Color | null): THREE.Texture {
    const u = this.mesh.material.uniforms;
    const key = flat ? 'flat' + flat.getHexString() : JSON.stringify([u.uSky.value, u.uHorizon.value, u.uGround.value, u.uSunDir.value, u.uSunColor.value, u.uMode.value, u.uExposure.value, u.uMap.value?.uuid, u.uMap.value?.version]);
    if (this.target && key === this.key) return this.target.texture;
    this.key = key;
    const pm = new THREE.PMREMGenerator(renderer);
    const keep = [u.uSun.value, u.uStars.value, u.uMode.value, u.uSky.value.clone(), u.uExposure.value];
    // The sun is already a light; leaving its disc in would light everything twice.
    u.uSun.value = 0; u.uStars.value = 0;
    if (flat) { u.uMode.value = 2; u.uSky.value.copy(flat); u.uExposure.value = 1; }
    const old = this.target;
    this.target = pm.fromScene(this.envScene, 0.03) as THREE.WebGLRenderTarget;
    [u.uSun.value, u.uStars.value, u.uMode.value] = keep as number[];
    u.uSky.value.copy(keep[3]); u.uExposure.value = keep[4];
    pm.dispose();
    old?.dispose();
    return this.target.texture;
  }

  /** Average light from above, for shading that can't use the environment map. */
  average(target: THREE.Color): THREE.Color {
    const u = this.mesh.material.uniforms;
    return target.copy(u.uSky.value).lerp(u.uHorizon.value, 0.45).lerp(u.uGround.value, 0.2).multiplyScalar(u.uExposure.value);
  }

  dispose(): void { this.target?.dispose(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
