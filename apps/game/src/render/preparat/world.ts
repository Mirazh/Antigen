/**
 * Мир поля «Препарат» (D281–D291; ART, разделы 2.6 и 4.5): ткань, кровь, орган, башни, тела врагов с
 * движением, эффекты по событиям журнала, слои «Кратчайшие пути» и «Где строить», отметки выбора.
 *
 * Перенесено из исследования живого поля (`proto/render2.js`, ветка v4, коммит `bd3ab90`). Главное
 * отличие от демо — источник событий. Демо играло сценарий и знало будущее: когда существо погибнет,
 * по какому пути пойдёт, где вспыхнет нейтрофил. Игра знает только журнал ядра (§17.5, D130):
 * - курс тела — по истории позиций, а не по пути вперёд (`PoseTrack`);
 * - выстрел, попадание, гибель и прорыв — по записям `TOWER_SHOT`, `HIT`, `DEATH`, `LEAK`;
 * - анимация гибели играется ПОСЛЕ записи `DEATH` (D285), а не до неё;
 * - вспышки гейтятся по реальному времени (D290), остаток гибели живёт 1,2 с реального времени.
 *
 * Вид — только рисунок: ни одно число отсюда в ядро не уходит.
 */
import type { BiomeData, ContentIndex, FlowField, Genome, Layout, MutationCard } from '@antigen/core';
import {
  CellType,
  DAMAGE_TYPES,
  DIRS8,
  applyLayout,
  bakeTowerField,
  buildFlowField,
  canPlace,
  flowFieldClass,
  makeGrid,
  quantizeForVisual,
  visualKey,
  wildTypeGenome,
} from '@antigen/core';
import type { MeshSimple } from 'pixi.js';
import { CanvasSource, Container, DisplacementFilter, Graphics, Sprite, Texture } from 'pixi.js';

import { CELL_PX } from '../app';
import type { RenderApp } from '../app';
import type { CreatureInfo, CreatureRegistry } from '../creatures';
import { carrierMap } from '../creatures';
import type { Palette } from '../palette';
import type { CreatureViewState, PathogenView } from '../pathogen';
import type { BodySpec, BodyTexture, MicrobeTones, OrganState, Tex } from './bodies';
import {
  PIN,
  bodyGeom,
  bodySpec,
  flagellaPoints,
  hitShape,
  immuneCell,
  lobeNuc,
  microbeTexture,
  microbeTones,
  organ,
  organState,
  paintDynamic,
  pin,
  platelet,
  plinth,
  rbc,
  reticle,
  rotates,
  towerKind,
} from './bodies';
import {
  dashedRing,
  droplet,
  drawFlagella,
  hatch,
  hitTicks,
  makeGate,
  pores,
  pseudopod,
  scorch,
  sparks,
  tipAim,
} from './effects';
import type { Margins } from '../../ui/layout';
import { PoseTrack, animateBody, phases, smooth01 } from './motion';
import { splitFrame } from './split';
import type { Rgb } from './noise';
import { fbm, rngFor } from './noise';
import type { Edge } from './surround';
import { LOW, distAt, extendedInput, inletEdge } from './surround';
import type { TissueFields, TissueInput } from './tissue';
import { drawTissueOverlay, organCenter, spawnEdge, tissueColors } from './tissue';
import type { SurroundReply } from './tissue-client';

const TAU = Math.PI * 2;
const CELL = CELL_PX;

/** Сколько живёт остаток гибели после окна гибели, с реального времени (D290). */
const RESIDUE = 1.2;

/** За сколько секунд после появления блуждание входит в полную силу (D291). */
const WANDER_FADE_IN = 0.5;

/** Наибольшее блуждание поперёк хода, px (D291). */
const WANDER_MAX = 3;

/** Доля хода псевдоподии, на которой она касается цели и оставляет вмятину (ART, раздел 4.5). */
const MAC_TOUCH = 0.45;

/** Сколько записей держит статистика проверок: хватает на минуту боя, дальше старые уходят. */
const STATS_CAP = 512;

/**
 * Подвод врага ко входу (D322), px поля. Ядро ставит врага в центр клетки входа, а сосуд идёт дальше,
 * до края окна: рисунок первых `LEAD_TO` пути сдвинут назад по сосуду так, чтобы тело начинало за
 * краем окна — на видимое продолжение сосуда, полклетки до края карты и полдлины тела с запасом
 * `LEAD_GAP`, — но не больше `LEAD_MAX`, и к `LEAD_TO` догоняет место ядра. Где продолжение сосуда
 * длиннее (окна 21:9), тело проявляется за первые `LEAD_FADE` пути: иначе оно возникало бы посреди
 * просвета.
 */
const LEAD_FROM = 0.5 * CELL_PX;
const LEAD_TO = 1.45 * CELL_PX;
const LEAD_GAP = 2;
const LEAD_MAX = 2 * CELL_PX;
const LEAD_FADE = 0.4 * CELL_PX;

/** Пятно покоя под листком интерфейса (D322): сила и ширина спада от края листка, клетки. */
const PATCH_ALPHA = 0.62;
const PATCH_FALL = 1.6;
/** Вуаль «здесь не строят» над плотной тканью в слое «Где строить» (D322). */
const VEIL_ALPHA = 0.18;

/** Прямоугольник в пикселях поля: 32 на клетку, начало — левый верхний угол карты. */
export interface FieldRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Следы для проверок (этап 5 переноса): начала показанных вспышек и жизнь остатков гибели, в секундах `tr`. */
export interface WorldStats {
  /** Источник вспышки и время её начала: частота — не больше 2 Гц на источник (D290). */
  flashes: [string, number][];
  /** Остаток гибели: рождение и угасание — 1,2 с реального времени на любой скорости (D290). */
  residues: [number, number][];
}
/** Окно гибели, с реального времени (ART, раздел 4.5). */
const DYING = 0.9;
/** Окно прорыва: тело гаснет у ворот, с. */
const LEAKING = 0.45;
/** Длительности выстрелов по кадру, с: псевдоподия, взрыв, полёт капли (ART, раздел 4.5). */
const MAC_LEN = 0.5;
const BURST_LEN = 0.6;
const DROP_LEN = 0.4;
const PORES_LEN = 0.45;

/** Что мир читает у интерфейса каждый кадр. */
export interface WorldUi {
  paused: boolean;
  speed: number;
  /** Выбранный враг. */
  creature: number | null;
  /** Клетка за краем карты под курсором при размещении или в «Где строить» (D322), клетки карты. */
  hoverOut?: { x: number; y: number } | null;
  /** Карта, чьих носителей ищут флажками (D289). */
  find: string | null;
  /** Тип башни, показанной на поле («Показать», клик по башне). */
  show: string | null;
  /** Тип башни «отбора в зоне» из открытых подробностей карты (C12, атрибуция). */
  vs: string | null;
  routes: boolean;
  /** Слой «Где строить» виден: включён игроком или идёт размещение. */
  build: boolean;
  hoverCell: number;
  /** Башня, которую ставят (размещение), или `null`. */
  placing: string | null;
  cards: readonly MutationCard[];
  /** HP ядра в промилле от стартового (D286). */
  hpPermille: number;
}

/** Всё, что мир берёт при сборке. */
export interface StainWorldDeps {
  app: RenderApp;
  biome: BiomeData;
  content: ContentIndex;
  pal: Palette;
  registry: CreatureRegistry;
  thresholds: { damagedBelowPermille: number; criticalAtOrBelowPermille: number };
  seed: number;
  /**
   * Строение оболочки и режим движения: `layers` — «Слои» (D298, вид по умолчанию; `false` — только
   * `?shell=plain`), `rigid` — отладочная «Жёсткость», `reduced` — «меньше движения».
   */
  flags: { layers: boolean; rigid: boolean; reduced: boolean; immersive?: boolean };
  ui(): WorldUi;
}

/** Вид существа «Препарата»: сетка с текстурой тела, курс и фазы движения. */
interface StainView extends PathogenView {
  id: number;
  genome: Genome;
  spec: BodySpec;
  ct: Container;
  mr: MeshSimple | null;
  ms: MeshSimple | null;
  track: PoseTrack;
  ph: number[];
  sx: number;
  sy: number;
  placed: boolean;
  /** Последний удар макрофага: время, угол со стороны удара. */
  hit: { t: number; th: number } | null;
  /** Где тело нарисовано и как повёрнуто — для гибели после `DEATH`. */
  px: number;
  py: number;
  h: number;
  dyn: { cv: HTMLCanvasElement; tex: Texture | null; K: number; w: number; h: number } | null;
  /** Когда тело впервые поставлено на поле, `tr`; −1 — ещё не поставлено. */
  bornT: number;
  /** Сдвиг рисунка подводом ко входу, px поля (D322): 0 — рисунок у места ядра с блужданием. */
  lead: number;
  /** Проявление на подводе, где сосуд за краем карты длиннее подвода (D322): 0…1. */
  fade: number;
}

/** Выстрел по кадру. */
interface Shot {
  kind: 'mac' | 'burst' | 'drop';
  tower: { x: number; y: number };
  target: number;
  /** Где была цель при выстреле (взрыв нейтрофила остаётся на месте). */
  at: { x: number; y: number };
  t0: number;
  /** Слот башни — источник вспышки (D290). */
  slot: number;
  /** Площадь удара вокруг цели, клетки. */
  splash: number;
  /** Псевдоподия уже коснулась цели и оставила вмятину. */
  touched: boolean;
}

/** Гибель и прорыв после записи журнала. */
interface Ghost {
  kind: 'kinetic' | 'oxidative' | 'enzymatic' | 'leak' | 'lobe';
  spec: BodySpec;
  key: number;
  x: number;
  y: number;
  h: number;
  t0: number;
  mac: { x: number; y: number } | null;
  sp: Sprite | null;
  /** Своя кадровая текстура распада дробящегося (D285). */
  dyn?: { cv: HTMLCanvasElement; tex: Texture | null; K: number; w: number; h: number } | null;
}

/** Кэш текстур одной плотности. */
type TexCache = Map<string, Texture>;

/**
 * Мир «Препарата».
 */
