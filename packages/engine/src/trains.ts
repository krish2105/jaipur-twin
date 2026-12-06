/**
 * Metro trains (docs/05 section 11, docs/16 section 6): generated four-car trains on every mapped
 * operational track that is elevated or at grade, both ways (one each side of the centre line),
 * one every headway (config/network.yaml, an assumption carried in the manifest). Each slows into
 * every mapped station on its track, stands for the configured dwell (transit.metro_dwell_s) and
 * pulls away. Underground track shows no train. Illustrative timing, listed under Generated.
 */

import { InstancedMesh, Matrix4, Quaternion, Vector3, type ShaderMaterial } from 'three';
import { pointAt, reversed, runDistance, stopsOn, trackOf, TRAIN, trainRun, VIADUCT, type MetroLine, type RunPiece, type Track } from './metro';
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
  private readonly tracks: { track: Track; run: RunPiece[]; side: number }[];
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly up = new Vector3(0, 1, 0);
  private readonly p = new Vector3();
  private readonly s = new Vector3(1, 1, 1);
  /** Train heads after the last update: track index, distance along, standing at a station. */
  heads: { track: number; s: number; standing: boolean }[] = [];

  constructor(
    lines: MetroLine[],
    material: ShaderMaterial,
    private readonly headway: { peak: number; off_peak: number },
    stations: { x: number; z: number }[] = [],
    dwellS = 30,
  ) {
    this.tracks = lines
      .filter((l) => l.status === 'operational' && l.grade !== 'underground' && l.line.length > 1)
      .map((l) => trackOf(l.line, l.grade === 'elevated'))
      .filter((t) => t.length > 100)
      .flatMap((t) => [t, reversed(t)].map((track, k) => ({ track, run: trainRun(track.length, stopsOn(track, stations), dwellS), side: k ? -1 : 1 })));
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
    this.heads = [];
    for (const [k, { track, run, side }] of this.tracks.entries()) {
      const total = run[run.length - 1]?.t1 ?? 0;
      const tau = (((seconds + k * 397) % headwayS) + headwayS) % headwayS;
      for (let t = tau; t <= total; t += headwayS) {
        const head = runDistance(run, t);
        if (head === null) continue;
        this.heads.push({ track: k, s: head, standing: run.some((p) => !p.L && t >= p.t0 && t <= p.t1) });
        for (let c = 0; c < TRAIN.cars && n < MAX_CARS; c++) {
          const centre = head - c * (TRAIN.carLength + TRAIN.gap) - TRAIN.carLength / 2;
          if (centre < 0 || centre > track.length) continue;
          const at = pointAt(track, centre);
          const ground = heightAt(at.x, at.z);
          // Right-hand running: each direction on its own side of the centre line.
          const off = 1.9 * side;
          this.p.set(at.x - Math.sin(at.angle) * off, ground + (track.elevated ? VIADUCT.deck : 0.3), at.z + Math.cos(at.angle) * off);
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
