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
  DIRS8,
  applyLayout,
  bakeTowerField,
  buildFlowField,
  canPlace,
  flowFieldClass,
  makeGrid,
  quantizeForVisual,
  towerRadiusUnits,
  visualKey,
  wildTypeGenome,
} from '@antigen/core';
import type { MeshSimple } from 'pixi.js';
import { CanvasSource, Container, DisplacementFilter, Graphics, Mesh, MeshGeometry, Sprite, Texture } from 'pixi.js';

import { CELL_PX } from '../app';
import type { RenderApp } from '../app';
import type { CreatureInfo, CreatureRegistry } from '../creatures';
import { carrierMap } from '../creatures';
import type { Palette } from '../palette';
import type { CreatureViewState, PathogenView } from '../pathogen';
import type { BodySpec, BodyTexture, MicrobeTones, Tex } from './bodies';
import {
  PIN,
  bodyGeom,
  bodySpec,
  flagellaPoints,
  hitShape,
  microbeTexture,
  microbeTones,
  paintDynamic,
  pin,
  platelet,
  rbc,
  reticle,
  rotates,
} from './bodies';
import type { BloodPath, FlowSet, OrganSpec, Stream } from './blood-flow';
import { FLOW_B, OUT as FLOW_OUT, bloodPaths, buildSet, buildStream, place as placeFlow } from './blood-flow';
import type { CombatTower, Dmg, Pose } from './combat';
import { CombatLog } from './combat';
import type { FieldCover, LiveBody } from './combat-fx';
import { CombatFx, coverOf } from './combat-fx';
import { HealthLog } from './health';
import type { OrganLevel } from './organ-art';
import { CONTACT_OFF, OrganRig, drawSickle, organOpaqueR, paintOrganF, paintVestibuleF } from './organ-art';
import { OrganModel, breachSide } from './organ-model';
import { dashedRing, drawFlagella, hatch, makeGate } from './effects';
import type { Margins } from '../../ui/layout';
import { PoseTrack, animateBody, phases, smooth01 } from './motion';
import { SelectedHud } from './selected';
import type { Rgb } from './noise';
import { fbm } from './noise';
import type { TowerKind } from './tower-art';
import { paintPlinth, paintTowerRest, towerFace, towerKindOf } from './tower-art';
import type { TowerPlace } from './tower-bodies';
import { TowerBodies } from './tower-bodies';
import type { Edge } from './surround';
import { LOW, distAt, extendedInput, inletEdge } from './surround';
import type { TissueFields, TissueInput } from './tissue';
import { drawTissueOverlay, organCenter, spawnEdge, tissueColors } from './tissue';
import type { SurroundReply } from './tissue-client';

const TAU = Math.PI * 2;
const CELL = CELL_PX;

/**
 * Рисунок органа и ворота в ткани — для конца пути крови под органом: радиус диска органа (`organ` в
 * `bodies.ts`: `R = 31·s`) и полуширина ворот в стенке сосуда (`gateMask` в `tissue.ts`: ±20 px).
 */

/** Наименьший вынос начала пути крови за край карты, px поля: дальше видимого продолжения сосуда. */
const FLOW_FAR_MIN = 6 * CELL_PX;

/** За сколько секунд после появления блуждание входит в полную силу (D291). */
const WANDER_FADE_IN = 0.5;

/** Наибольшее блуждание поперёк хода, px (D291). */
const WANDER_MAX = 3;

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
/** Окно прорыва: тело гаснет у ворот, с. */
const LEAKING = 0.45;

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
  /** HP ядра — точное: уничтоженный вид органа — при ровно нуле (D325). */
  coreHp: number;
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