export class StainWorld {
  private readonly d: StainWorldDeps;
  private readonly tones: MicrobeTones;
  private K = 1;
  private readonly caches = new Map<number, TexCache>();
  private cache: TexCache;
  // слои
  private readonly tissue: Sprite;
  /** Пятна покоя под листками интерфейса и вуаль «здесь не строят» — ткань за краем карты (D322). */
  private readonly patch = new Sprite();
  private readonly veil = new Sprite();
  private readonly laneBase = new Graphics();
  private patchCanvas: HTMLCanvasElement | null = null;
  /** Поля растра ткани вокруг карты, клетки; `null` — растр только под картой. */
  private margins: Margins | null = null;
  /** Ткань за краем карты из Worker-а: расстояния до проходимых клеток и низкочастотная копия. */
  private surround: {
    dist: Float32Array;
    W: number;
    H: number;
    lw: number;
    lh: number;
    low: Uint8ClampedArray;
    noise: Float32Array;
  } | null = null;
  private sheets: FieldRect[] = [];
  /** Сколько px поля видно за каждым краем карты до края страницы — длина подвода (D322). */
  private inlet = { l: 0, t: 0, r: 0, b: 0 };
  /** Входы на краю карты — клетка входа и сторона: там сосуд уходит за край и враг подводится. */
  private readonly lanes: { edge: Edge; x: number; y: number }[] = [];
  /** Где начинается карта дрейфа ткани, px поля. */
  private driftAt = { x: 0, y: 0 };
  /** Средний тон дальней периферии пришёл с растром (D322): странице — под фон, пока растр догоняет окно. */
  onFar: (rgb: Rgb) => void = () => {};
  /** Растр ткани лёг на поле: экран загрузки гаснет (D323). */
  onTissue: () => void = () => {};
  /** Дрожь ткани (смещение по карте дрейфа): снимается в режиме «меньше движения». */
  private readonly tissueDrift: DisplacementFilter;
  private readonly drift: Sprite;
  private readonly overlay = new Graphics();
  private overlayKey = '';
  private readonly bloodLayer = new Container();
  private readonly inlets = new Graphics();
  private readonly plinths = new Container();
  private readonly under = new Graphics();
  private readonly towerLayer = new Container();
  private readonly ghostLayer = new Container();
  private readonly organSprite: Sprite;
  private organKey = '';
  private readonly flag = new Graphics();
  private readonly fx = new Graphics();
  private readonly ghosts = new Container();
  private readonly organTop = new Graphics();
  private readonly top = new Graphics();
  private readonly selLayer = new Container();
  // состояние кадра
  private readonly views = new Map<number, StainView>();
  private readonly shots: Shot[] = [];
  private readonly dead: Ghost[] = [];
  private readonly residues: {
    kind: string;
    x: number;
    y: number;
    r: number;
    t0: number;
    mac: { x: number; y: number } | null;
  }[] = [];
  private readonly breaches: { a: number; t0: number }[] = [];
  private readonly foci = new Map<number, { sa: number; n: number; dmg: number }>();
  private readonly gate = makeGate(0.5);
  private towers: {
    x: number;
    y: number;
    type: string;
    kind: string;
    slot: number;
    radius: number;
    /** Площадь удара вокруг цели, клетки: эффект `aoe_radius` башни (C4), 0 — удар по одной цели. */
    splash: number;
    dmg: string;
  }[] = [];
  private readonly blood: {
    sp: Sprite;
    path: number;
    ph: number;
    lat: number;
    sc: number;
    rot: number;
    pl: boolean;
  }[] = [];
  private readonly paths: { pts: [number, number][]; L: number }[] = [];
  private tr = 0;
  private simT = 0;
  private readonly organAt: { x: number; y: number };
  private readonly coreHpStart: number;
  private fields: Pick<TissueFields, 'W' | 'H' | 'sdWalk'> | null = null;
  private readonly pinPool: Sprite[] = [];
  private readonly retPool: Sprite[] = [];
  private flowDir: Int8Array | null = null;
  private corridor: Uint8Array | null = null;
  private layoutRef: Layout = { biome: '', towers: [], barriers: [], zones: [] };

  constructor(deps: StainWorldDeps) {
    this.d = deps;
    this.tones = microbeTones(deps.pal);
    this.cache = new Map();
    this.caches.set(1, this.cache);
    this.organAt = organCenter(deps.biome);
    this.coreHpStart = deps.content.tuning.run.coreHp;
    const living = deps.pal.living;
    if (living === undefined) throw new Error('StainWorld: у палитры нет тонов живого поля');

    const f = deps.app.field;
    // ткань: до готовности фонового растра — плоская заглушка по клеткам (растр 1× приходит за секунды)
    // Под тканью — продолжение сосудов входов плоским просветом за край любой сетки (D322): пока растр
    // догоняет выросшее окно, за его краем виден тон дальней периферии, а сосуд не обрывается.
    f.addChild(this.laneBase);
    this.tissue = new Sprite(Texture.from(this.placeholder(this.mapInput())));
    f.addChild(this.tissue);
    // пятна покоя — сразу над тканью, под слоями, кровью и телами: листки лежат на периферии
    this.patch.visible = false;
    f.addChild(this.patch);
    this.drift = new Sprite(Texture.from(driftMap(deps.seed)));
    this.drift.width = deps.biome.width * CELL + 160;
    this.drift.height = deps.biome.height * CELL + 160;
    f.addChild(this.drift);
    this.tissueDrift = new DisplacementFilter({ sprite: this.drift, scale: 2.5 });
    this.tissueDrift.resolution = 'inherit';
    this.tissue.filters = deps.flags.reduced ? [] : [this.tissueDrift];
    this.veil.visible = false;
    f.addChild(this.veil);
    for (const sp of deps.biome.spawns) {
      const edge = inletEdge(deps.biome, sp);
      if (edge !== null) this.lanes.push({ edge, x: sp.x, y: sp.y });
    }
    if (this.immersive) this.drawLaneBase();
    f.addChild(this.overlay, this.bloodLayer, this.inlets, this.plinths, this.under, this.towerLayer, this.ghostLayer);
    this.organSprite = new Sprite();
    this.organSprite.anchor.set(0.5);
    this.organSprite.position.set(this.organAt.x, this.organAt.y);
    f.addChild(this.organSprite);
    deps.app.trails.addChild(this.flag);
    deps.app.effects.addChild(this.fx, this.ghosts, this.organTop, this.top, this.selLayer);
    this.drawInlets();
    // устья входа — у поля на фоне; в погружённой композиции сосуд уходит за край окна (D322)
    this.inlets.visible = !this.immersive;
    this.buildPaths();
    this.buildBlood();
    deps.registry.radiusOf = (g): number => bodyGeom(bodySpec(g, quantizeForVisual(g))).r;
    deps.registry.listen({
      shot: (slot, target, type) => this.onShot(slot, target, type),
      death: (c) => this.onDeath(c),
      leak: (c, dmg) => this.onLeak(c, dmg),
      waveStart: () => this.onWaveStart(),
    });
  }

  // ── ткань ──

  /** Биом поля. */
  get biome(): BiomeData {
    return this.d.biome;
  }

  /** Погружённая композиция (D322): ткань на всё окно, сосуды входов уходят за край. */
  private get immersive(): boolean {
    return this.d.flags.immersive === true;
  }

  /** Логическая карта биома — вход генератора ткани под картой. */
  private mapInput(): TissueInput {
    const { biome } = this.d;
    return { width: biome.width, height: biome.height, cells: biome.cells, core: biome.core, spawns: biome.spawns };
  }

  /**
   * Плоская заглушка ткани по типам клеток — пока фоновый растр считается.
   *
   * @param inp сетка ткани: карта или расширенная сетка
   */
  private placeholder(inp: TissueInput): HTMLCanvasElement {
    const F = this.d.pal.living?.field;
    const cv = document.createElement('canvas');
    cv.width = inp.width * CELL;
    cv.height = inp.height * CELL;
    const ctx = cv.getContext('2d');
    if (ctx === null || F === undefined) return cv;
    for (let y = 0; y < inp.height; y++) {
      for (let x = 0; x < inp.width; x++) {
        const c = inp.cells[y * inp.width + x];
        const tone =
          c === CellType.tissue || c === CellType.spawn_vessel ? F.lumen : c === CellType.buildable ? F.stroma : F.wall;
        ctx.fillStyle = `#${tone.toString(16).padStart(6, '0')}`;
        ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
      }
    }
    return cv;
  }

  /**
   * Вход для Worker-а ткани. С полями вокруг карты (D322) — расширенная сетка; пока растра ещё нет,
   * заглушка сразу ложится на всю сетку.
   *
   * @param m поля вокруг карты, клетки; `null` — ткань только под картой
   */
  tissueRequest(m: Margins | null = null): {
    input: TissueInput;
    colors: ReturnType<typeof tissueColors>;
    seed: number;
    surround: boolean;
  } {
    const { pal, seed } = this.d;
    if (pal.living === undefined) throw new Error('StainWorld: нет тонов ткани');
    const input = m === null ? this.mapInput() : extendedInput(this.mapInput(), m);
    if (this.tissueK === 0 && m !== null) {
      // Растра ещё нет — заглушка сразу на всю сетку, а кровь — сразу в продолжение сосуда.
      const old = this.tissue.texture;
      this.tissue.texture = Texture.from(this.placeholder(input));
      if (old !== Texture.EMPTY) old.destroy(true);
      this.tissue.position.set(-m.l * CELL, -m.t * CELL);
      this.useMargins(m);
    }
    return { input, colors: tissueColors(pal.living.field), seed, surround: m !== null };
  }

  /** Плотность растра ткани, который сейчас на поле: 0 — ткани из Worker-а ещё нет (заглушка). */
  tissueK = 0;

  /** Где растр ткани на странице, CSS px: оснастка проверяет, что ткань закрывает окно (D322). */
  tissueRect(): { x: number; y: number; w: number; h: number } {
    const b = this.tissue.getBounds();
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  }

