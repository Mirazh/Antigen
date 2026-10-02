/**
 * Тела башен вида E с объёмом (`tower-art.ts`): сетка поверх текстуры покоя повторяет контур E.
 *
 * Канва под jsdom не рисуется — проверяется то, что решает, ГДЕ контур: в покое узлы контура сетки
 * лежат ровно на контуре E; при дыхании и действии — на контуре E этого мига (у макрофага контур
 * ищется двумя шагами Ньютона по полю расстояний — расхождение с перебором луча мало); узлы не
 * прыгают от кадра к кадру; без дыхания и действий сетка возвращается в покой ровно; сетка не
 * больше 100 узлов — Pixi собирает её в общий пакет отрисовки.
 */
import { describe, expect, it } from 'vitest';

import type { Act, TowerKind } from '../src/render/preparat/tower-art';
import {
  ACT_LEN,
  BREATH_T,
  MESH_SECTORS,
  MeshRig,
  motionAmp,
  rimExact,
  towerKindOf,
} from '../src/render/preparat/tower-art';

const KINDS: TowerKind[] = ['macrophage', 'neutrophil', 'complement', 'mast_cell'];
const FACES = [0, 0.7, -2.3, 3.1];
const TAU = Math.PI * 2;

/** Угол сектора сетки. */
const phiOf = (s: number): number => (s / MESH_SECTORS) * TAU;

describe('сетка тела башни (вид E с объёмом)', () => {
  it('тип башни — по id контента; чужой тип — null', () => {
    expect(towerKindOf('tower:mast_cell')).toBe('mast_cell');
    expect(towerKindOf('tower:interferon')).toBeNull();
  });

  it('не больше 100 узлов: Pixi собирает сетку башни в общий пакет', () => {
    for (const k of KINDS) expect(new MeshRig(k, 0).vertices.length / 2).toBeLessThanOrEqual(100);
  });

  it('в покое контур сетки — контур E', () => {
    for (const k of KINDS)
      for (const face of FACES) {
        const rig = new MeshRig(k, face);
        for (let s = 0; s < MESH_SECTORS; s++) expect(rig.rim0[s]).toBeCloseTo(rimExact(k, face, phiOf(s), 0, []), 4);
      }
  });

  it('дыхание и действия: контур кадра — контур E этого мига', () => {
    for (const k of KINDS)
      for (const face of FACES) {
        const rig = new MeshRig(k, face);
        const T = BREATH_T[k];
        for (const br of [0.13, 0.41, 0.77]) {
          for (const acts of [
            [],
            [{ th: face + 0.9, a: 0.05, w: 1 }],
            [{ th: face - 2, a: 0.15, w: 0.35 }],
          ] as Act[][]) {
            if (ACT_LEN[k] === 0 && acts.length > 0) continue;
            const b = T === 0 ? null : br;
            rig.pose(b, acts);
            for (let s = 0; s < MESH_SECTORS; s++) {
              const exact = rimExact(k, face, phiOf(s), b ?? 0, acts);
              // макрофаг — Ньютон от контура покоя; прочие — точная полярная запись
              expect(Math.abs(rig.rim[s] - exact), `${k} ${face} ${br} сектор ${s}`).toBeLessThan(
                k === 'macrophage' ? 0.12 : 1e-6,
              );
            }
          }
        }
      }
  });

  it('узлы не прыгают: дыхание и ход действия — меньше 0,6 px поля за кадр 1/60 с; начало удара — толчок E', () => {
    for (const k of KINDS) {
      const rig = new MeshRig(k, 0.4);
      const T = BREATH_T[k] || 1;
      let prev = Float32Array.from(rig.vertices);
      let worst = 0;
      let onset = 0;
      // удар в миг 1 с: действие 0…ACT_LEN; дыхание идёт всё время
      for (let f = 0; f < 180; f++) {
        const t = f / 60;
        const a = t - 1;
        const acts: Act[] = ACT_LEN[k] > 0 && a >= 0 && a <= ACT_LEN[k] ? [{ th: 2.2, a, w: 1 }] : [];
        rig.pose(BREATH_T[k] === 0 ? null : (t / T) % 1, acts);
        let m = 0;
        for (let i = 0; i < prev.length; i++) m = Math.max(m, Math.abs(rig.vertices[i] - prev[i]));
        // миг удара: огибающая E начинается с толчка (макрофаг отдаёт материал отростку сразу — 0,3
        // силы, комплемент раздвигает субъединицы на 0,55) — это и есть действие, а не скачок сетки
        if (a >= 0 && a < 1 / 60) onset = Math.max(onset, m);
        else worst = Math.max(worst, m);
        prev = Float32Array.from(rig.vertices);
      }
      expect(worst, `${k}: ход`).toBeLessThan(0.6);
      expect(onset, `${k}: толчок в миг удара`).toBeLessThan(1.2);
    }
  });

  it('доля движения: первый кадр — сразу в режим, смена режима — за 0,4 с, в режиме стоит и не дрожит', () => {
    const DT = 1 / 60;
    expect(motionAmp(-1, 1, DT)).toBe(1);
    expect(motionAmp(-1, 0, DT)).toBe(0);
    // в режиме доля не меняется от кадра к кадру: иначе дыхание дрожит, а кадр зависит от чётности кадров
    let a = 1;
    for (let i = 0; i < 30; i++) {
      a = motionAmp(a, 1, DT);
      expect(a, `кадр ${i}`).toBe(1);
    }
    a = 0;
    for (let i = 0; i < 30; i++) {
      a = motionAmp(a, 0, DT);
      expect(a, `кадр ${i}`).toBe(0);
    }
    expect(motionAmp(0, 1, 0.2)).toBeCloseTo(0.5, 12);
    expect(motionAmp(0, 1, 0.4)).toBe(1);
    expect(motionAmp(1, 0, 0.1)).toBeCloseTo(0.75, 12);
    // пауза: кадр нулевой длины долю не трогает
    expect(motionAmp(0.5, 1, 0)).toBe(0.5);
  });

  it('без дыхания и действий — ровно покой; комплемент не дышит', () => {
    const rig = new MeshRig('neutrophil', 1.1);
    const rest = Float32Array.from(rig.vertices);
    rig.pose(0.3, [{ th: 0.5, a: 0.07, w: 1 }]);
    expect(rig.still).toBe(false);
    rig.pose(null, []);
    expect(rig.still).toBe(true);
    expect([...rig.vertices]).toEqual([...rest]);
    expect(BREATH_T.complement).toBe(0);
  });
});
