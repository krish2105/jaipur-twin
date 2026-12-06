/**
 * EventFlow overlays (docs/05 section 16): driven by `engine.setOverlay(frame)`, one frame per
 * 15-minute bin from the simulator. Node columns (a glass cylinder for twice the comfort line, a
 * solid bar for the measure, a ring at the line, a pulse and diagonal hatching when over it),
 * ribbons on bazaar streets (fill by level of service, hatched over the line, arrows for a one-way
 * loop), road links by pressure band (dashed in the worst band), the procession route with its
 * head, and the venue beacon. State is shown by colour and by pattern, never colour alone.
 * Meshes are built once per scenario and only their uniforms change from bin to bin.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  type Object3D,
  Raycaster,
  ShaderMaterial,
  TorusGeometry,
  Vector3,
  type Camera,
  type Vector2,
} from 'three';

export type OverlayState = 'ok' | 'watch' | 'over' | 'danger' | 'closed';

export interface OverlayNode {
  id: string;
  kind: string;
  /** Scene metres (x east, z south). */
  x: number;
  z: number;
  /** The measure over its comfort line (1 = at the line). */
  ratio: number;
  state: OverlayState;
}

export interface OverlayLink {
  id: string;
  kind: 'bazaar' | 'road';
  line: [number, number][];
  state: OverlayState;
  /** Level of service letter or road band, shown in the inspector and the table view. */
  band: string;
  oneWay?: boolean;
}

export interface OverlayFrame {
  scenario: string;
  bin: string;
  nodes: OverlayNode[];
  links: OverlayLink[];
  procession?: { route: [number, number][]; head: [number, number] | null } | null;
  venue?: [number, number] | null;
  selected?: string | null;
}

/** Colours of the states (tokens.css --ok, --warn, --risk; closed is grey). */
export const STATE_COLOUR: Record<OverlayState, string> = {
  ok: '#7fb89a',
  watch: '#e3a54a',
  over: '#d9604e',
  danger: '#b3203a',
  closed: '#8a8580',
};

/** Hatching (0 none, 1 diagonal, 2 dense) and dashing per state: the second cue. Pure. */
export function patternOf(state: OverlayState): { hatch: number; dash: number } {
  if (state === 'danger') return { hatch: 2, dash: 0 };
  if (state === 'over') return { hatch: 1, dash: 0 };
  if (state === 'closed') return { hatch: 0, dash: 1 };
  return { hatch: 0, dash: 0 };
}

const COLUMN_RADIUS = 28;
const LINE_HEIGHT = 110;

const vertex = /* glsl */ `
  attribute float aAlong;
  varying vec3 vWorld;
  varying float vAlong;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vAlong = aAlong;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const fragment = /* glsl */ `
  uniform vec3 colour;
  uniform float opacity;
  uniform float hatch;
  uniform float dash;
  uniform float pulse;
  uniform float time;
  varying vec3 vWorld;
  varying float vAlong;
  void main() {
    if (dash > 0.5 && fract(vAlong / 24.0) > 0.55) discard;
    vec3 c = colour;
    float stripes = hatch > 1.5 ? 6.0 : 11.0;
    if (hatch > 0.5 && fract((vWorld.x + vWorld.y + vWorld.z) / stripes) < 0.38) c = mix(c, vec3(0.06, 0.04, 0.03), 0.72);
    float glow = pulse > 0.5 ? 0.55 + 0.45 * sin(time * 4.0) : 1.0;
    gl_FragColor = vec4(c * mix(0.85, 1.15, glow), opacity);
    #include <colorspace_fragment>
  }
