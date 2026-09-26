/**
 * Отладочная страница фенотипов «Препарата» (D281, D283–D285, D291; ART, раздел 2.6).
 *
 * Лист, как в исследовании живого поля (`scene=sheet`): каждый канал генов на своём образце — в
 * игровом масштабе, в движении, на тканевом фоне. Оболочка (`armor_shell`, фаза 1) и дробление
 * (`split_on_death`, фаза 2) в волнах фазы 0 не появляются (§7.7), поэтому видеть их можно только
 * здесь. Распад дробящегося сценарный: ядро фазы 0 осколков не рождает, и осколок здесь выходит из
 * передней доли по кругу раз в 6 с.
 *
 * Подписи — id генов и значения: это страница разработчика, id контента не переводятся (§14.6).
 * Адрес: `?t=<с>` — время косметики стоит; оболочка по умолчанию — «Слои» (D298), `?shell=rigid` —
 * «Слои» и отладочная «Жёсткость», `?shell=plain` — прежний вид без слоёв (для сравнения);
 * `?reduced=1` — «меньше движения».
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import paletteStainJson from '@antigen/content/data/palette-stain.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeJson, Genome, GeneJson, TowerJson, TuningJson } from '@antigen/core';
import { GENE, loadContent, quantizeForVisual, visualKey, wildTypeGenome } from '@antigen/core';
import type { Ticker } from 'pixi.js';
import { Application, CanvasSource, Container, Graphics, Sprite, Texture } from 'pixi.js';

import { loadPalette } from '../render/palette';
import type { BodySpec } from '../render/preparat/bodies';
import {
  bodyGeom,
  bodySpec,
  flagellaPoints,
  lobeNuc,
  microbeTexture,
  microbeTones,
  paintDynamic,
  rotates,
} from '../render/preparat/bodies';
import { drawFlagella } from '../render/preparat/effects';
import type { BodyMeshes } from '../render/preparat/motion';
import { animateBody, phases, smooth01 } from '../render/preparat/motion';
import { SEPARATE, splitFrame } from '../render/preparat/split';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});
const pal = loadPalette(paletteStainJson);
const living = pal.living;
if (living === undefined) throw new Error('phenotypes: у палитры нет тонов живого поля');
const tones = microbeTones(pal);
const microbe = living.microbe;

const q = new URLSearchParams(location.search);
const frozen = q.has('t') ? Number(q.get('t')) : null;
// «Слои» — вид по умолчанию (D298); без них — только для сравнения
const layers = q.get('shell') !== 'plain';
const rigid = q.get('shell') === 'rigid';
const reduced = q.get('reduced') === '1';

/** Образцы листа: подпись и правки генома в единицах хранения. */
const ITEMS: [string, Partial<Record<keyof typeof GENE, number>>][] = [
  ['wild', {}],
  ['speed 0.80', { speed: 800 }],
  ['speed 1.20', { speed: 1200 }],
  ['speed 1.50', { speed: 1500 }],
  ['speed 1.60', { speed: 1600 }],
  ['speed 2.00', { speed: 2000 }],
  ['hp 0.70', { hp: 700 }],
  ['hp 1.60', { hp: 1600 }],
  ['hp 2.80', { hp: 2800 }],
  ['resist_kinetic 0.50', { resist_kinetic: 500 }],
  ['resist_oxidative 0.20', { resist_oxidative: 200 }],
  ['resist_oxidative 0.70', { resist_oxidative: 700 }],
  ['resist_enzymatic 0.50', { resist_enzymatic: 500 }],
  ['size 1.40', { size: 1400 }],
  ['armor_shell 5', { armor_shell: 5 }],
  ['armor_shell 12', { armor_shell: 12 }],
  ['armor_shell 25', { armor_shell: 25 }],
  ['split_on_death 1', { split_on_death: 1 }],
  ['split 1 + armor 12', { split_on_death: 1, armor_shell: 12 }],
  // дробящийся быстрее дикого: доли плюс жгутики с хвоста задней доли (D305)
  ['split 1 + speed 1.5', { split_on_death: 1, speed: 1500 }],
  ['split 1 + speed 2.0', { split_on_death: 1, speed: 2000 }],
  ['speed 1.5 + resist_ox 0.5', { speed: 1500, resist_oxidative: 500 }],
  [
    'armor 18 · hp 2.2 · size 1.4 · res_k 0.45 · speed 0.8',
    { armor_shell: 18, hp: 2200, size: 1400, resist_kinetic: 450, speed: 800 },
  ],
];