  /**
   * Растр ткани из Worker-а: пиксели, карта областей и поля для волокон.
   *
   * @param K плотность растра
   * @param pixels RGBA
   * @param base поля и карта областей растра 1×
   * @param ext сетка растра: поля вокруг карты (D322) или `null`, её вход генератору и — с растром 1×
   *   расширенной сетки — ткань за краем карты
   */
  setTissue(
    K: number,
    pixels: Uint8ClampedArray,
    base: { region: Uint8Array; F: TissueFields },
    ext: { m: Margins | null; input: TissueInput; surround: SurroundReply | null } = {
      m: null,
      input: this.mapInput(),
      surround: null,
    },
  ): void {
    this.tissueK = K;
    const { biome, pal, seed } = this.d;
    const { W, H } = base.F;
    const m = ext.m;
    const cv = document.createElement('canvas');
    cv.width = W * K;
    cv.height = H * K;
    const ctx = cv.getContext('2d');
    if (ctx === null || pal.living === undefined) return;
    ctx.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, W * K, H * K), 0, 0);
    ctx.scale(K, K);
    // волокна — в прямоугольнике карты: строма есть только на ней
    const map = { x: base.F.ox, y: base.F.oy, w: biome.width * CELL, h: biome.height * CELL };
    drawTissueOverlay(ctx, base.F, base.region, ext.input, pal.living.field.fiber, pal.living.field.plasma2, seed, map);
    const old = this.tissue.texture;
    this.tissue.texture = new Texture({ source: new CanvasSource({ resource: cv, resolution: K }) });
    if (old !== Texture.EMPTY) old.destroy(true);
    this.tissue.position.set(m === null ? 0 : -m.l * CELL, m === null ? 0 : -m.t * CELL);
    this.fields = m === null ? base.F : mapWalk(base.F, m, biome.width * CELL, biome.height * CELL);
    if (!sameMargins(m, this.margins)) this.useMargins(m);
    if (m !== null && ext.surround !== null) this.setSurround(m, ext.input, ext.surround);
    this.onTissue();
  }

  /**
   * Сетка ткани сменила поля вокруг карты: пути крови до края сетки, карта дрейфа на всю сетку, слои
   * за краем карты — заново; пятна покоя и вуаль ждут ткань этой сетки.
   *
   * @param m поля вокруг карты, клетки; `null` — ткань только под картой
   */
  private useMargins(m: Margins | null): void {
    const { biome } = this.d;
    this.margins = m;
    this.surround = null;
    this.patch.visible = false;
    this.veil.visible = false;
    this.overlayKey = '';
    const mw = m === null ? 0 : m.l + m.r;
    const mh = m === null ? 0 : m.t + m.b;
    this.driftAt = { x: m === null ? 0 : -m.l * CELL, y: m === null ? 0 : -m.t * CELL };
    this.drift.width = (biome.width + mw) * CELL + 160;
    this.drift.height = (biome.height + mh) * CELL + 160;
    this.buildPaths();
    this.buildBlood();
  }

  /**
   * Продолжение сосудов входов плоским просветом за край любой сетки: видно только там, где растра нет.
   * Тянется до края страницы с запасом в клетку, а не «в бесконечность»: границы сцены — это и размер
   * снимка `extract`, и прямоугольник фильтров; просвет в 100 000 px делал снимок шириной 110 000 px.
   */
  private drawLaneBase(): void {
    const F = this.d.pal.living?.field;
    if (F === undefined) return;
    const { biome } = this.d;
    const far = { l: this.inlet.l + CELL, t: this.inlet.t + CELL, r: this.inlet.r + CELL, b: this.inlet.b + CELL };
    this.laneBase.clear();
    for (const lane of this.lanes) {
      const y0 = lane.y * CELL + 5;
      const x0 = lane.x * CELL + 5;
      const w = CELL - 10;
      if (lane.edge === 'left') this.laneBase.rect(-far.l, y0, far.l + CELL, w);
      else if (lane.edge === 'right') this.laneBase.rect(biome.width * CELL - CELL, y0, far.r + CELL, w);
      else if (lane.edge === 'top') this.laneBase.rect(x0, -far.t, w, far.t + CELL);
      else this.laneBase.rect(x0, biome.height * CELL - CELL, w, far.b + CELL);
    }
    this.laneBase.fill({ color: F.lumen });
  }

  /** Ткань за краем карты пришла с растром 1× (D322): вуаль, пятна покоя, тон дальней периферии. */
  private setSurround(m: Margins, inp: TissueInput, S: SurroundReply): void {
    const ox = -m.l * CELL;
    const oy = -m.t * CELL;
    // шум края пятна — один на растр: пятна перерисовываются на каждый сдвиг листков
    const noise = new Float32Array(S.lw * S.lh);
    for (let y = 0; y < S.lh; y++) {
      for (let x = 0; x < S.lw; x++) {
        noise[y * S.lw + x] =
          (fbm((ox + (x + 0.5) * LOW) / 70, (oy + (y + 0.5) * LOW) / 70, this.d.seed + 33, 2) - 0.5) * CELL;
      }
    }
    this.surround = { dist: S.dist, W: inp.width, H: inp.height, lw: S.lw, lh: S.lh, low: S.low, noise };
    // вуаль «здесь не строят»: над всей плотной тканью — и клетками `wall` карты, и периферией, одинаково
    const cv = document.createElement('canvas');
    cv.width = S.lw;
    cv.height = S.lh;
    const ctx = cv.getContext('2d');
    const ink = this.d.pal.iface?.ink ?? this.d.pal.ui;
    if (ctx !== null) {
      const img = ctx.createImageData(S.lw, S.lh);
      for (let i = 0; i < S.lw * S.lh; i++) {
        img.data[i * 4] = (ink >> 16) & 255;
        img.data[i * 4 + 1] = (ink >> 8) & 255;
        img.data[i * 4 + 2] = ink & 255;
        img.data[i * 4 + 3] = Math.round(VEIL_ALPHA * S.veil[i]);
      }
      ctx.putImageData(img, 0, 0);
    }
    const old = this.veil.texture;
    this.veil.texture = Texture.from(cv);
    if (old !== Texture.EMPTY) old.destroy(true);
    this.veil.position.set(ox, oy);
    this.veil.scale.set(LOW);
    this.patchCanvas = null;
    this.drawPatch();
    this.onFar(S.far);
  }

  /**
   * Листки интерфейса сдвинулись или сменились (D322): пятна покоя под ними перерисовываются.
   *
   * @param rects листки в пикселях поля
   */
  setSheets(rects: FieldRect[]): void {
    this.sheets = rects;
    this.drawPatch();
  }

  /**
   * Сколько пикселей поля видно за каждым краем карты до края страницы (D322): столько сосуда видно
   * за входом, и на столько подводится рисунок врага.
   *
   * @param px поле за краями карты, px поля
   * @param px.l слева
   * @param px.t сверху
   * @param px.r справа
   * @param px.b снизу
   */
  setInlet(px: { l: number; t: number; r: number; b: number }): void {
    this.inlet = px;
    if (this.immersive) this.drawLaneBase();
  }

  /**
   * Пятна покоя: низкочастотная копия той же ткани под каждым листком и на 1,6 клетки вокруг. На
   * проходимые и строимые клетки пятно не ложится: оно для текста и кнопок, а не для поля.
   */
  private drawPatch(): void {
    const S = this.surround;
    const m = this.margins;
    if (S === null || m === null || this.sheets.length === 0) {
      this.patch.visible = false;
      return;
    }
    const ox = -m.l * CELL;
    const oy = -m.t * CELL;
    const fall = PATCH_FALL * CELL;
    const dmin = new Float32Array(S.lw * S.lh).fill(Infinity);
    for (const r of this.sheets) {
      const reach = fall + CELL;
      const x0 = Math.max(0, Math.floor((r.x - reach - ox) / LOW));
      const x1 = Math.min(S.lw - 1, Math.ceil((r.x + r.w + reach - ox) / LOW));
      const y0 = Math.max(0, Math.floor((r.y - reach - oy) / LOW));
      const y1 = Math.min(S.lh - 1, Math.ceil((r.y + r.h + reach - oy) / LOW));
      for (let y = y0; y <= y1; y++) {
        const fy = oy + (y + 0.5) * LOW;
        const dy = Math.max(r.y - fy, 0, fy - (r.y + r.h));
        for (let x = x0; x <= x1; x++) {
          const fx = ox + (x + 0.5) * LOW;
          const dx = Math.max(r.x - fx, 0, fx - (r.x + r.w));
          const i = y * S.lw + x;
          const d = Math.hypot(dx, dy);
          if (d < dmin[i]) dmin[i] = d;
        }
      }
    }
    if (this.patchCanvas === null) {
      this.patchCanvas = document.createElement('canvas');
      this.patchCanvas.width = S.lw;
      this.patchCanvas.height = S.lh;
    }
    const cv = this.patchCanvas;
    const ctx = cv.getContext('2d');
    if (ctx === null) return;
    const img = ctx.createImageData(S.lw, S.lh);
    for (let i = 0; i < S.lw * S.lh; i++) {
      const d = dmin[i];
      if (d === Infinity) continue;
      const a = PATCH_ALPHA * (1 - smooth01((d + S.noise[i]) / fall));
      if (a <= 0) continue;
      const lx = ((i % S.lw) + 0.5) * LOW;
      const ly = (Math.floor(i / S.lw) + 0.5) * LOW;
      const guard = smooth01((distAt(S.dist, S.W, S.H, lx, ly) - 0.5) / 0.5);
      img.data[i * 4] = S.low[i * 3];
      img.data[i * 4 + 1] = S.low[i * 3 + 1];
      img.data[i * 4 + 2] = S.low[i * 3 + 2];
      img.data[i * 4 + 3] = Math.round(255 * a * guard);
    }
    ctx.putImageData(img, 0, 0);
    if (this.patch.texture.source.resource === cv) this.patch.texture.source.update();
    else {
      const old = this.patch.texture;
      this.patch.texture = Texture.from(cv);
      if (old !== Texture.EMPTY) old.destroy(true);
    }
    this.patch.position.set(ox, oy);
    this.patch.scale.set(LOW);
    this.patch.visible = true;
  }

  /**
   * Сдвиг рисунка подводом ко входу (D322): враг приходит из-за края окна. Считается по месту ядра —
   * по пройденному пути, а не по времени, поэтому есть и в режиме «меньше движения».
   *
   * @param sx место тела по ходу ядра, px поля
   * @param sy место тела по ходу ядра, px поля
   * @param half полдлины тела по ходу, px поля
   * @returns сдвиг рисунка, px поля, и проявление 0…1
   */
  private leadIn(sx: number, sy: number, half: number): [number, number, number] {
    if (!this.immersive) return [0, 0, 1];
    const { biome } = this.d;
    for (const lane of this.lanes) {
      const cx = (lane.x + 0.5) * CELL;
      const cy = (lane.y + 0.5) * CELL;
      const side = lane.edge === 'left' || lane.edge === 'right';
      if (Math.abs(side ? sy - cy : sx - cx) > CELL / 2) continue;
      const along =
        lane.edge === 'left'
          ? sx
          : lane.edge === 'right'
            ? biome.width * CELL - sx
            : lane.edge === 'top'
              ? sy
              : biome.height * CELL - sy;
      if (along >= LEAD_TO) continue;
      const seen =
        lane.edge === 'left'
          ? this.inlet.l
          : lane.edge === 'right'
            ? this.inlet.r
            : lane.edge === 'top'
              ? this.inlet.t
              : this.inlet.b;
      // центр клетки входа — в полуклетке от края карты: тело начинает целиком за краем окна
      const need = seen + LEAD_FROM + half + LEAD_GAP;
      const D = Math.min(need, LEAD_MAX) * (1 - smooth01((along - LEAD_FROM) / (LEAD_TO - LEAD_FROM)));
      const fade = need > LEAD_MAX ? smooth01((along - LEAD_FROM) / LEAD_FADE) : 1;
      const [ux, uy] = inward(lane.edge);
      return [-ux * D, -uy * D, fade];
    }
    return [0, 0, 1];
  }

  /** Карта медленного дрейфа ткани двигается за кадром (ART, раздел 2.6). */
  private drawInlets(): void {
    const F = this.d.pal.living?.field;
    if (F === undefined) return;
    const inp = this.mapInput();
    for (const s of this.d.biome.spawns) {
      const edge = spawnEdge(inp, s);
      const c = { x: (s.x + 0.5) * CELL, y: (s.y + 0.5) * CELL };
      const x = edge === 'left' ? 5 : edge === 'right' ? this.d.biome.width * CELL - 5 : c.x;
      const y = edge === 'top' ? 5 : edge === 'bottom' ? this.d.biome.height * CELL - 5 : c.y;
      const rx = edge === 'left' || edge === 'right' ? 4.5 : 12.5;
      const ry = edge === 'left' || edge === 'right' ? 12.5 : 4.5;
      this.inlets
        .ellipse(x, y, rx, ry)
        .fill({ color: F.membrane, alpha: 0.45 })
        .stroke({ width: 3, color: F.wall, alpha: 0.95 });
      this.inlets.ellipse(x, y, rx, ry).stroke({ width: 1, color: F.membrane, alpha: 0.9 });
    }
  }

  // ── пути крови и кратчайшие пути ──

  /**
   * Поле направлений дикого типа по расстановке (для слоя «Кратчайшие пути» и хода крови). Класс без
   * генов маршрута строму не проходит (D309), поэтому поле и главный коридор лежат только в сосудах.
   * Класс собирает ядро (`flowFieldClass`) — тем же путём, что у волны, с порогом стромы из контента.
   */
  private flow(layout: Layout): FlowField {
    const { biome, content } = this.d;
    const grid = makeGrid(biome);
    applyLayout(grid, layout);
    bakeTowerField(grid, layout, content);
    const out: FlowField = { dist: new Int32Array(grid.cells.length), dir: new Int8Array(grid.cells.length) };
    buildFlowField(grid, flowFieldClass(content, wildTypeGenome(content)), out);
    return out;
  }

  /**
   * Пути крови: от каждого входа до ядра по клеткам просвета (сосуд и вход), кратчайшим ходом по
   * четырём соседям. Кровь течёт только в сосуде: строма проходима для врага с генами маршрута (D309),
   * но это не просвет. С растром на всё окно (D322) путь начинается у края растра: кровь течёт и в
   * продолжении сосуда.
   */
  private buildPaths(): void {
    const { biome } = this.d;
    this.paths.length = 0;
    this.pathsMapLen = 0;
    const W = biome.width;
    const n = W * biome.height;
    const lumen = (i: number): boolean => {
      const c = biome.cells[i];
      return c === CellType.tissue || c === CellType.spawn_vessel || c === CellType.core_organ;
    };
    // расстояние до ядра по просвету — поиск в ширину от клеток ядра
    const dist = new Int32Array(n).fill(-1);
    const queue: number[] = [];
    for (let i = 0; i < n; i++) {
      if (biome.cells[i] === CellType.core_organ) {
        dist[i] = 0;
        queue.push(i);
      }
    }
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      const x = i % W;
      const y = Math.floor(i / W);
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= biome.height) continue;
        const j = ny * W + nx;
        if (dist[j] >= 0 || !lumen(j)) continue;
        dist[j] = dist[i] + 1;
        queue.push(j);
      }
    }
    const inp = this.mapInput();
    const m = this.margins;
    for (const s of biome.spawns) {
      let i = s.y * W + s.x;
      if (dist[i] < 0) continue;
      const start: [number, number] = [(s.x + 0.5) * CELL, (s.y + 0.5) * CELL];
      const edge = spawnEdge(inp, s);
      // за краем карты: у игры — 0,6 клетки до края поля, с растром на всё окно — до края растра
      const out = m !== null && inletEdge(inp, s) !== null;
      const reach = (side: number): number => (out ? side + 0.5 : 0.6) * CELL;
      if (edge === 'left') start[0] -= reach(m?.l ?? 0);
      if (edge === 'right') start[0] += reach(m?.r ?? 0);
      if (edge === 'top') start[1] -= reach(m?.t ?? 0);
      if (edge === 'bottom') start[1] += reach(m?.b ?? 0);
      const side = edge === 'left' ? m?.l : edge === 'right' ? m?.r : edge === 'top' ? m?.t : m?.b;
      const extra = out ? reach(side ?? 0) - 0.6 * CELL : 0;
      const pts: [number, number][] = [start];
      while (dist[i] > 0) {
        const x = i % W;
        const y = Math.floor(i / W);
        let next = -1;
        for (const [dx, dy] of [
          [1, 0],
          [0, 1],
          [0, -1],
          [-1, 0],
        ]) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= biome.height) continue;
          const j = ny * W + nx;
          if (dist[j] >= 0 && dist[j] < dist[i]) {
            next = j;
            break;
          }
        }
        if (next < 0) break;
        i = next;
        pts.push([((i % W) + 0.5) * CELL, (Math.floor(i / W) + 0.5) * CELL]);
      }
      let L = 0;
      for (let k = 1; k < pts.length; k++) L += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
      this.paths.push({ pts: simplify(pts), L });
      this.pathsMapLen += L - extra;
    }
  }

  /** Сколько клеток крови на путях без продолжения сосудов; с продолжением — пропорционально длине. */
  private static readonly BLOOD = 84;
  /** Из них эритроцитов — остальные тромбоциты. */
  private static readonly RBC = 54;
  /** Длина путей крови по карте, без продолжения сосудов за её краем, px поля. */
  private pathsMapLen = 0;

  private buildBlood(): void {
    for (const b of this.blood) b.sp.destroy();
    this.blood.length = 0;
    if (this.paths.length === 0) return;
    const rr = rngFor('rbc', this.d.seed);
    const rt = this.tex('rbc', () => rbc(this.d.pal, this.K));
    const pt = this.tex('platelet', () => platelet(this.d.pal, this.K));
    const len = this.paths.reduce((a, p) => a + p.L, 0);
    const scale = this.pathsMapLen > 0 ? len / this.pathsMapLen : 1;
    const n = Math.round(StainWorld.BLOOD * scale);
    const nRbc = Math.round(StainWorld.RBC * scale);
    for (let k = 0; k < n; k++) {
      const pl = k >= nRbc;
      const sp = new Sprite(pl ? pt : rt);
      sp.anchor.set(0.5);
      this.bloodLayer.addChild(sp);
      this.blood.push({
        sp,
        path: k % this.paths.length,
        ph: rr(),
        lat: (rr() - 0.5) * (pl ? 0.6 : 0.52),
        sc: 0.8 + rr() * (pl ? 0.4 : 0.45),
        rot: rr() * TAU,
        pl,
      });
    }
  }

  // ── текстуры ──

  /**
   * Текстура по ключу в кэше текущей плотности.
   *
   * @param key ключ
   * @param make как нарисовать
   */
  private tex(key: string, make: () => Tex | BodyTexture): Texture {
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const made = make();
    const res = 'res' in made ? made.res : this.K;
    const t = new Texture({ source: new CanvasSource({ resource: made.canvas, resolution: res }) });
    this.cache.set(key, t);
    return t;
  }

  /**
   * Режим «меньше движения» сменился во время игры — системной настройкой (C18.4: уважается по
   * умолчанию). Косметика читает флаг каждый кадр; дрожь ткани — фильтр, его снимают здесь.
   *
   * @param reduced режим включён
   */
  setReduced(reduced: boolean): void {
    this.d.flags.reduced = reduced;
    this.tissue.filters = reduced ? [] : [this.tissueDrift];
  }

  /**
   * Новая плотность растра текстур (масштаб поля × плотность экрана, шаг 0,5, до ×5): кэш своей
   * плотности, хранятся два последних (D288).
   *
   * @param K плотность
   */
  setDensity(K: number): void {
    if (K === this.K) return;
    const cache = this.caches.get(K) ?? new Map();
    this.caches.delete(K);
    this.caches.set(K, cache);
    this.K = K;
    this.cache = cache;
    for (const b of this.blood)
      b.sp.texture = b.pl
        ? this.tex('platelet', () => platelet(this.d.pal, K))
        : this.tex('rbc', () => rbc(this.d.pal, K));
    this.organKey = '';
    this.redrawTowers();
    // Тела гибели и прорыва ставят текстуру один раз: без замены вытесненный кэш уничтожил бы то, что
    // ещё на экране. Доли дробящегося рисуются заново каждый кадр.
    for (const g of this.dead) if (g.sp !== null && g.kind !== 'lobe') g.sp.texture = this.bodyTex(g.spec, g.key);
    while (this.caches.size > 2) {
      const first = this.caches.keys().next();
      if (first.done === true) break;
      const old = this.caches.get(first.value);
      this.caches.delete(first.value);
      if (old !== undefined) for (const t of old.values()) t.destroy(true);
    }
  }

  // ── башни и призрак ──

  /**
   * Башни по расстановке и призрак размещения — зовётся на каждое изменение расстановки и выбора.
   *
   * @param layout расстановка игрока
   */
  redrawStatics(layout: Layout): void {
    this.layoutRef = layout;
    this.redrawTowers();
  }

  private redrawTowers(): void {
    const { content } = this.d;
    this.plinths.removeChildren();
    this.towerLayer.removeChildren();
    this.towers = this.layoutRef.towers.map((t, slot) => {
      const kind = towerKind(t.type);
      const x = (t.x + 0.5) * CELL;
      const y = (t.y + 0.5) * CELL;
      const pl = new Sprite(this.tex(`plinth:${kind}`, () => plinth(this.d.pal, kind, this.K)));
      pl.anchor.set(0.5);
      pl.position.set(x, y);
      this.plinths.addChild(pl);
      const sp = new Sprite(this.tex(`cell:${kind}`, () => immuneCell(this.d.pal, kind, this.K)));
      sp.anchor.set(0.5);
      sp.position.set(x, y);
      this.towerLayer.addChild(sp);
      const data = content.towers[t.type];
      const splash = data?.effects.find((e) => e.kind === 'aoe_radius')?.value ?? 0;
      return { x, y, type: t.type, kind, slot, radius: data?.radius ?? 0, splash, dmg: data?.damageType ?? '' };
    });
    const ff = this.flow(this.layoutRef);
    this.flowDir = ff.dir;
    this.corridor = this.mainCorridor(ff);
    this.overlayKey = '';
  }

  /** Призрак башни под курсором: площадка и клетка вполсилы, пунктир дальности (D257). */
  private drawGhost(ui: WorldUi): void {
    this.ghostLayer.removeChildren();
    const { biome, content } = this.d;
    if (ui.placing === null || ui.hoverCell < 0) return;
    const data = content.towers[ui.placing];
    if (data === undefined) return;
    const kind = towerKind(ui.placing);
    const x = ((ui.hoverCell % biome.width) + 0.5) * CELL;
    const y = (Math.floor(ui.hoverCell / biome.width) + 0.5) * CELL;
    for (const [key, make] of [
      [`plinth:${kind}`, (): Tex => plinth(this.d.pal, kind, this.K)],
      [`cell:${kind}`, (): Tex => immuneCell(this.d.pal, kind, this.K)],
    ] as const) {
      const sp = new Sprite(this.tex(key, make));
      sp.anchor.set(0.5);
      sp.position.set(x, y);
      sp.alpha = 0.5;
      this.ghostLayer.addChild(sp);
    }
  }

  // ── вид существа для воспроизведения ──

  /**
   * Вид существа «Препарата» — фабрика для `Playback`: корень кладёт воспроизведение, рисует мир.
   *
   * @param genome геном группы
   * @param id id существа
   */
  view(genome: Genome, id: number): PathogenView {
    const q = quantizeForVisual(genome);
    const spec = bodySpec(genome, q);
    const ct = new Container();
    const v: StainView = {
      id,
      genome,
      spec,
      ct,
      root: ct,
      key: visualKey(genome),
      lod: 0,
      mr: null,
      ms: null,
      track: new PoseTrack(),
      ph: phases(id),
      sx: 0,
      sy: 0,
      placed: false,
      hit: null,
      px: 0,
      py: 0,
      h: 0,
      dyn: null,
      bornT: -1,
      lead: 0,
      fade: 1,
      tick: (_dt: number, s: CreatureViewState): void => {
        v.sx = s.x;
        v.sy = s.y;
        if (!v.placed) {
          v.placed = true;
          v.px = s.x;
          v.py = s.y;
        }
        v.track.push(s.x, s.y);
      },
    };
    this.views.set(id, v);
    return v;
  }

  // ── события журнала ──

  private towerAt(slot: number): (typeof this.towers)[number] | undefined {
    return this.towers[slot];
  }

  /** Следы для проверок: читает оснастка e2e и замеров, в кадре они только дописываются. */
  readonly stats: WorldStats = { flashes: [], residues: [] };

  private note<T>(list: T[], v: T): void {
    list.push(v);
    if (list.length > STATS_CAP) list.shift();
  }

  private onShot(slot: number, targetId: number, typeCode: number): void {
    const t = this.towerAt(slot);
    if (t === undefined) return;
    if (!this.gate(`tower:${slot}`, this.tr)) return;
    this.note(this.stats.flashes, [`tower:${slot}`, this.tr]);
    const dmg = DAMAGE_TYPES[typeCode];
    const target = this.d.registry.byId.get(targetId);
    const at = target ? { x: target.px, y: target.py } : { x: t.x, y: t.y };
    const kind =
      dmg === 'damage:kinetic'
        ? 'mac'
        : dmg === 'damage:oxidative'
          ? 'burst'
          : dmg === 'damage:enzymatic'
            ? 'drop'
            : null;
    if (kind === null) return;
    this.shots.push({
      kind,
      tower: { x: t.x, y: t.y },
      target: targetId,
      at,
      t0: this.tr,
      slot,
      splash: t.splash,
      touched: false,
    });
  }

  private onDeath(c: CreatureInfo): void {
    const v = this.views.get(c.id);
    this.views.delete(c.id);
    if (v === undefined) return;
    releaseDyn(v);
    const t = c.death !== null && c.death.tower >= 0 ? this.towerAt(c.death.tower) : undefined;
    // периодический урон фазы 0 — горение нейтрофила (D162): гибель — огнём
    const dmg = t === undefined ? 'damage:oxidative' : t.dmg;
    const kind =
      bodyGeom(v.spec).kind === 'split'
        ? 'lobe'
        : dmg === 'damage:kinetic'
          ? 'kinetic'
          : dmg === 'damage:enzymatic'
            ? 'enzymatic'
            : 'oxidative';
    const mac = t !== undefined && t.dmg === 'damage:kinetic' ? { x: t.x, y: t.y } : null;
    this.addGhost({ kind, spec: v.spec, key: v.key, x: v.px, y: v.py, h: v.h, t0: this.tr, mac, sp: null });
  }

  private onLeak(c: CreatureInfo, damage: number): void {
    const v = this.views.get(c.id);
    this.views.delete(c.id);
    if (v !== undefined) releaseDyn(v);
    if (v !== undefined)
      this.addGhost({
        kind: 'leak',
        spec: v.spec,
        key: v.key,
        x: v.px,
        y: v.py,
        h: v.h,
        t0: this.tr,
        mac: null,
        sp: null,
      });
    const a = Math.atan2(c.py - this.organAt.y, c.px - this.organAt.x);
    if (this.gate('breach', this.tr)) {
      this.breaches.push({ a, t0: this.tr });
      this.note(this.stats.flashes, ['breach', this.tr]);
    }
    if (damage > 0) {
      const f = this.foci.get(c.entrance) ?? { sa: 0, n: 0, dmg: 0 };
      f.sa += a;
      f.n++;
      f.dmg += damage;
      this.foci.set(c.entrance, f);
    }
  }

  private onWaveStart(): void {
    // Забываются только виды, которых на сцене уже нет: реестр получает журнал ПОСЛЕ воспроизведения,
    // и существа, вышедшие в тике записи `WAVE_START`, к этому моменту уже заведены. Очистка всех
    // видов оставляла их сиротами: тело стояло у входа, а выбор и карточка смотрели туда же.
    for (const [id, v] of this.views) {
      if (v.ct.parent !== null && !v.ct.destroyed) continue;
      releaseDyn(v);
      this.views.delete(id);
    }
    this.shots.length = 0;
  }

  private addGhost(g: Ghost): void {
    const sp = new Sprite(this.bodyTex(g.spec, g.key));
    sp.anchor.set(0.5);
    sp.position.set(g.x, g.y);
    sp.rotation = rotates(g.spec) ? g.h : 0;
    this.ghosts.addChild(sp);
    g.sp = sp;
    this.dead.push(g);
  }

  private bodyTex(spec: BodySpec, key: number, halo = 1): Texture {
    const layers = this.d.flags.layers;
    return this.tex(`body:${key}:${layers ? 1 : 0}:${halo}`, () =>
      microbeTexture(this.tones, spec, this.K, { layers, halo }),
    );
  }

  // ── кадр ──

  /**
   * Кадр мира: часы, кровь, башни, выстрелы, тела с движением, гибель, орган, слои, отметки выбора.
   *
   * @param dtMs длина кадра, мс
   */
  frame(dtMs: number): void {
    const ui = this.d.ui();
    const dt = Math.min(0.1, dtMs / 1000);
    if (!ui.paused) {
      this.tr += dt;
      this.simT += dt * ui.speed;
    }
    const reduced = this.d.flags.reduced;
    const t = reduced ? 0 : this.tr;
    const tr = this.tr;
    const { pal } = this.d;
    const living = pal.living;
    const iface = pal.iface;
    if (living === undefined || iface === undefined) return;
    const U = this.under;
    const F = this.fx;
    const FL = this.flag;
    const TOP = this.top;
    U.clear();
    F.clear();
    FL.clear();
    TOP.clear();
    this.organTop.clear();

    this.drift.x = this.driftAt.x - 80 + 40 * Math.sin((TAU * t) / 23);
    this.drift.y = this.driftAt.y - 80 + 30 * Math.sin((TAU * t) / 31 + 1);
    this.drawOverlay(ui, iface, living);
    this.drawGhost(ui);

    // кровь: к ядру по просвету, 0,85 клетки в секунду игрового времени
    for (const b of this.blood) {
      const path = this.paths[b.path];
      const L = path.L - 1.2 * CELL;
      if (L <= 0) continue;
      const d = (b.ph * L + this.simT * 0.85 * CELL) % L;
      const p = pointOn(path.pts, d);
      const nx = -Math.sin(p.h);
      const ny = Math.cos(p.h);
      b.sp.position.set(p.x + nx * b.lat * CELL, p.y + ny * b.lat * CELL);
      b.sp.scale.set(b.sc, b.sc * 0.82);
      b.sp.rotation = b.rot + p.h;
      b.sp.alpha = 0.9;
    }

    // поля и кольца башен — под телами
    for (const tw of this.towers) {
      if (tw.dmg === 'damage:signal') {
        const R = tw.radius * CELL;
        U.circle(tw.x, tw.y, R).fill({ color: pal.signal, alpha: 0.1 });
        dashedRing(U, tw.x, tw.y, R, pal.signal, 1.4, 0.75);
        for (let k = 0; k < 12; k++) {
          const f = (t * 0.25 + k / 12) % 1;
          const a = k * 2.399;
          U.circle(tw.x + Math.cos(a) * R * (0.25 + 0.7 * f), tw.y + Math.sin(a) * R * (0.25 + 0.7 * f), 1.3).fill({
            color: living.cell.granule,
            alpha: 0.45 * (1 - f),
          });
        }
      }
      if (tw.dmg === 'damage:oxidative') dashedRing(U, tw.x, tw.y, tw.radius * CELL, pal.ally, 1.1, 0.45);
      if (ui.show === tw.type) {
        dashedRing(U, tw.x, tw.y, tw.radius * CELL, pal.ally, 2, 0.95);
        TOP.circle(tw.x, tw.y, 23).stroke({ width: 5, color: iface.ink, alpha: 0.75 });
        TOP.circle(tw.x, tw.y, 23).stroke({ width: 2.6, color: pal.ally, alpha: 1 });
      }
      if (ui.vs === tw.type) dashedRing(TOP, tw.x, tw.y, 24, iface.ink, 1.8, 0.85);
    }

    // выстрелы
    const inBurst: { x: number; y: number; b: number; R: number }[] = [];
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      const k = tr - s.t0;
      const len = s.kind === 'mac' ? MAC_LEN : s.kind === 'burst' ? BURST_LEN : DROP_LEN + PORES_LEN;
      if (k > len) {
        this.shots.splice(i, 1);
        continue;
      }
      const target = this.views.get(s.target);
      const tx = target ? target.px : s.at.x;
      const ty = target ? target.py : s.at.y;
      if (s.kind === 'mac') {
        const ph = k / MAC_LEN;
        const rc = target ? halfWidth(target.spec) : 10;
        const [px, py] = tipAim(s.tower, tx, ty, rc, 0.85);
        pseudopod(F, s.tower, px, py, Math.sin(Math.PI * ph) * 0.85, living.cell.fill, living.cell.edge);
        // Вмятина — от показанной псевдоподии в момент касания, а не от каждой записи `HIT`: попадание
        // вспыхивает не чаще своего выстрела, то есть не чаще 2 Гц на башню (D290), как в демо.
        if (!s.touched && ph >= MAC_TOUCH && target !== undefined) {
          s.touched = true;
          target.hit = { t: tr, th: Math.atan2(s.tower.y - target.py, s.tower.x - target.px) };
          this.note(this.stats.flashes, [`hit:${s.slot}`, tr]);
        }
        if (ph > MAC_TOUCH && ph < 0.75) hitTicks(F, tx, ty, rc, s.tower, pal.kinetic, iface.surface);
      } else if (s.kind === 'burst') {
        const b = k / BURST_LEN;
        const R0 = s.splash * CELL;
        const R = reduced ? R0 : R0 * (0.45 + 0.55 * b);
        U.circle(s.at.x, s.at.y, R).fill({ color: pal.oxidative, alpha: reduced ? 0.16 : 0.24 * (1 - b) });
        F.circle(s.at.x, s.at.y, R).stroke({ width: 3.6, color: iface.surface, alpha: reduced ? 0.5 : 0.6 * (1 - b) });
        F.circle(s.at.x, s.at.y, R).stroke({ width: 1.8, color: pal.oxidative, alpha: reduced ? 0.8 : 0.95 * (1 - b) });
        if (b < 0.3) {
          const dx = s.at.x - s.tower.x;
          const dy = s.at.y - s.tower.y;
          const d = Math.hypot(dx, dy) || 1;
          const ux = dx / d;
          const uy = dy / d;
          const kk = reduced ? 0.5 : 1 - b / 0.3;
          const x0 = s.tower.x + ux * 12;
          const y0 = s.tower.y + uy * 12;
          const x1 = s.at.x - ux * 6;
          const y1 = s.at.y - uy * 6;
          F.moveTo(x0, y0)
            .lineTo(x1, y1)
            .stroke({ width: 4, color: iface.surface, alpha: 0.8 * kk, cap: 'round' });
          F.moveTo(x0, y0).lineTo(x1, y1).stroke({ width: 2, color: pal.oxidative, alpha: kk, cap: 'round' });
        }
        inBurst.push({ x: s.at.x, y: s.at.y, b, R: s.splash });
      } else {
        if (k < DROP_LEN) droplet(F, s.tower, tx, ty, k / DROP_LEN, pal.enzymatic, living.effect.dropletEdge);
        else if (target) pores(F, tx, ty, halfWidth(target.spec), pal.enzymatic, iface.surface, 0.9);
      }
    }

    // тела
    const carriers = this.carrierSet(ui);
    let npin = 0;
    let nret = 0;
    for (const v of this.views.values()) {
      if (!v.placed || v.ct.parent === null) continue;
      this.poseBody(v, t, dt, reduced, ui);
      const c = this.d.registry.byId.get(v.id);
      if (c !== undefined) {
        c.px = v.px;
        c.py = v.py;
      }
      // огонь под взрывом: искры у стойкого, подпалины у прочих
      for (const s of inBurst) {
        const r = bodyGeom(v.spec).r;
        if (Math.hypot(v.px - s.x, v.py - s.y) <= (s.R + 0.25 * (v.spec.size - 1)) * CELL) {
          const a = reduced ? 0.8 : 1 - s.b;
          if (v.spec.resist[1] >= 2) sparks(F, v.px, v.py, r, s, pal.oxidative, a);
          else scorch(F, v.px, v.py, r, pal.oxidative, a);
        }
      }
      // приглушение при выбранной угрозе: слабое, у ядра — никакого (решение исследования v3-7)
      const inCard = carriers !== null && c !== undefined && carriers.has(c.groupIndex);
      const nearCore = clamp01((5 - Math.hypot(v.px - this.organAt.x, v.py - this.organAt.y) / CELL) / 2);
      v.ct.alpha = (carriers !== null && !inCard ? 0.78 + 0.22 * nearCore : 1) * (ui.routes ? 0.85 : 1) * v.fade;
      const r = bodyGeom(v.spec).r;
      if (ui.creature === v.id) {
        const sp = this.poolSprite(this.retPool, nret++);
        sp.texture = this.tex(`ret:${r}`, () => reticle(pal, r, this.K));
        sp.anchor.set(0.5);
        sp.position.set(v.px, v.py);
      }
      if (inCard) {
        const sp = this.poolSprite(this.pinPool, npin++);
        sp.texture = this.tex('pin:new', () => pin(pal, 'new', this.K));
        sp.anchor.set(0.5, 1);
        sp.position.set(v.px, v.py - r - (ui.creature === v.id ? 9 : 4));
        sp.width = PIN.w;
        sp.height = PIN.h;
      }
    }
    for (let k = nret; k < this.retPool.length; k++) this.retPool[k].visible = false;
    for (let k = npin; k < this.pinPool.length; k++) this.pinPool[k].visible = false;

    this.drawDeaths(tr, reduced);
    this.drawOrgan(ui, t, tr, reduced);
  }

  /** Группы носителей выбранной угрозы — все с её геномом (D289, D306) — или `null`, если угроза не выбрана. */
  private carrierSet(ui: WorldUi): Set<number> | null {
    if (ui.find === null) return null;
    const spec = this.d.registry.spec();
    if (spec === null) return new Set();
    return new Set(carrierMap(ui.cards, spec).get(ui.find) ?? []);
  }

  private poolSprite(pool: Sprite[], k: number): Sprite {
    let sp = pool[k];
    if (sp === undefined) {
      sp = new Sprite();
      this.selLayer.addChild(sp);
      pool[k] = sp;
    }
    sp.visible = true;
    return sp;
  }

  /** Поза и движение тела (D291; ART, раздел 4.5). */
  private poseBody(v: StainView, t: number, dt: number, reduced: boolean, ui: WorldUi): void {
    const G = bodyGeom(v.spec);
    const live = !reduced;
    const rc = G.kind === 'long' ? G.W : G.kind === 'split' ? G.a : G.r;
    // курс — хорда по истории на полдлины тела назад, повёрнутый плавно
    const hTarget = v.track.chord(v.sx, v.sy, Math.max(4, 0.9 * G.half));
    const h = ui.paused ? v.track.heading : v.track.steer(hTarget, dt);
    let x = v.sx;
    let y = v.sy;
    let weave = 0;
    if (v.bornT < 0) v.bornT = this.tr;
    if (live) {
      // Блуждание входит плавно за первые полсекунды: иначе в кадре после появления тело прыгало бы
      // на всё смещение сразу (метрика скачка D291, этап 5).
      const fade = smooth01((this.tr - v.bornT) / WANDER_FADE_IN);
      const w1 = TAU * 0.23;
      const w2 = TAU * 0.51;
      let sw = fade * (2 * Math.sin(w1 * t + v.ph[0]) + Math.sin(w2 * t + v.ph[1]));
      // блуждание — в пределах просвета, и прижатое к стенке тело уходит только внутрь (ART, раздел
      // 4.5): у каждой стороны от хода свой предел, до стенки с этой стороны.
      const [lo, hi] = this.wanderLimits(v.sx, v.sy, h, rc);
      sw = Math.max(lo, Math.min(hi, sw));
      let surge: number;
      if (G.kind === 'long') surge = 1.1 * Math.sin(TAU * 0.9 * t + v.ph[2]);
      else if (G.kind === 'split') surge = 2.2 * Math.sin(TAU * 0.7 * t + v.ph[3] - 0.6);
      else surge = 0.5 * Math.sin(TAU * 0.45 * t + v.ph[2]);
      surge *= fade;
      const ch = Math.cos(h);
      const sh = Math.sin(h);
      x += ch * surge - sh * sw;
      y += sh * surge + ch * sw;
      if (G.kind !== 'round') {
        const dsw = 2 * w1 * Math.cos(w1 * t + v.ph[0]) + w2 * Math.cos(w2 * t + v.ph[1]);
        weave = Math.max(-0.25, Math.min(0.25, Math.atan2(dsw, 38.4 * v.spec.speed * ui.speed)));
      }
    }
    // Подвод ко входу (D322): рисунок, а с ним выбор, рамка и флажок, приходит из-за края окна.
    const [lx, ly, fade] = this.leadIn(v.sx, v.sy, G.half);
    v.lead = Math.hypot(lx, ly);
    v.fade = fade;
    x += lx;
    y += ly;
    v.px = x;
    v.py = y;
    v.h = h;
    v.ct.position.set(x, y);

    // текстура: удар по круглому — кадровая вмятина, иначе общая текстура тела
    let tex: Texture;
    let hitNow = false;
    const tau = v.hit ? this.tr - v.hit.t : 1;
    if (v.hit && tau < 0.26 && G.kind === 'round') {
      const hs = hitShape(v.spec, tau, v.hit.th, this.d.flags.rigid);
      if (hs.dent || hs.arc) {
        tex = this.dynTex(v, (cv) =>
          paintDynamic(cv, this.tones, v.spec, this.K, { dent: hs.dent, arc: hs.arc, layers: this.d.flags.layers }),
        );
        hitNow = true;
      } else tex = this.bodyTex(v.spec, v.key);
    } else tex = this.bodyTex(v.spec, v.key);

    const anim = animateBody(v, G, v.spec, tex, t, v.ph, live, this.d.flags.rigid, hitNow);
    let wig = anim.wig;
    const und = anim.und;
    const m = anim.mesh;
    wig += weave;
    m.rotation = (rotates(v.spec) ? h : 0) + wig;
    const living = this.d.pal.living;
    // Жгутики — у вытянутого и у дробящегося быстрее дикого (D283, D305); у дробящегося основание
    // идёт за задней долей (`tail`). Гибнущая доля и остаток гибели рисуются без них.
    if (living !== undefined && G.n > 0) {
      const ha = h + wig;
      drawFlagella(
        this.flag,
        x + Math.cos(ha) * anim.tail,
        y + Math.sin(ha) * anim.tail,
        ha,
        flagellaPoints(v.spec, live ? t : 0, v.id * 0.7),
        living.microbe.capsule,
        living.microbe.flag,
        v.ct.alpha * 0.9,
        und,
      );
    }
  }

  /**
   * Пределы блуждания поперёк хода, px (D291; ART, раздел 4.5: «в пределах просвета: тело, уже
   * прижатое к стенке, уходит только внутрь»). Просвет здесь — проходимая область `sdWalk`: сосуд
   * вместе со стромой, и стенка — плотная ткань. По строме после D309 ходят только враги с генами
   * маршрута (|`path_preference`| от порога `tuning.movement` или `tower_fear` > 0); враг без них
   * идёт по сосуду, по его оси (D310), и предел у него тот же — до плотной ткани, а не до стенки
   * сосуда. Это временное решение владельца от 2026-09-27, а не канон: D291 не уточнён, к нему
   * вернутся (журнал `docs/agents/preparat-game-log.md`, «Открыто», п. 12). У каждой стороны от хода
   * свой предел: тело отходит к ней не дальше, чем до стенки с этой стороны за вычетом полутолщины,
   * и не дальше 3 px; прижатое к стенке с одной стороны качается к другой. Общий запас до стенки
   * сосуда гасил бы блуждание в ноль у всех, кто идёт по строме. До растра ткани стенок не знают —
   * ±3 px.
   *
   * @param x место тела по ходу ядра
   * @param y место тела по ходу ядра
   * @param h курс тела: смещение блуждания идёт по нормали (−sin h, cos h)
   * @param rc полутолщина тела поперёк хода
   * @returns нижний (≤ 0) и верхний (≥ 0) пределы смещения по нормали
   */
  private wanderLimits(x: number, y: number, h: number, rc: number): [number, number] {
    const f = this.fields;
    if (f === null) return [-WANDER_MAX, WANDER_MAX];
    const nx = -Math.sin(h);
    const ny = Math.cos(h);
    const far = Math.ceil(rc + WANDER_MAX);
    // Сколько тело может отойти в сторону `sign`: шаг в 1 px по нормали до первой клетки вне прохода.
    const reach = (sign: number): number => {
      for (let s = 0; s <= far; s++) {
        const xi = Math.max(0, Math.min(f.W - 1, Math.round(x + sign * nx * s)));
        const yi = Math.max(0, Math.min(f.H - 1, Math.round(y + sign * ny * s)));
        if (f.sdWalk[yi * f.W + xi] >= 0) return Math.max(0, s - rc);
      }
      return WANDER_MAX;
    };
    return [-Math.min(WANDER_MAX, reach(-1)), Math.min(WANDER_MAX, reach(1))];
  }

  private dynTex(v: { dyn?: StainView['dyn'] }, paint: (cv: HTMLCanvasElement) => BodyTexture): Texture {
    const d = v.dyn ?? (v.dyn = { cv: document.createElement('canvas'), tex: null, K: 0, w: 0, h: 0 });
    paint(d.cv);
    if (d.tex === null || d.K !== this.K || d.w !== d.cv.width || d.h !== d.cv.height) {
      d.tex?.destroy(true);
      d.tex = new Texture({ source: new CanvasSource({ resource: d.cv, resolution: this.K }) });
      d.K = this.K;
      d.w = d.cv.width;
      d.h = d.cv.height;
    } else d.tex.source.update();
    return d.tex;
  }

  /** Гибель по типу урона и остаток (D290; ART, раздел 4.5). */
  private drawDeaths(tr: number, reduced: boolean): void {
    const { pal } = this.d;
    const living = pal.living;
    const iface = pal.iface;
    if (living === undefined || iface === undefined) return;
    const F = this.fx;
    for (let i = this.dead.length - 1; i >= 0; i--) {
      const g = this.dead[i];
      const sp = g.sp;
      if (sp === null) continue;
      const age = tr - g.t0;
      if (g.kind === 'lobe') {
        // распад дробящегося на виду (D285): доли расходятся, затем задняя гаснет, передняя уходит осколком
        const G = bodyGeom(g.spec);
        const f = splitFrame(age, G.a, G.k);
        if (f.phase === 'done') {
          sp.destroy();
          g.dyn?.tex?.destroy(true);
          this.dead.splice(i, 1);
          continue;
        }
        if (f.phase === 'separate') {
          sp.texture = this.dynTex(g, (cv) =>
            paintDynamic(cv, this.tones, g.spec, this.K, { split: { d: f.d, k: f.k }, layers: this.d.flags.layers }),
          );
          sp.position.set(g.x, g.y);
        } else {
          sp.texture = this.dynTex(g, (cv) =>
            paintDynamic(cv, this.tones, g.spec, this.K, {
              lobe: { nuc: lobeNuc(g.spec, 1), pale: f.pale, crumple: f.crumple, halo: f.halo },
              layers: this.d.flags.layers,
            }),
          );
          sp.position.set(g.x - Math.cos(g.h) * G.a, g.y - Math.sin(g.h) * G.a);
          sp.alpha = 1 - f.fade;
        }
        continue;
      }
      const win = g.kind === 'leak' ? LEAKING : DYING;
      const r = bodyGeom(g.spec).r;
      if (age > win) {
        sp.destroy();
        this.dead.splice(i, 1);
        if (g.kind !== 'leak') this.residues.push({ kind: g.kind, x: g.x, y: g.y, r, t0: tr, mac: g.mac });
        continue;
      }
      const k = Math.min(1, age / win);
      if (g.kind === 'leak') {
        sp.alpha = 1 - k;
        sp.scale.set(1 - 0.5 * k);
      } else if (g.kind === 'kinetic' && g.mac !== null) {
        const x = g.x + (g.mac.x - g.x) * k * 0.8;
        const y = g.y + (g.mac.y - g.y) * k * 0.8;
        sp.position.set(x, y);
        sp.scale.set(1 - 0.7 * k);
        sp.alpha = 1 - k * 0.6;
        pseudopod(F, g.mac, x, y, 1, living.cell.fill, living.cell.edge);
      } else if (g.kind === 'enzymatic') {
        sp.scale.set(1 + 0.1 * k, 1 - 0.55 * k);
        sp.alpha = 1 - k * 0.5;
        pores(F, g.x, g.y, r, pal.enzymatic, iface.surface, 1);
      } else {
        sp.scale.set(reduced ? 1 : 1 + 0.25 * k);
        sp.alpha = 1 - k;
        for (let q = 0; q < 6; q++) {
          const a = (q * TAU) / 6 + 0.3;
          const d = r + 3 + (reduced ? 6 : 14 * k);
          F.poly([
            g.x + Math.cos(a) * d,
            g.y + Math.sin(a) * d,
            g.x + Math.cos(a + 0.35) * (d - 4),
            g.y + Math.sin(a + 0.35) * (d - 4),
            g.x + Math.cos(a - 0.3) * (d - 5),
            g.y + Math.sin(a - 0.3) * (d - 5),
          ])
            .fill({ color: living.microbe.body, alpha: 0.9 * (1 - k) })
            .stroke({ width: 1.4, color: pal.oxidative, alpha: 1 - k });
        }
      }
    }
    for (let i = this.residues.length - 1; i >= 0; i--) {
      const s = this.residues[i];
      const k = (tr - s.t0) / RESIDUE;
      if (k > 1) {
        this.note(this.stats.residues, [s.t0, tr]);
        this.residues.splice(i, 1);
        continue;
      }
      const a = (1 - k) * 0.9;
      if (s.kind === 'kinetic' && s.mac !== null) {
        F.circle(s.mac.x - 3, s.mac.y + 2, 4.2)
          .fill({ color: living.microbe.body, alpha: a })
          .stroke({ width: 1.2, color: living.microbe.membrane, alpha: a });
      } else if (s.kind === 'oxidative') {
        F.circle(s.x, s.y, s.r * 0.8).stroke({ width: 2, color: living.effect.ash, alpha: a * 0.8 });
        for (let q = 0; q < 5; q++)
          F.circle(s.x + Math.cos(q * 1.3) * (s.r + 3), s.y + Math.sin(q * 1.3) * (s.r + 3), 1.4).fill({
            color: living.effect.ash,
            alpha: a,
          });
      } else if (s.kind === 'enzymatic') {
        dashedRing(F, s.x, s.y, s.r * 0.9, living.microbe.membrane, 1.3, a * 0.8);
        for (const q of [0.4, 2.2, 4.1])
          F.circle(s.x + Math.cos(q) * s.r * 0.9, s.y + Math.sin(q) * s.r * 0.9, 1.8).stroke({
            width: 1.3,
            color: pal.enzymatic,
            alpha: a,
          });
      }
    }
  }

  /** Орган: состояние по HP (D286), пульс, очаги со стороны входов и дуга прорыва (D290). */
  private drawOrgan(ui: WorldUi, t: number, tr: number, reduced: boolean): void {
    const { pal, thresholds } = this.d;
    const living = pal.living;
    if (living === undefined) return;
    const st: OrganState = organState(
      ui.hpPermille,
      thresholds.damagedBelowPermille,
      thresholds.criticalAtOrBelowPermille,
    );
    const key = `${st}:${this.K}`;
    if (key !== this.organKey) {
      this.organKey = key;
      this.organSprite.texture = this.tex(`organ:${st}`, () => organ(pal, st, this.K));
    }
    const pulseA = reduced ? 0 : st === 'healthy' ? 0.03 : st === 'damaged' ? 0.02 : 0.01;
    const pulseF = st === 'critical' ? 0.6 : 0.9;
    this.organSprite.scale.set(1 + pulseA * Math.sin(TAU * pulseF * t));
    const O = living.organ;
    const OT = this.organTop;
    const C = this.organAt;
    // Очаги — урон, который орган несёт СЕЙЧАС: восстановленное между волнами HP (`coreHpRestore`)
    // убирает их, иначе «здоровый» орган носил бы очаги всего забега (D286: ровная паренхима).
    const missing = Math.max(0, this.coreHpStart - Math.trunc((this.coreHpStart * ui.hpPermille) / 1000));
    if (missing === 0) this.foci.clear();
    let total = 0;
    for (const b of this.foci.values()) total += b.dmg;
    const carried = total > missing ? missing / total : 1;
    const buckets = [...this.foci.values()]
      .map((b) => ({ a: b.sa / b.n, dmg: b.dmg * carried }))
      .sort((p, q) => p.a - q.a);
    for (const b of buckets) {
      const f = Math.min(1, b.dmg / this.coreHpStart / 0.3);
      const la = b.a + (Math.sin(b.a) < 0 ? 1 : -1) * ((55 * Math.PI) / 180);
      const x0 = C.x + Math.cos(la) * 22;
      const y0 = C.y + Math.sin(la) * 22;
      const R = 4 + 6 * f;
      const pts: number[] = [];
      for (let q = 0; q < 9; q++) {
        const bb = la + (q / 9) * TAU;
        const rr = R * (q % 2 ? 0.62 : 1) * (0.85 + (0.3 * ((q * 7) % 5)) / 4);
        pts.push(x0 + Math.cos(bb) * rr, y0 + Math.sin(bb) * rr);
      }
      OT.poly(pts)
        .fill({ color: O.damage, alpha: 0.5 + 0.3 * f })
        .stroke({ width: 1.4, color: O.inflamed, alpha: 0.9 });
    }
    for (let i = this.breaches.length - 1; i >= 0; i--) {
      const b = this.breaches[i];
      const since = tr - b.t0;
      if (since > 0.5) {
        this.breaches.splice(i, 1);
        continue;
      }
      const k = since / 0.5;
      const R = reduced ? 37 : 34 + 7 * k;
      const al = reduced ? 0.85 : 0.95 * (1 - k);
      OT.moveTo(C.x + Math.cos(b.a - 0.55) * R, C.y + Math.sin(b.a - 0.55) * R)
        .arc(C.x, C.y, R, b.a - 0.55, b.a + 0.55)
        .stroke({ width: 6, color: living.effect.breachDark, alpha: al * 0.8, cap: 'round' });
      OT.moveTo(C.x + Math.cos(b.a - 0.55) * R, C.y + Math.sin(b.a - 0.55) * R)
        .arc(C.x, C.y, R, b.a - 0.55, b.a + 0.55)
        .stroke({ width: 3.2, color: living.effect.breach, alpha: al, cap: 'round' });
    }
  }

  /** Главный коридор: клетки кратчайшего пути от каждого входа до ядра. */
  private mainCorridor(ff: FlowField): Uint8Array {
    const { biome } = this.d;
    const out = new Uint8Array(biome.width * biome.height);
    for (const s of biome.spawns) {
      let i = s.y * biome.width + s.x;
      for (let k = 0; k < out.length; k++) {
        out[i] = 1;
        const dir = ff.dir[i];
        if (dir < 0) break;
        const [dx, dy] = DIRS8[dir];
        i = (Math.floor(i / biome.width) + dy) * biome.width + (i % biome.width) + dx;
        if (biome.cells[i] === CellType.core_organ) break;
      }
    }
    return out;
  }

  /** Слои «Кратчайшие пути» и «Где строить» — перерисовываются только при смене состояния. */
  private drawOverlay(ui: WorldUi, iface: NonNullable<Palette['iface']>, living: NonNullable<Palette['living']>): void {
    const out = ui.hoverOut ?? null;
    const key = `${ui.routes}|${ui.build}|${ui.hoverCell}|${ui.placing}|${this.towers.length}|${out?.x},${out?.y}`;
    if (key === this.overlayKey) return;
    this.overlayKey = key;
    const G = this.overlay;
    G.clear();
    this.veil.visible = ui.build && this.surround !== null;
    if (!ui.routes && !ui.build) return;
    this.drawLanes(G, ui, iface);
    const { biome, content } = this.d;
    const grid = makeGrid(biome);
    applyLayout(grid, this.layoutRef);
    for (let r = 0; r < biome.height; r++) {
      for (let c = 0; c < biome.width; c++) {
        if (grid.cells[r * biome.width + c] === CellType.wall) continue;
        G.rect(c * CELL + 0.5, r * CELL + 0.5, CELL - 1, CELL - 1).stroke({
          width: 1,
          color: iface.gridLine,
          alpha: 0.18,
        });
      }
    }
    if (ui.build) {
      for (let r = 0; r < biome.height; r++) {
        for (let c = 0; c < biome.width; c++) {
          const i = r * biome.width + c;
          const v = grid.cells[i];
          const x = c * CELL;
          const y = r * CELL;
          if (v === CellType.buildable) {
            const ok = canPlace(grid, i);
            G.rect(x + 2, y + 2, CELL - 4, CELL - 4)
              .fill({ color: ok ? iface.buildOk : iface.buildBlock, alpha: 0.16 })
              .stroke({ width: 1.6, color: ok ? iface.buildOkEdge : iface.buildBlockEdge, alpha: 0.85 });
            if (!ok) hatch(G, x, y, CELL, iface.buildBlockEdge);
          } else if (v === CellType.tower) {
            G.rect(x + 2, y + 2, CELL - 4, CELL - 4).stroke({ width: 2, color: this.d.pal.ally, alpha: 0.95 });
          } else if (v === CellType.tissue || v === CellType.spawn_vessel) {
            hatch(G, x, y, CELL, iface.pathHatch, 0.28);
          }
        }
      }
      if (ui.hoverCell >= 0) {
        const c = ui.hoverCell % biome.width;
        const r = Math.floor(ui.hoverCell / biome.width);
        G.rect(c * CELL + 1, r * CELL + 1, CELL - 2, CELL - 2).stroke({ width: 2.6, color: iface.ink, alpha: 0.9 });
        const data = ui.placing !== null ? content.towers[ui.placing] : undefined;
        if (data !== undefined && grid.cells[ui.hoverCell] === CellType.buildable) {
          dashedRing(G, (c + 0.5) * CELL, (r + 0.5) * CELL, data.radius * CELL, this.d.pal.ally, 2, 0.9);
        }
      }
    }
    if (ui.routes && this.flowDir !== null) {
      for (let i = 0; i < biome.width * biome.height; i++) {
        const d = this.flowDir[i];
        const v = grid.cells[i];
        if (d < 0 || !(v === CellType.tissue || v === CellType.buildable || v === CellType.spawn_vessel)) continue;
        const c = i % biome.width;
        const r = Math.floor(i / biome.width);
        const x = (c + 0.5) * CELL;
        const y = (r + 0.5) * CELL;
        const [dx, dy] = DIRS8[d];
        const l = Math.hypot(dx, dy);
        const ux = dx / l;
        const uy = dy / l;
        const main = this.corridor !== null && this.corridor[i] === 1;
        if (main) G.rect(c * CELL + 1, r * CELL + 1, CELL - 2, CELL - 2).fill({ color: iface.routeCell, alpha: 0.14 });
        routeArrow(G, x, y, ux, uy, main ? iface.routeMain : iface.routeSide, main);
      }
    }
    void living;
  }

  /**
   * Слои за краем карты (D322), в продолжении сосудов входов: «Кратчайшие пути» — заливка коридора и
   * стрелки к карте, «Где строить» — штриховка «путь врага», гаснущая к краю окна; и рамка клетки за
   * краем карты под курсором — как над нестроимой клеткой карты, без круга дальности. Сетка клеток —
   * только на карте: она показывает, где кончается игровое пространство.
   */
  private drawLanes(G: Graphics, ui: WorldUi, iface: NonNullable<Palette['iface']>): void {
    const m = this.margins;
    if (m === null) return;
    for (const lane of this.lanes) {
      const [ux, uy] = inward(lane.edge);
      const n = lane.edge === 'left' ? m.l : lane.edge === 'right' ? m.r : lane.edge === 'top' ? m.t : m.b;
      for (let k = 1; k <= n; k++) {
        const x = (lane.x - ux * k) * CELL;
        const y = (lane.y - uy * k) * CELL;
        if (ui.build) hatch(G, x, y, CELL, iface.pathHatch, 0.28 * Math.max(0.45, 1 - k / 6));
        if (ui.routes) {
          G.rect(x + 1, y + 1, CELL - 2, CELL - 2).fill({ color: iface.routeCell, alpha: 0.14 });
          routeArrow(G, x + CELL / 2, y + CELL / 2, ux, uy, iface.routeMain, true);
        }
      }
    }
    const out = ui.hoverOut ?? null;
    if (ui.build && out !== null) {
      G.rect(out.x * CELL + 1, out.y * CELL + 1, CELL - 2, CELL - 2).stroke({
        width: 2.6,
        color: iface.ink,
        alpha: 0.9,
      });
    }
  }

  /** Башня под точкой: для клика по башне (сведения в подробностях). */
  pickTower(x: number, y: number): string | null {
    let best: string | null = null;
    let bd = 17;
    for (const t of this.towers) {
      const d = Math.hypot(t.x - x, t.y - y);
      if (d < bd) {
        bd = d;
        best = t.type;
      }
    }
    return best;
  }
}