`;

function material(opacity: number, transparent: boolean): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms: {
      colour: { value: new Color(STATE_COLOUR.ok) },
      opacity: { value: opacity },
      hatch: { value: 0 },
      dash: { value: 0 },
      pulse: { value: 0 },
      time: { value: 0 },
    },
    transparent,
    depthWrite: !transparent,
    side: DoubleSide,
  });
}

function withAlong(geometry: BufferGeometry): BufferGeometry {
  if (!geometry.getAttribute('aAlong')) geometry.setAttribute('aAlong', new BufferAttribute(new Float32Array(geometry.getAttribute('position').count), 1));
  return geometry;
}

/** A flat ribbon along a polyline, draped on the terrain, `lift` metres above it. Pure. */
export function ribbonGeometry(line: [number, number][], width: number, lift: number, heightAt: (x: number, z: number) => number): BufferGeometry {
  const pos: number[] = [];
  const along: number[] = [];
  const index: number[] = [];
  let s = 0;
  for (let i = 0; i < line.length; i++) {
    const [x, z] = line[i]!;
    const [ax, az] = line[Math.max(0, i - 1)]!;
    const [bx, bz] = line[Math.min(line.length - 1, i + 1)]!;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    const nx = (-dz / len) * (width / 2);
    const nz = (dx / len) * (width / 2);
    if (i > 0) s += Math.hypot(x - line[i - 1]![0], z - line[i - 1]![1]);
    for (const side of [1, -1]) {
      const px = x + nx * side;
      const pz = z + nz * side;
      pos.push(px, heightAt(px, pz) + lift, pz);
      along.push(s);
    }
    if (i > 0) {
      const k = i * 2;
      index.push(k - 2, k - 1, k, k - 1, k + 1, k);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aAlong', new BufferAttribute(new Float32Array(along), 1));
  g.setIndex(index);
  return g;
}

/** Points every `step` metres along a polyline with their heading, for one-way arrows. Pure. */
export function arrowPoints(line: [number, number][], step: number): { x: number; z: number; angle: number }[] {
  const out = [];
  let carry = step / 2;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i]!;
    const [bx, bz] = line[i + 1]!;
    const len = Math.hypot(bx - ax, bz - az);
    let d = carry;
    while (d < len) {
      out.push({ x: ax + ((bx - ax) * d) / len, z: az + ((bz - az) * d) / len, angle: Math.atan2(bx - ax, bz - az) });
      d += step;
    }
    carry = d - len;
  }
  return out;
}

interface ColumnMeshes {
  glass: Mesh;
  bar: Mesh;
  ring: Mesh;
}

export class Overlay {
  readonly group = new Group();
  private scenario = '';
  private readonly columns = new Map<string, ColumnMeshes>();
  private readonly ribbons = new Map<string, { mesh: Mesh; arrows: Group }>();
  private procession: { route: Mesh; head: Mesh } | null = null;
  private venue: Mesh | null = null;
  private readonly cylinder = withAlong(new CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0));
  private readonly solid = withAlong(new CylinderGeometry(1, 1, 1, 20).translate(0, 0.5, 0));
  private readonly torus = withAlong(new TorusGeometry(1, 0.06, 6, 32).rotateX(Math.PI / 2));
  private readonly cone = withAlong(new ConeGeometry(4, 10, 8).rotateX(Math.PI / 2));
  private readonly raycaster = new Raycaster();
  private readonly materials: ShaderMaterial[] = [];

  constructor(private readonly heightAt: (x: number, z: number) => number) {
    this.group.name = 'eventflow-overlay';
    this.group.renderOrder = 10;
  }

  private mat(opacity: number, transparent: boolean): ShaderMaterial {
    const m = material(opacity, transparent);
    this.materials.push(m);
    return m;
  }

  private clear(): void {
    for (const child of [...this.group.children]) this.group.remove(child);
    for (const m of this.materials) m.dispose();
    this.materials.length = 0;
    for (const { mesh } of this.ribbons.values()) mesh.geometry.dispose();
    if (this.procession) this.procession.route.geometry.dispose();
    this.columns.clear();
    this.ribbons.clear();
    this.procession = null;
    this.venue = null;
  }

  private paint(mesh: Mesh, state: OverlayState, selected = false): void {
    const u = (mesh.material as ShaderMaterial).uniforms;
    (u.colour!.value as Color).set(selected ? '#f0b23e' : STATE_COLOUR[state]);
    const p = patternOf(state);
    u.hatch!.value = p.hatch;
    u.dash!.value = p.dash;
    u.pulse!.value = state === 'over' || state === 'danger' ? 1 : 0;
  }

  update(frame: OverlayFrame | null): void {
    if (!frame) {
      this.clear();
      this.scenario = '';
      return;
    }
    if (frame.scenario !== this.scenario) {
      this.clear();
      this.scenario = frame.scenario;
    }
    for (const n of frame.nodes) {
      let c = this.columns.get(n.id);
      const ground = this.heightAt(n.x, n.z);
      if (!c) {
        c = { glass: new Mesh(this.cylinder, this.mat(0.22, true)), bar: new Mesh(this.solid, this.mat(1, false)), ring: new Mesh(this.torus, this.mat(1, false)) };
        for (const [part, mesh] of Object.entries(c)) {
          mesh.position.set(n.x, ground, n.z);
          mesh.userData = { overlayId: n.id, part };
          mesh.frustumCulled = false;
          this.group.add(mesh);
        }
        c.glass.scale.set(COLUMN_RADIUS * 1.25, LINE_HEIGHT * 2, COLUMN_RADIUS * 1.25);
        c.ring.position.y = ground + LINE_HEIGHT;
        c.ring.scale.set(COLUMN_RADIUS * 1.6, COLUMN_RADIUS * 1.6, COLUMN_RADIUS * 1.6);
        this.columns.set(n.id, c);
      }
      const height = Math.max(2, Math.min(n.ratio, 2) * LINE_HEIGHT);
      c.bar.scale.set(COLUMN_RADIUS, height, COLUMN_RADIUS);
      this.paint(c.bar, n.state, frame.selected === n.id);
      this.paint(c.ring, n.state === 'ok' ? 'watch' : n.state);
      (c.glass.material as ShaderMaterial).uniforms.colour!.value.set(frame.selected === n.id ? '#f0b23e' : '#f6efe9');
    }
    for (const l of frame.links) {
      let r = this.ribbons.get(l.id);
      if (!r) {
        const width = l.kind === 'bazaar' ? 10 : 14;
        const mesh = new Mesh(ribbonGeometry(l.line, width, l.kind === 'bazaar' ? 2.5 : 3.5, this.heightAt), this.mat(0.9, true));
        mesh.userData = { overlayId: l.id };
        mesh.frustumCulled = false;
        const arrows = new Group();
        for (const a of arrowPoints(l.line, 90)) {
          const cone = new Mesh(this.cone, this.mat(1, false));
          cone.position.set(a.x, this.heightAt(a.x, a.z) + 8, a.z);
          cone.rotation.y = a.angle;
          this.paint(cone, 'watch');
          arrows.add(cone);
        }
        this.group.add(mesh, arrows);
        r = { mesh, arrows };
        this.ribbons.set(l.id, r);
      }
      this.paint(r.mesh, l.state, frame.selected === l.id);
      if (l.kind === 'road' && l.state === 'over') (r.mesh.material as ShaderMaterial).uniforms.dash!.value = 1;
      r.arrows.visible = !!l.oneWay;
    }
    if (frame.procession && frame.procession.route.length > 1) {
      if (!this.procession) {
        const route = new Mesh(ribbonGeometry(frame.procession.route, 5, 6, this.heightAt), this.mat(0.95, true));
        (route.material as ShaderMaterial).uniforms.colour!.value.set('#f0b23e');
        const head = new Mesh(this.solid, this.mat(1, false));
        head.scale.set(12, 40, 12);
        (head.material as ShaderMaterial).uniforms.colour!.value.set('#f0b23e');
        (head.material as ShaderMaterial).uniforms.pulse!.value = 1;
        this.group.add(route, head);
        this.procession = { route, head };
      }
      const h = frame.procession.head;
      this.procession.head.visible = !!h;
      if (h) this.procession.head.position.set(h[0], this.heightAt(h[0], h[1]), h[1]);
    }
    if (frame.venue) {
      if (!this.venue) {
        this.venue = new Mesh(this.cylinder, this.mat(0.18, true));
        this.venue.scale.set(40, 420, 40);
        (this.venue.material as ShaderMaterial).uniforms.colour!.value.set('#f0b23e');
        this.group.add(this.venue);
      }
      this.venue.position.set(frame.venue[0], this.heightAt(frame.venue[0], frame.venue[1]), frame.venue[1]);
    }
  }

  tick(seconds: number): void {
    for (const m of this.materials) m.uniforms.time!.value = seconds;
  }

  /** The overlay item under a screen point (normalised device coordinates), if any. */
  pick(ndc: Vector2, camera: Camera): string | null {
    if (!this.group.children.length) return null;
    this.raycaster.setFromCamera(ndc, camera);
    const hits = this.raycaster.intersectObjects(this.group.children, true);
    const hit = hits.find((h: { object: Object3D }) => h.object.userData.overlayId);
    return hit ? (hit.object.userData.overlayId as string) : null;
  }

  centre(): Vector3 | null {
    if (!this.columns.size) return null;
    const v = new Vector3();
    for (const c of this.columns.values()) v.add(c.bar.position);
    return v.multiplyScalar(1 / this.columns.size);
  }

  dispose(): void {
    this.clear();
    this.cylinder.dispose();
    this.solid.dispose();
    this.torus.dispose();
    this.cone.dispose();
  }
}