/**
 * Геном дикого типа с правками.
 *
 * @param patch правки генов в единицах хранения
 */
function genomeOf(patch: Partial<Record<keyof typeof GENE, number>>): Genome {
  const g = wildTypeGenome(content);
  for (const [name, v] of Object.entries(patch)) g[GENE[name as keyof typeof GENE]] = v;
  return g;
}

const W = 880;
const H = 512;
const COLS = 8;

const app = new Application();
const canvas = document.getElementById('field') as HTMLCanvasElement;
// Без верхнеуровневого `await`: цель сборки (es2020) его не знает. Сцена `app.stage` есть с
// конструктора; рендерер и тикер появляются после `init`, поэтому кадры и подгонка — в `then`.
const ready = app.init({
  canvas,
  width: innerWidth,
  height: innerHeight,
  resolution: Math.min(3, devicePixelRatio || 1),
  autoDensity: true,
  antialias: true,
  background: pal.bg,
});
const root = new Container();
app.stage.addChild(root);
const K = Math.min(
  5,
  Math.max(1, Math.ceil(Math.min(innerWidth / W, innerHeight / (H + 120)) * (devicePixelRatio || 1) * 2 - 1e-6) / 2),
);

const bg = new Graphics();
bg.rect(0, 0, W, H + 120).fill(living.field.stroma);
for (let row = 0; row < 3; row++) bg.rect(0, 70 + row * 165, W, 40).fill(living.field.lumen);
bg.rect(0, H + 30, W, 40).fill(living.field.lumen);
root.addChild(bg);
const flag = new Graphics();
root.addChild(flag);
const layer = new Container();
root.addChild(layer);

/**
 * Текстура тела в плотности страницы.
 *
 * @param spec спецификация тела
 * @param opt ядро осколка, ореол
 */
function tex(spec: BodySpec, opt: Parameters<typeof microbeTexture>[3] = {}): Texture {
  const t = microbeTexture(tones, spec, K, { layers, ...opt });
  return new Texture({ source: new CanvasSource({ resource: t.canvas, resolution: K }) });
}

interface Cell extends BodyMeshes {
  spec: BodySpec;
  tex: Texture;
  x: number;
  y: number;
  ph: number[];
  label: string;
}

const cells: Cell[] = ITEMS.map(([label, patch], i) => {
  const g = genomeOf(patch);
  const spec = bodySpec(g, quantizeForVisual(g));
  const ct = new Container();
  layer.addChild(ct);
  return {
    spec,
    tex: tex(spec),
    x: 55 + (i % COLS) * 110,
    y: 90 + Math.floor(i / COLS) * 165,
    ph: phases(visualKey(g) & 0xffff),
    label,
    ct,
    mr: null,
    ms: null,
  };
});

// сценарный распад: дробящийся идёт по нижней полосе, гибнет, передняя доля уходит осколком
const splitG = genomeOf({ split_on_death: 1 });
const splitSpec = bodySpec(splitG, quantizeForVisual(splitG));
const fragG = genomeOf({ size: 700 });
const fragSpec = bodySpec(fragG, quantizeForVisual(fragG));
const walker: Cell = {
  spec: splitSpec,
  tex: tex(splitSpec),
  x: 0,
  y: H + 50,
  ph: phases(9001),
  label: 'split_on_death 1 → DEATH',
  ct: new Container(),
  mr: null,
  ms: null,
};
layer.addChild(walker.ct);
const frag: Cell = {
  spec: fragSpec,
  tex: tex(fragSpec, { nucOff: lobeNuc(splitSpec, 0) }),
  x: 0,
  y: H + 50,
  ph: phases(9001),
  label: '',
  ct: new Container(),
  mr: null,
  ms: null,
};
layer.addChild(frag.ct);
const lobe = new Sprite();
lobe.anchor.set(0.5);
layer.addChild(lobe);
const lobeCv = document.createElement('canvas');
let lobeTex: Texture | null = null;
const CYCLE = 6;
const DIE_AT = 3;
const SPEED = 38.4; // px/с при скорости 1,0: 1,2 клетки в секунду

/** Кадровая текстура распада. */
function lobeTexture(o: Parameters<typeof paintDynamic>[4]): Texture {
  paintDynamic(lobeCv, tones, splitSpec, K, { layers, ...o });
  if (lobeTex === null || lobeTex.source.width !== lobeCv.width) {
    lobeTex?.destroy(true);
    lobeTex = new Texture({ source: new CanvasSource({ resource: lobeCv, resolution: K }) });
  } else lobeTex.source.update();
  return lobeTex;
}