/**
 * Стрелка слоя «Кратчайшие пути» в точке: главный коридор — толще и ярче.
 *
 * @param G графика слоя
 * @param x точка, px поля
 * @param y точка, px поля
 * @param ux направление хода
 * @param uy направление хода
 * @param col цвет
 * @param main главный коридор
 */
function routeArrow(G: Graphics, x: number, y: number, ux: number, uy: number, col: number, main: boolean): void {
  const w = main ? 2.2 : 1.3;
  const a = main ? 0.95 : 0.6;
  const sz = main ? 8 : 6.5;
  const px = -uy;
  const py = ux;
  const x0 = x - ux * sz;
  const y0 = y - uy * sz;
  const x1 = x + ux * sz * 0.35;
  const y1 = y + uy * sz * 0.35;
  G.moveTo(x0, y0).lineTo(x1, y1).stroke({ width: w, color: col, alpha: a, cap: 'round' });
  G.poly([
    x1 + ux * sz * 0.6,
    y1 + uy * sz * 0.6,
    x1 + px * sz * 0.42,
    y1 + py * sz * 0.42,
    x1 - px * sz * 0.42,
    y1 - py * sz * 0.42,
  ]).fill({ color: col, alpha: a });
}

/**
 * Направление внутрь карты от входа на её краю.
 *
 * @param edge край карты
 */