/** Прорыв к ядру после записи журнала: тело гаснет у ворот (гибель рисует `CombatFx`, вид E). */
interface Ghost {
  spec: BodySpec;
  key: number;
  x: number;
  y: number;
  h: number;
  t0: number;
  sp: Sprite | null;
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
  /**
   * Волна, в которой текстура тела вида последний раз понадобилась (ключ кэша → номер волны): виды,
   * которых не было и в прошлой волне, освобождаются на старте следующей — геном меняется от волны
   * к волне, и без этого кэш тел рос бы на каждый вид за весь забег.
   */
  private readonly bodyUse = new Map<string, number>();
  private waveNo = 0;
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
  private organKey = '';
  // Орган F (D325): тело — над кровью, преддверие — под ней; канвы и текстуры переиспользуются. Обе
  // канвы рисуются в покое и лежат на одной сетке: жизнь и вдавливание — поза её узлов (`OrganRig`)
  private readonly organRig = new OrganRig();
  private readonly organGeom = new MeshGeometry({
    positions: this.organRig.vertices,
    uvs: this.organRig.uvs,
    indices: this.organRig.indices,
  });
  private readonly organMesh = new Mesh({ geometry: this.organGeom, texture: Texture.EMPTY });
  private readonly vestMesh = new Mesh({ geometry: this.organGeom, texture: Texture.EMPTY });
  private readonly organCv = document.createElement('canvas');
  private readonly vestCv = document.createElement('canvas');
  private organTex: Texture | null = null;
  private vestTex: Texture | null = null;
  /** Орган по данным игры: уровень, урон долей, реакции, ноль (`organ-model.ts`). */
  private readonly organ = new OrganModel();
  /** Перерисовок органа — для проверок. */
  organPaints = 0;
  /** Что орган показывает сейчас — для проверок. */
  organLog: { level: OrganLevel; hp: number; lobes: number[]; hits: number; bright: number; fall: number } | null =
    null;
  private readonly flag = new Graphics();
  private readonly ghosts = new Container();
  private readonly organTop = new Graphics();
  private readonly top = new Graphics();
  private readonly selLayer = new Container();
  /** Фагосомы в телах макрофагов — над телами башен. */
  private readonly phagoG = new Graphics();
  /** Призрак размещаемой башни: основание и тело вполсилы; канва одна — перерисовывается на смену клетки. */
  private readonly ghostPlinth = new Sprite();
  private readonly ghostBody = new Sprite();
  private ghostKey = '';
  private ghostTex: Texture | null = null;
  private ghostPlinthTex: Texture | null = null;
  // состояние кадра
  private readonly views = new Map<number, StainView>();
  /** Прорывы к ядру: тела гаснут у ворот. */
  private readonly dead: Ghost[] = [];
  private readonly gate = makeGate(0.5);
  private towers: {
    x: number;
    y: number;
    type: string;
    kind: TowerKind | null;
    slot: number;
    radius: number;
    /** Площадь удара вокруг цели, клетки: эффект `aoe_radius` башни (C4), 0 — удар по одной цели. */
    splash: number;
    dmg: string;
  }[] = [];
  /** Бой глазами представления (вид E): выстрелы, попадания, гибель и статусы — из журнала. */
  private readonly log: CombatLog;
  /** Тела башен вида E с объёмом. */
  private readonly bodies: TowerBodies;
  /** Боевая подача вида E: действия, контакты, гибель, статусы, поле тучной. */
  private readonly combat: CombatFx;
  /** HP существ по ленте фактов Worker-а (D325): полоса и числа выбранного. */
  private readonly health = new HealthLog();
  /** Подписи выбранного врага — в пикселях окна, над всеми слоями. */
  private readonly hud = new Container();
  /** Плашка HP и табло чисел выбранного врага (D325). */
  private readonly selected: SelectedHud;
  /** Покрытие тучной под курсором при размещении: клетка и покрытие. */
  private preview: { cell: number; cover: FieldCover } | null = null;
  // кровоток — вариант Б исследования «Кровоток» (`blood-flow.ts`)
  private readonly paths: BloodPath[] = [];
  private streams: Stream[] = [];
  private flowSet: FlowSet | null = null;
  private readonly flowSprites: Sprite[] = [];
  private flowOut = new Float64Array(0);
  /** Вынос начала пути за край карты, px поля — путь строится заново, только если видимое продолжение сосуда его переросло. */
  private flowFar = 0;
  /**
   * Часы потока, с: ход частиц (ускоряется скоростью игры, вдвое медленнее в «меньше движения») и
   * вращение (стоит в «меньше движения» — замирает там, где было). Кадр потока — функция этих часов.
   */
  private readonly flowClock = { D: 0, Dspin: 0 };
  private tr = 0;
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
    this.log = new CombatLog(deps.content);
    this.bodies = new TowerBodies(deps.pal, this.plinths, this.towerLayer, this.phagoG);
    this.combat = new CombatFx({
      pal: deps.pal,
      mapWidth: deps.biome.width,
      log: this.log,
      bodies: this.bodies,
      live: (id) => this.liveBody(id),
      eachLive: (fn) => {
        for (const v of this.views.values()) {
          if (!v.placed || v.ct.parent === null) continue;
          fn(v.id, { x: v.px, y: v.py, r: halfWidth(v.spec), h: v.h, spec: v.spec, key: v.key });
        }
      },
      bodyTex: (spec, key) => this.bodyTex(spec, key),
      noteResidue: (born, end) => this.note(this.stats.residues, [born, end]),
    });
    // Порядок слоёв вида E: поле тучной и всплеск — под основаниями; тела башен, фагосомы, гибель и
    // отростки — над ними, но под живыми врагами (слой существ выше поля): живой враг виден всегда.
    // преддверие органа F — продолжение просвета сосуда: под кровью, кровь в нём течёт
    this.vestMesh.position.set(this.organAt.x, this.organAt.y);
    f.addChild(
      this.vestMesh,
      this.overlay,
      this.bloodLayer,
      this.inlets,
      this.combat.under,
      this.plinths,
      this.under,
      this.towerLayer,
      this.phagoG,
      this.combat.dead,
      this.combat.pods,
      this.ghostLayer,
    );
    this.ghostPlinth.anchor.set(0.5);
    this.ghostBody.anchor.set(0.5);
    this.ghostPlinth.alpha = 0.5;
    this.ghostBody.alpha = 0.5;
    this.ghostLayer.addChild(this.ghostPlinth, this.ghostBody);
    this.ghostLayer.visible = false;
    this.organMesh.position.set(this.organAt.x, this.organAt.y);
    f.addChild(this.organMesh);
    deps.app.trails.addChild(this.flag);
    // статусы — над врагами, эффекты — над ними
    deps.app.effects.addChild(this.combat.status, this.combat.fx, this.ghosts, this.organTop, this.top, this.selLayer);
    // подписи выбранного — над иконками поведения: числа и плашка не уходят под тела соседей
    deps.app.icons.addChild(this.hud);
    const pixi = deps.app.app;
    this.selected = new SelectedHud({
      pal: deps.pal,
      health: this.health,
      log: this.log,
      hud: this.hud,
      stage: () => ({ x: pixi.stage.position.x, y: pixi.stage.position.y, s: pixi.stage.scale.x }),
      screen: () => ({ w: pixi.screen.width, h: pixi.screen.height }),
      resolution: () => pixi.renderer.resolution,
    });
    this.drawInlets();
    // устья входа — у поля на фоне; в погружённой композиции сосуд уходит за край окна (D322)
    this.inlets.visible = !this.immersive;
    // У поля на фоне поток обрезан прямоугольником карты: частицы не выходят на поля страницы.
    // Погружённая композиция продолжает сосуды за край окна — там обрезки нет (П3 «Кровотока»).
    if (!this.immersive) {
      const mask = new Graphics()
        .rect(0, 0, deps.biome.width * CELL, deps.biome.height * CELL)
        .fill({ color: 0xffffff });
      f.addChild(mask);
      this.bloodLayer.mask = mask;
    }
    // пути крови — по клеткам просвета карты; от полей окна они не зависят: поток начинается за краем
    // карты на своё удаление (`ensureFlow`)
    this.paths.push(...bloodPaths(deps.biome));
    this.ensureFlow();
    deps.registry.radiusOf = (g): number => bodyGeom(bodySpec(g, quantizeForVisual(g))).r;
    deps.registry.listen({
      shot: (slot, target, type) => this.onShot(slot, target, type),
      hit: (id, slot, damage) => this.onHit(id, slot, damage),
      death: (c) => this.onDeath(c),
      leak: (c, dmg) => this.onLeak(c, dmg),
      waveStart: () => this.onWaveStart(),
      facts: (f) => this.health.onFacts(f, this.tr),
      end: () => this.onSliceEnd(),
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
    this.ensureFlow();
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
   * Поле направлений дикого типа по расстановке (для слоя «Кратчайшие пути») и поле замедления тучных,
   * запечённое ядром (`bakeTowerField`: покрытие для рисунка поля и статуса замедления). Класс без
   * генов маршрута строму не проходит (D309), поэтому поле и главный коридор лежат только в сосудах.
   * Класс собирает ядро (`flowFieldClass`) — тем же путём, что у волны, с порогом стромы из контента.
   */
  private flow(layout: Layout): { ff: FlowField; slow: Int32Array } {
    const { biome, content } = this.d;
    const grid = makeGrid(biome);
    applyLayout(grid, layout);
    bakeTowerField(grid, layout, content);
    const out: FlowField = { dist: new Int32Array(grid.cells.length), dir: new Int8Array(grid.cells.length) };
    buildFlowField(grid, flowFieldClass(content, wildTypeGenome(content)), out);
    return { ff: out, slow: grid.towerField.slowPermille };
  }

  /**
   * Поток крови варианта Б: перестраивается, только если его ещё нет или видимое продолжение сосуда за
   * краем карты переросло вынос начала пути. Смена окна, при которой поток помещается, его не трогает:
   * частицы — функция часов, и строй не прыгает.
   */
  private ensureFlow(): void {
    if (this.paths.length === 0) return;
    const need = this.flowFarNeed();
    if (this.flowSet !== null && this.streams.length === this.paths.length && need <= this.flowFar) return;
    this.flowFar = Math.max(FLOW_FAR_MIN, need + 2 * CELL);
    this.buildFlow();
  }

  /** Насколько начало пути крови должно лежать за краем карты: за видимым продолжением сосуда с запасом. */
  private flowFarNeed(): number {
    if (!this.immersive) return FLOW_FAR_MIN;
    const inp = this.mapInput();
    let need = 0;
    for (const p of this.paths) {
      const edge = spawnEdge(inp, p.spawn);
      const seen =
        edge === 'left' ? this.inlet.l : edge === 'right' ? this.inlet.r : edge === 'top' ? this.inlet.t : this.inlet.b;
      need = Math.max(need, seen + CELL);
    }
    return need;
  }

  /** Органа диск и ворота — для конца пути крови под органом. */
  private organSpec(): OrganSpec {
    return { x: this.organAt.x, y: this.organAt.y, gateOff: CONTACT_OFF, radius: organOpaqueR };
  }

  private buildFlow(): void {
    for (const sp of this.flowSprites) sp.destroy();
    this.flowSprites.length = 0;
    const { biome } = this.d;
    const inp = this.mapInput();
    const organSpec = this.organSpec();
    this.streams = this.paths.map((p) => {
      const edge = spawnEdge(inp, p.spawn);
      const cx = (p.spawn.x + 0.5) * CELL;
      const cy = (p.spawn.y + 0.5) * CELL;
      const at: [number, number] =
        edge === 'left'
          ? [0, cy]
          : edge === 'right'
            ? [biome.width * CELL, cy]
            : edge === 'top'
              ? [cx, 0]
              : [cx, biome.height * CELL];
      return buildStream(p.pts, at, this.flowFar, organSpec, FLOW_B);
    });
    // плотность игры: 54 эритроцита и 12 тромбоцитов на длину путей по карте; за краем — столько же на px
    const total = this.streams.reduce((a, S) => a + S.len, 0);
    const onMap = this.streams.reduce((a, S) => a + S.len - S.mapAt, 0);
    const k = onMap > 0 ? total / onMap : 1;
    const set = buildSet(this.streams, Math.round(FLOW_B.rbcN * k), Math.round(FLOW_B.plN * k), organSpec, FLOW_B);
    this.flowSet = set;
    this.flowOut = new Float64Array(set.n * FLOW_OUT);
    for (let i = 0; i < set.n; i++) {
      const sp = new Sprite();
      sp.anchor.set(0.5);
      this.bloodLayer.addChild(sp);
      this.flowSprites.push(sp);
    }
    this.retextureFlow();
  }

  /** Текстуры частиц нынешней плотности: эритроцит игры и мягкий тромбоцит (П7). */
  private retextureFlow(): void {
    const set = this.flowSet;
    if (set === null) return;
    const rt = this.tex('rbc', () => rbc(this.d.pal, this.K));
    const pt = this.tex('platelet', () => platelet(this.d.pal, this.K));
    for (let i = 0; i < set.n; i++) this.flowSprites[i].texture = set.pl[i] === 1 ? pt : rt;
  }

  /**
   * Кадр потока: часы идут по кадру (на паузе стоят, ×2 и ×3 ускоряют, «меньше движения» — ход вдвое
   * медленнее и вращение замирает на месте), положения — функция часов.
   *
   * @param dt длина кадра, с (уже ограничена)
   * @param ui состояние интерфейса
   * @param reduced «меньше движения»
   */
  private drawFlow(dt: number, ui: WorldUi, reduced: boolean): void {
    const set = this.flowSet;
    if (set === null) return;
    if (!ui.paused) {
      this.flowClock.D += dt * ui.speed * (reduced ? FLOW_B.redK : 1);
      if (!reduced) this.flowClock.Dspin += dt * ui.speed;
    }
    const o = this.flowOut;
    placeFlow(set, this.streams, FLOW_B, this.flowClock, o);
    for (let k = 0; k < set.n; k++) {
      const sp = this.flowSprites[k];
      const j = k * FLOW_OUT;
      const a = o[j + 5];
      sp.visible = a > 0.003;
      if (!sp.visible) continue;
      sp.position.set(o[j], o[j + 1]);
      sp.rotation = o[j + 2];
      sp.scale.set(o[j + 3], o[j + 4]);
      sp.alpha = a;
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
    this.retextureFlow();
    this.organKey = '';
    this.bodies.setDensity(K);
    this.ghostKey = '';
    // Тела прорыва ставят текстуру один раз: без замены вытесненный кэш уничтожил бы то, что ещё на
    // экране. Спрайты перехода гибели заводятся заново из кэша новой плотности.
    for (const g of this.dead) if (g.sp !== null) g.sp.texture = this.bodyTex(g.spec, g.key);
    this.combat.setDensity(K);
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
    const { biome, content } = this.d;
    const lumen = (x: number, y: number): boolean => {
      if (x < 0 || y < 0 || x >= biome.width || y >= biome.height) return false;
      const c = biome.cells[y * biome.width + x];
      return c === CellType.tissue || c === CellType.spawn_vessel;
    };
    const places: (TowerPlace | null)[] = [];
    const combat: CombatTower[] = [];
    this.towers = this.layoutRef.towers.map((t, slot) => {
      const kind = towerKindOf(t.type);
      const x = (t.x + 0.5) * CELL;
      const y = (t.y + 0.5) * CELL;
      places.push(
        kind === null
          ? null
          : { key: `${t.type}@${t.x},${t.y}`, kind, cx: t.x, cy: t.y, x, y, face: towerFace(lumen, t.x, t.y, kind) },
      );
      const data = content.towers[t.type];
      const splash = data?.effects.find((e) => e.kind === 'aoe_radius')?.value ?? 0;
      const dmg: string = data?.damageType ?? '';
      combat.push({
        slot,
        x,
        y,
        dmg: (dmg === '' ? 'kinetic' : dmg.slice('damage:'.length)) as Dmg,
        splash,
        burnTicks: data?.effects.find((e) => e.kind === 'burn')?.ticks ?? 0,
      });
      return { x, y, type: t.type, kind, slot, radius: data?.radius ?? 0, splash, dmg };
    });
    this.bodies.set(places);
    const { ff, slow } = this.flow(this.layoutRef);
    this.flowDir = ff.dir;
    this.corridor = this.mainCorridor(ff);
    // поле тучной — клетки, которые печёт ядро: сильнейший источник замедления на клетке больше нуля
    this.log.setTowers(combat, slow, biome.width);
    this.combat.setCover(coverOf((x, y) => slow[y * biome.width + x] > 0, biome.width, biome.height));
    this.preview = null;
    this.overlayKey = '';
  }

  /**
   * Призрак башни под курсором: основание и тело вполсилы, тем же рисунком, что у поставленной башни, —
   * с её поворотом в этой клетке. Канва одна: перерисовывается, когда сменились клетка или тип.
   */
  private drawGhost(ui: WorldUi): void {
    const { biome, content } = this.d;
    const data = ui.placing === null ? undefined : content.towers[ui.placing];
    const kind = ui.placing === null ? null : towerKindOf(ui.placing);
    if (data === undefined || kind === null || ui.hoverCell < 0) {
      this.ghostLayer.visible = false;
      return;
    }
    const cx = ui.hoverCell % biome.width;
    const cy = Math.floor(ui.hoverCell / biome.width);
    const key = `${kind}@${cx},${cy}@${this.K}`;
    if (key !== this.ghostKey) {
      this.ghostKey = key;
      const lumen = (x: number, y: number): boolean => {
        if (x < 0 || y < 0 || x >= biome.width || y >= biome.height) return false;
        const c = biome.cells[y * biome.width + x];
        return c === CellType.tissue || c === CellType.spawn_vessel;
      };
      const face = towerFace(lumen, cx, cy, kind);
      const body = paintTowerRest(
        this.d.pal,
        kind,
        this.K,
        face,
        this.ghostTex?.source.resource as HTMLCanvasElement | undefined,
      );
      if (
        this.ghostTex !== null &&
        this.ghostTex.source.resource === body.canvas &&
        this.ghostTex.source.pixelWidth === body.canvas.width
      ) {
        this.ghostTex.source.update();
      } else {
        this.ghostTex?.destroy(true);
        this.ghostTex = new Texture({ source: new CanvasSource({ resource: body.canvas, resolution: body.res }) });
      }
      const pl = paintPlinth(this.d.pal, kind, this.K, face);
      this.ghostPlinthTex?.destroy(true);
      this.ghostPlinthTex = new Texture({ source: new CanvasSource({ resource: pl.canvas, resolution: pl.res }) });
      this.ghostBody.texture = this.ghostTex;
      this.ghostPlinth.texture = this.ghostPlinthTex;
    }
    const x = (cx + 0.5) * CELL;
    const y = (cy + 0.5) * CELL;
    this.ghostBody.position.set(x, y);
    this.ghostPlinth.position.set(x, y);
    this.ghostLayer.visible = true;
  }

  /**
   * Покрытие поля тучной, которое испечёт ядро для башни в клетке: центр клетки в радиусе от центра
   * клетки башни (`bakeTowerField`) — то же правило, что у ядра, а не евклидов круг рисунка.
   *
   * @param type тип башни
   * @param cell клетка карты
   */
  private coverAt(type: string, cell: number): FieldCover | null {
    const { biome, content } = this.d;
    const data = content.towers[type];
    if (data === undefined || !data.effects.some((e) => e.kind === 'slow_field_permille')) return null;
    if (this.preview !== null && this.preview.cell === cell) return this.preview.cover;
    const r = towerRadiusUnits(data);
    const tx = cell % biome.width;
    const ty = Math.floor(cell / biome.width);
    const cover = coverOf(
      (x, y) => {
        const dx = (x - tx) * 1024;
        const dy = (y - ty) * 1024;
        return dx * dx + dy * dy <= r * r;
      },
      biome.width,
      biome.height,
    );
    this.preview = { cell, cover };
    return cover;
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

  /**
   * Где игрок видит тело в миг события: нарисованное место, курс и вид. Тело, которое ещё ни разу не
   * рисовалось (событие пришло в тик его появления), стоит в месте ядра после шага появления (запись
   * `MOVE` этого тика у реестра) — не в углу карты (0, 0), где у вида ещё нет места.
   *
   * @param id id существа
   * @param c существо реестра (у снятого в этом тике его уже нет в `byId`)
   */
  private poseOf(id: number, c: CreatureInfo | undefined = this.d.registry.byId.get(id)): Pose | null {
    const v = this.views.get(id);
    if (v !== undefined && v.placed)
      return { x: v.px, y: v.py, h: v.h, r: halfWidth(v.spec), spec: v.spec, key: v.key, born: false };
    if (c === undefined || !c.placed) return null;
    const spec = v?.spec ?? bodySpec(c.genome, quantizeForVisual(c.genome));
    const key = v?.key ?? visualKey(c.genome);
    // курс тела тика появления — от центра клетки входа к месту ядра
    const sp = this.d.biome.spawns[c.entrance];
    const h = sp === undefined ? 0 : Math.atan2(c.y - (sp.y + 0.5) * CELL, c.x - (sp.x + 0.5) * CELL);
    return { x: c.x, y: c.y, h, r: halfWidth(spec), spec, key, born: true };
  }

  /** Живое тело на поле — для рисунка действий и статусов. */
  private liveBody(id: number): LiveBody | null {
    const v = this.views.get(id);
    if (v === undefined || !v.placed || v.ct.parent === null) return null;
    return { x: v.px, y: v.py, r: halfWidth(v.spec), h: v.h, spec: v.spec, key: v.key };
  }

  /**
   * `TOWER_SHOT`: одно действие источника. Ограничитель вспышек (D290) решает про яркий акцент один
   * раз на выстрел; действие записывается всегда — подавленная вспышка рисуется спокойной ступенью.
   */
  private onShot(slot: number, targetId: number, typeCode: number): void {
    if (this.towerAt(slot) === undefined) return;
    const shown = this.gate(`tower:${slot}`, this.tr);
    if (shown) this.note(this.stats.flashes, [`tower:${slot}`, this.tr]);
    this.log.onShot(this.d.registry.ticks, slot, targetId, typeCode, this.tr, shown, this.poseOf(targetId));
  }

  /** `HIT`: попадание по существу — итог (снял ли HP) разрешается в конце среза. */
  private onHit(id: number, slot: number, damage: number): void {
    this.log.onHit(this.d.registry.ticks, id, slot, damage, this.poseOf(id));
  }

  /** `DEATH`: единственный переход в гибель; семейство — по записи (убийца или горение). */
  private onDeath(c: CreatureInfo): void {
    const pose = this.poseOf(c.id, c);
    const v = this.views.get(c.id);
    this.views.delete(c.id);
    if (v !== undefined) releaseDyn(v);
    this.log.onDeath(this.d.registry.ticks, c.id, c.death?.tower ?? -1, c.death?.cause ?? 1, this.tr, pose);
    // выбранный погиб: плашка снимается, последнее число доигрывает в месте гибели
    this.selected.onEnd(c.id, pose, this.tr);
    this.health.forget(c.id);
  }

  private onLeak(c: CreatureInfo, damage: number): void {
    const v = this.views.get(c.id);
    this.selected.onEnd(c.id, this.poseOf(c.id, c), this.tr);
    this.health.forget(c.id);
    this.views.delete(c.id);
    this.log.onLeak(this.d.registry.ticks, c.id);
    if (v !== undefined) {
      releaseDyn(v);
      const at = v.placed ? { x: v.px, y: v.py } : { x: c.x, y: c.y };
      this.addGhost({ spec: v.spec, key: v.key, x: at.x, y: at.y, h: v.h, t0: this.tr, sp: null });
    }
    // Орган F: сторона — по месту ЯДРА тела тиком раньше прорыва (без блуждания рисунка): тела входят
    // в ядро двумя полосами, по рядам. Урон долей копится всегда, яркий серп — не чаще 2 Гц на сторону
    const dx = c.prevX - this.organAt.x;
    const dy = c.prevY - this.organAt.y;
    const side = breachSide(dx, dy);
    const bright = this.gate(`breach:${side}`, this.tr);
    if (bright) this.note(this.stats.flashes, [`breach:${side}`, this.tr]);
    this.organ.onLeak(dx, dy, damage, this.tr, bright);
  }

  /**
   * Срез журнала разобран: итоги попаданий и статусы. Вмятина на круглом теле — в миг попадания
   * показанного удара макрофага, снявшего HP (вид E), а не в фазе касания отростка.
   */
  private onSliceEnd(): void {
    const done = this.log.endSlice(this.d.registry.live(), this.d.registry.ticks);
    // место ядра выбранного по тикам — ось хода для подписей (без блуждания рисунка)
    const sid = this.selected.id;
    const sc = sid === null ? undefined : this.d.registry.byId.get(sid);
    if (sid !== null && sc !== undefined && sc.placed) this.selected.track(sid, this.d.registry.ticks, sc.x, sc.y);
    for (const s of done) {
      if (s.dmg !== 'kinetic' || !s.shown) continue;
      let shown = false;
      for (const h of s.hits) {
        if (!h.landed || h.killed) continue;
        const v = this.views.get(h.id);
        if (v === undefined || !v.placed) continue;
        v.hit = { t: this.tr, th: Math.atan2(s.tower.y - v.py, s.tower.x - v.px) };
        shown = true;
      }
      if (shown) this.note(this.stats.flashes, [`hit:${s.slot}`, this.tr]);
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
    // id существ начинаются заново: записи прошлой волны не переходят на новых владельцев id
    this.log.waveStart();
    this.combat.waveStart();
    this.health.waveStart();
    this.selected.waveStart();
    this.pruneBodies();
  }

  /**
   * Новая волна: текстуры тел видов, не понадобившихся ни в этой, ни в прошлой волне, освобождаются во
   * всех кэшах плотности. Живых пользователей у них нет: тела берут текстуру каждый кадр, а призраки
   * прорыва и спрайты гибели живут секунды и отмечают её в волне, где появились.
   */
  private pruneBodies(): void {
    this.waveNo++;
    for (const [k, w] of this.bodyUse) {
      if (w >= this.waveNo - 1) continue;
      this.bodyUse.delete(k);
      for (const cache of this.caches.values()) {
        const t = cache.get(k);
        if (t === undefined) continue;
        t.destroy(true);
        cache.delete(k);
      }
    }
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
    const k = `body:${key}:${layers ? 1 : 0}:${halo}`;
    this.bodyUse.set(k, this.waveNo);
    return this.tex(k, () => microbeTexture(this.tones, spec, this.K, { layers, halo }));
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
    if (!ui.paused) this.tr += dt;
    const reduced = this.d.flags.reduced;
    const t = reduced ? 0 : this.tr;
    const tr = this.tr;
    const { pal } = this.d;
    const living = pal.living;
    const iface = pal.iface;
    if (living === undefined || iface === undefined) return;
    const U = this.under;
    const FL = this.flag;
    const TOP = this.top;
    U.clear();
    FL.clear();
    TOP.clear();
    this.organTop.clear();

    this.drift.x = this.driftAt.x - 80 + 40 * Math.sin((TAU * t) / 23);
    this.drift.y = this.driftAt.y - 80 + 30 * Math.sin((TAU * t) / 31 + 1);
    this.drawOverlay(ui, iface, living);
    this.drawGhost(ui);

    // кровь — вариант Б: функция часов потока
    this.drawFlow(dt, ui, reduced);

    // Показанная башня («Показать», клик по башне): дальность пунктиром и кольцо выбора. Постоянного
    // кольца дальности у нейтрофила нет, у тучной вместо круга — точное покрытие клетками (`CombatFx`).
    for (const tw of this.towers) {
      if (ui.show === tw.type) {
        if (tw.dmg !== 'damage:signal') dashedRing(U, tw.x, tw.y, tw.radius * CELL, pal.ally, 2, 0.95);
        TOP.circle(tw.x, tw.y, 23).stroke({ width: 5, color: iface.ink, alpha: 0.75 });
        TOP.circle(tw.x, tw.y, 23).stroke({ width: 2.6, color: pal.ally, alpha: 1 });
      }
      if (ui.vs === tw.type) dashedRing(TOP, tw.x, tw.y, 24, iface.ink, 1.8, 0.85);
    }

    // тела башен: дыхание и действия — узлами сеток, по записям боя
    this.bodies.frame(
      tr,
      ui.paused ? 0 : dt,
      reduced,
      (slot) => this.combat.actsOf(slot, tr),
      (slot) => this.combat.phagoOf(slot, tr),
    );

    // тела врагов
    const carriers = this.carrierSet(ui);
    let npin = 0;
    let nret = 0;
    // флажок «Найти» над выбранным: числа табло встают над ним
    let selPin = false;
    for (const v of this.views.values()) {
      if (!v.placed || v.ct.parent === null) continue;
      this.poseBody(v, t, dt, reduced, ui);
      const c = this.d.registry.byId.get(v.id);
      if (c !== undefined) {
        c.px = v.px;
        c.py = v.py;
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
        if (ui.creature === v.id) selPin = true;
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

    // бой вида E: поле тучной, действия и контакты, гибель, статусы — после поз тел этого кадра
    const show = ui.show === null ? undefined : this.d.content.towers[ui.show];
    const exact = show?.effects.some((e) => e.kind === 'slow_field_permille') === true;
    const preview = ui.placing !== null && ui.hoverCell >= 0 ? this.coverAt(ui.placing, ui.hoverCell) : null;
    this.combat.draw(tr, reduced, exact, preview);
    this.log.prune(tr);
    // выбранный враг: плашка HP и табло чисел (D325) — после поз тел этого кадра
    this.selected.update(ui.creature, tr);
    const sid = this.selected.id;
    const sc = sid === null ? undefined : this.d.registry.byId.get(sid);
    this.selected.draw(
      tr,
      reduced,
      sid === null ? null : this.liveBody(sid),
      sc !== undefined && sc.placed ? { x: sc.x, y: sc.y } : null,
      selPin ? PIN.h + 5 : 0,
    );
    this.health.prune(tr);
    this.drawLeaks(tr);
    this.drawOrgan(ui, tr, reduced);
  }

  /**
   * Плашка HP и числа выбранного врага (D325) в px окна `[x, y, w, h]` — их не закрывает карточка врага.
   */
  selectedLabels(): readonly (readonly [number, number, number, number])[] {
    const l = this.selected.last;
    if (l === null) return [];
    return l.plate === null ? l.boxes : [l.plate, ...l.boxes];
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

  /** Прорыв к ядру: тело гаснет у ворот (гибель и её остатки рисует `CombatFx`). */
  private drawLeaks(tr: number): void {
    for (let i = this.dead.length - 1; i >= 0; i--) {
      const g = this.dead[i];
      const sp = g.sp;
      if (sp === null) continue;
      const k = (tr - g.t0) / LEAKING;
      if (k > 1) {
        sp.destroy();
        this.dead.splice(i, 1);
        continue;
      }
      sp.alpha = 1 - k;
      sp.scale.set(1 - 0.5 * k);
    }
  }

  /**
   * Орган F (D325) по настоящему HP ядра: уровень — порогами игры (`organState`, D286), уничтоженный — при
   * HP ровно 0. Урон долей — от прорывов с последнего полного HP по стороне входа; реакция — вдавливание
   * капсулы у участка контакта и тёмный серп (яркий — не чаще 2 Гц на сторону, D290). Канвы
   * перерисовываются только при смене уровня, урона долей, оседания и плотности; жизнь и вдавливание —
   * поза сетки, в «меньше движения» и у уничтоженного жизни нет.
   */
  private drawOrgan(ui: WorldUi, tr: number, reduced: boolean): void {
    const { pal, thresholds } = this.d;
    const living = pal.living;
    if (living === undefined) return;
    const f = this.organ.frame(ui.coreHp, this.coreHpStart, thresholds, tr, reduced, this.K);
    const { st } = f;
    for (const s of f.sickles) drawSickle(this.organTop, this.organAt, s.a, s.k, st.level, st.lobes, living, st.fall);
    if (f.key !== this.organKey) {
      this.organKey = f.key;
      paintOrganF(this.organCv, pal, this.K, f.paint);
      paintVestibuleF(this.vestCv, pal, this.K, f.paint);
      this.organTex = uploadCanvas(this.organTex, this.organCv, this.K);
      this.vestTex = uploadCanvas(this.vestTex, this.vestCv, this.K);
      this.organMesh.texture = this.organTex;
      this.vestMesh.texture = this.vestTex;
      // обе канвы одного размера и с центром органа в середине: сетка общая
      this.organRig.setRest(f.paint, this.organCv.width / (2 * this.K));
      this.organGeom.getBuffer('aUV').update();
      this.organGeom.getBuffer('aPosition').update();
      this.organPaints++;
    }
    if (this.organRig.pose(st)) this.organGeom.getBuffer('aPosition').update();
    this.organLog = {
      level: st.level,
      hp: Math.max(0, ui.coreHp),
      lobes: st.lobes,
      hits: st.hits.length,
      bright: f.sickles.length,
      fall: st.fall,
    };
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
        // дальность размещаемой башни пунктиром; у поля тучной вместо круга — клетки, которые испечёт
        // ядро (`CombatFx`): круг обещал бы клетки, на которых замедления не будет
        const field = data?.effects.some((e) => e.kind === 'slow_field_permille') === true;
        if (data !== undefined && !field && grid.cells[ui.hoverCell] === CellType.buildable) {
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

/**
 * Текстура канвы, которую рисуют заново: источник один на размер канвы, перерисовка — `update()`.
 * Сравнивается ширина в ПИКСЕЛЯХ: `source.width` Pixi 8 — логическая (пиксели ÷ разрешение), и
 * сравнение с ней пересоздавало бы текстуру на каждой перерисовке.
 *
 * @param tex прежняя текстура или `null`
 * @param cv канва
 * @param res разрешение канвы
 */
function uploadCanvas(tex: Texture | null, cv: HTMLCanvasElement, res: number): Texture {
  if (tex !== null && tex.source.pixelWidth === cv.width && tex.source.pixelHeight === cv.height) {
    tex.source.update();
    return tex;
  }
  tex?.destroy(true);
  return new Texture({ source: new CanvasSource({ resource: cv, resolution: res }) });
}