const labels = document.getElementById('labels') as HTMLElement;
function placeLabels(s: number, ox: number): void {
  labels.innerHTML = '';
  for (const c of [...cells, walker]) {
    const d = document.createElement('div');
    d.textContent = c.label;
    Object.assign(d.style, {
      position: 'absolute',
      left: `${ox + (c === walker ? 8 * s : (c.x - 52) * s)}px`,
      top: `${(c.y + 30) * s}px`,
      width: `${104 * s}px`,
      font: '600 14px Inter, system-ui, sans-serif',
      textAlign: c === walker ? 'left' : 'center',
    });
    labels.append(d);
  }
}
/** Высота листа с нижней полосой распада и её подписью. */
const SHEET_H = H + 120;

function fit(): void {
  const s = Math.min(innerWidth / W, innerHeight / SHEET_H);
  const ox = Math.round((innerWidth - W * s) / 2);
  root.scale.set(s);
  root.x = ox;
  app.renderer.resize(innerWidth, innerHeight);
  placeLabels(s, ox);
}

/**
 * Образец на кадре: сетка, движение, жгутики (у вытянутого и у дробящегося быстрее дикого — D283, D305).
 *
 * @param c образец
 * @param t время косметики
 * @param h курс
 */
function drawCell(c: Cell, t: number, h: number): void {
  const G = bodyGeom(c.spec);
  const live = !reduced;
  const anim = animateBody(c, G, c.spec, c.tex, t, c.ph, live, rigid, false);
  const ha = (rotates(c.spec) ? h : 0) + anim.wig;
  anim.mesh.rotation = ha;
  c.ct.position.set(c.x, c.y);
  if (G.n > 0)
    drawFlagella(
      flag,
      c.x + Math.cos(ha) * anim.tail,
      c.y + Math.sin(ha) * anim.tail,
      ha,
      flagellaPoints(c.spec, live ? t : 0, 1.3),
      microbe.capsule,
      microbe.flag,
      0.9,
      anim.und,
    );
}

let clock = 0;
/**
 * Кадр листа.
 *
 * @param tk тикер Pixi
 */
function frame(tk: Ticker): void {
  clock += tk.deltaMS / 1000;
  const t = frozen ?? clock;
  flag.clear();
  for (const c of cells) drawCell(c, t, 0);
  // распад по кругу
  const phase = t % CYCLE;
  const G = bodyGeom(splitSpec);
  const deathX = 40 + SPEED * DIE_AT;
  if (phase < DIE_AT) {
    walker.x = 40 + SPEED * phase;
    walker.ct.visible = true;
    lobe.visible = false;
    frag.ct.visible = false;
    drawCell(walker, t, 0);
  } else {
    walker.ct.visible = false;
    const age = phase - DIE_AT;
    const f = splitFrame(age, G.a, G.k);
    if (f.phase === 'separate') {
      lobe.visible = true;
      lobe.alpha = 1;
      lobe.texture = lobeTexture({ split: { d: f.d, k: f.k } });
      lobe.position.set(deathX, walker.y);
      frag.ct.visible = false;
    } else {
      const ts = age - SEPARATE;
      lobe.visible = f.phase === 'lobe';
      if (f.phase === 'lobe') {
        lobe.texture = lobeTexture({
          lobe: { nuc: lobeNuc(splitSpec, 1), pale: f.pale, crumple: f.crumple, halo: f.halo },
        });
        lobe.position.set(deathX - G.a, walker.y);
        lobe.alpha = 1 - f.fade;
      }
      // осколок: от передней доли, разгон ×1,0 → ×1,3 за 1,2 с (C5), размер 0,7 проявляется. Облик —
      // по своему гену скорости, как у родителя: ускорение ×1,3 его не меняет (D304).
      const ramp = (u: number): number => 1 + 0.3 * smooth01(u / 1.2);
      let dist = 0;
      for (let u = 0; u < ts; u += 0.02) dist += SPEED * ramp(u) * Math.min(0.02, ts - u);
      frag.x = deathX + G.a + dist;
      frag.ct.visible = true;
      drawCell(frag, t, 0);
      frag.ct.scale.set(7.2 / 7 + (1 - 7.2 / 7) * smooth01(ts / 0.8));
    }
  }
}

void ready.then(() => {
  fit();
  addEventListener('resize', fit);
  app.ticker.add(frame);
});