function inward(edge: Edge): [number, number] {
  return edge === 'left' ? [1, 0] : edge === 'right' ? [-1, 0] : edge === 'top' ? [0, 1] : [0, -1];
}

/** Поля растра совпадают. */
function sameMargins(a: Margins | null, b: Margins | null): boolean {
  if (a === null || b === null) return a === b;
  return a.l === b.l && a.t === b.t && a.r === b.r && a.b === b.b;
}

/**
 * Проходимость растра на всё окно в координатах карты (D322): по ней мир держит блуждание тел в
 * просвете (D291).
 *
 * @param F поля расширенной сетки
 * @param m поля вокруг карты, клетки
 * @param mw ширина карты, px поля
 * @param mh высота карты, px поля
 */
function mapWalk(F: TissueFields, m: Margins, mw: number, mh: number): Pick<TissueFields, 'W' | 'H' | 'sdWalk'> {
  const sub = new Float32Array(mw * mh);
  for (let y = 0; y < mh; y++) {
    const from = (y + m.t * CELL) * F.W + m.l * CELL;
    sub.set(F.sdWalk.subarray(from, from + mw), y * mw);
  }
  return { W: mw, H: mh, sdWalk: sub };
}

/** Ломаная без промежуточных точек на прямых участках: курс крови меняется только на изгибах. */
function simplify(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts;
  const out: [number, number][] = [pts[0]];
  for (let k = 1; k < pts.length - 1; k++) {
    const [ax, ay] = out[out.length - 1];
    const [bx, by] = pts[k];
    const [cx, cy] = pts[k + 1];
    if (Math.abs((bx - ax) * (cy - by) - (by - ay) * (cx - bx)) > 1e-6) out.push(pts[k]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Отпустить кадровую текстуру вмятины снятого с поля вида.
 *
 * У каждого круглого тела, которого коснулась псевдоподия, свой холст и своя `Texture` на весь его
 * век. У `CanvasSource` в Pixi 8 сборка мусора выключена, поэтому без явного разрушения текстура жила
 * в рендерере до конца забега: за двенадцать волн — 160 GL-текстур и почти 200 холстов, по одному
 * на каждого убитого. Вызывается, когда вид уже снят со сцены воспроизведением, — рисовать эту
 * текстуру больше некому.
 */
function releaseDyn(v: { dyn: StainView['dyn'] }): void {
  v.dyn?.tex?.destroy(true);
  v.dyn = null;
}

/** Полуширина тела — остриё псевдоподии касается края. */
function halfWidth(b: BodySpec): number {
  const G = bodyGeom(b);
  return G.kind === 'long' ? G.W : G.kind === 'split' ? G.a : G.r;
}

/** Ограничить отрезком [0, 1]. */
function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Точка на ломаной по расстоянию от начала: позиция и курс отрезка. */
function pointOn(pts: [number, number][], d: number): { x: number; y: number; h: number } {
  let rest = d;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const seg = Math.hypot(x1 - x0, y1 - y0);
    if (rest <= seg || i === pts.length - 1) {
      const k = seg > 0 ? Math.min(1, Math.max(0, rest / seg)) : 0;
      return { x: x0 + (x1 - x0) * k, y: y0 + (y1 - y0) * k, h: Math.atan2(y1 - y0, x1 - x0) };
    }
    rest -= seg;
  }
  const p = pts[pts.length - 1];
  return { x: p[0], y: p[1], h: 0 };
}

/**
 * Карта медленного дрейфа ткани для фильтра смещения: низкое разрешение, при растяжении — плавные волны.
 *
 * @param seed сид косметики
 */
function driftMap(seed: number): HTMLCanvasElement {
  const W = 116;
  const H = 84;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  if (ctx === null) return cv;
  const img = ctx.createImageData(W, H);
  const P = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const j = (y * W + x) * 4;
      P[j] = Math.max(0, Math.min(255, fbm(x / 14, y / 14, seed + 301, 3) * 255));
      P[j + 1] = Math.max(0, Math.min(255, fbm(x / 14, y / 14, seed + 302, 3) * 255));
      P[j + 2] = 128;
      P[j + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}
