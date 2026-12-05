/**
 * Metro trains (docs/05 section 11, L-08): generated four-car trains running every mapped
 * operational track that is elevated or at grade, one every headway (config/network.yaml, an
 * assumption carried in the manifest). Underground track shows no train. Illustrative timing,
 * listed under Generated.
 */

import { InstancedMesh, Matrix4, Quaternion, Vector3, type ShaderMaterial } from 'three';
import { pointAt, trackOf, TRAIN, trainHeads, VIADUCT, type MetroLine, type Track } from './metro';
import { PATTERN, SolidBuilder } from './solids';

const MAX_CARS = 160;

/** Peak hours for the headway (generated assumption, like the headway itself). */
export function headwayMinutes(minutesIST: number, headway: { peak: number; off_peak: number }): number {
  const h = minutesIST / 60;
  const peak = (h >= 8 && h < 11) || (h >= 17 && h < 21);
  return peak ? headway.peak : headway.off_peak;
}

export class Trains {
  readonly mesh: InstancedMesh;
  private readonly tracks: Track[];
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly up = new Vector3(0, 1, 0);
  private readonly p = new Vector3();
  private readonly s = new Vector3(1, 1, 1);

  constructor(
    lines: MetroLine[],
    material: ShaderMaterial,
    private readonly headway: { peak: number; off_peak: number },
  ) {
    this.tracks = lines
      .filter((l) => l.status === 'operational' && l.grade !== 'underground' && l.line.length > 1)
      .map((l) => trackOf(l.line, l.grade === 'elevated'))
      .filter((t) => t.length > 100);
    const car = new SolidBuilder();
    const half = TRAIN.carLength / 2;
    car.paint('#ece8e2', PATTERN.windows).box(0, 0, 0, TRAIN.carLength, 2.9, 0.4, 3.9);
    car.paint('#d6336c').box(0, 0, 0, TRAIN.carLength * 1.002, 2.92, 1.0, 1.4);
    car.paint('#2f2f33').box(half - 0.6, 0, 0, 1.2, 2.95, 0.4, 3.6);
    this.mesh = new InstancedMesh(car.build(), material, MAX_CARS);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  update(seconds: number, minutesIST: number, heightAt: (x: number, z: number) => number): void {
    const headwayS = headwayMinutes(minutesIST, this.headway) * 60;
    let n = 0;
    for (const [k, track] of this.tracks.entries()) {
      for (const head of trainHeads(track, seconds, headwayS, k * 977)) {
        for (let c = 0; c < TRAIN.cars && n < MAX_CARS; c++) {
          const centre = head - c * (TRAIN.carLength + TRAIN.gap) - TRAIN.carLength / 2;
          if (centre < 0 || centre > track.length) continue;
          const at = pointAt(track, centre);
          const ground = heightAt(at.x, at.z);
          this.p.set(at.x, ground + (track.elevated ? VIADUCT.deck : 0.3), at.z);
          this.q.setFromAxisAngle(this.up, -at.angle);
          this.m.compose(this.p, this.q, this.s);
          this.mesh.setMatrixAt(n++, this.m);
        }
      }
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}
