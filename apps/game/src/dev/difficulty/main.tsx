/**
 * «Лаборатория сложности» — dev-страница профилей сложности и мониторинга автономных забегов
 * (`docs/research/difficulty-review.md`, 7.3; ответы владельца от 2026-10-03).
 *
 * Что здесь есть:
 *
 * - **профили** — накладки на `tuning.json` поверх трёх сложностей, только рычаги реестра и только в
 *   пределах канона (`levers.ts`, `profiles.ts`);
 * - **прогоны** — пачка «профили × сиды × волны» в пуле Worker'ов на раннере `sim-cli` (тот же код,
 *   что у `pnpm sim-cli bots`), или отчёт команды, загруженный файлом;
 * - **мониторинг** — кривая утечки по волнам с разбросом и целью, доли гибели, АТФ, время до
 *   убийства, энтропия; тепловая карта «выборка × волна»; проверки целей канона C14; разбор волны
 *   «при каких условиях» и сравнение двух выборок на общих сидах;
 * - **экспорт** — профиль, его `tuning.json`, отчёт выборки и черновик текста решения D.
 *
 * Страница данных игры не пишет: правка сложности идёт решением D и PR (ответ (в)). Просадки и
 * скачки сложности — отклонения медианы утечки от коридора D331 (ответ (а), `corridor.ts`).
 *
 * Страница существует только на сервере разработки: её нет в `build.rollupOptions.input`, поэтому в
 * `dist` и в сборку плейтеста она не попадает.
 */

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeJson, ContentIndex, DifficultyId, GeneJson, TowerJson, TuningJson } from '@antigen/core';
import { LOG2_PERMILLE, loadContent, roundHalfUp } from '@antigen/core';
import type { ChangeEvent, ReactElement } from 'react';
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import type { Root } from 'react-dom/client';
import { createRoot } from 'react-dom/client';

import { BarsChart, CurveChart, Heatmap } from './charts';
import type { CorridorVerdict } from './corridor';
import { CORRIDOR_HALF_WIDTH, TARGET_WAVE, WAVE12_ANCHOR, corridor, detect } from './corridor';
import type { Series } from './charts';
import { LEVERS, LOCKED_KEYS, readPath } from './levers';
import type { Profile } from './profiles';
import {
  DIFFICULTIES,
  DIFFICULTY_LABEL,
  builtinProfiles,
  isProfile,
  leversOf,
  loadStoredProfiles,
  newProfileId,
  profileDiff,
  profileTuning,
  storeProfiles,
  validateProfile,
} from './profiles';
import { LabPool } from './pool';
import type { RunRecord, RunsReport } from './runner';
import { RUNS_SCHEMA, RUNS_SCHEMA_VERSION, median, runRecord, runSeeds, seedHex, summarize } from './runner';
import { waveConditions, waveStats } from './stats';
import type { WaveStats } from './stats';
import './difficulty.css';

const BASE_TUNING = tuningJson as unknown as TuningJson;
const BIOME = Object.keys(biomesJson)[0];

/** Контент с ручками профиля — для `contentHash` и проверки загрузчиком до прогона. */
function contentWith(tuning: TuningJson): ContentIndex {
  return loadContent({
    biomes: biomesJson as unknown as Record<string, BiomeJson>,
    towers: towersJson as unknown as Record<string, TowerJson>,
    genes: genesJson as unknown as Record<string, GeneJson>,
    tuning,
  });
}

const BASE_CONTENT = contentWith(BASE_TUNING);

/** Цели C14: fallback < 2 % волн, H ≥ порога в ≥ 90 % забегов на всех волнах. */
const FALLBACK_MAX = 20;
const ENTROPY_SHARE_MIN = 0.9;

const COLORS = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#14b8a6', '#64748b'];

/** Выборка: забеги одного профиля на одном наборе сидов. */
interface Dataset {
  id: string;
  label: string;
  source: 'page' | 'file';
  difficulty: DifficultyId;
  profileName: string;
  profileValues: Record<string, number | boolean>;
  leakTargetPermille: number;
  niches: number;
  entropyThresholdRel: number;
  contentHash: string;
  masterSeed: string;
  waves: number;
  plannedRuns: number;
  runs: RunRecord[];
  visible: boolean;
  color: string;
  msTotal: number;
}

/** Состояние пачки. */
interface BatchState {
  total: number;
  done: number;
  failed: string[];
  startedAt: number;
  running: boolean;
}

function fmt(value: number, digits = 0): string {
  return Number.isNaN(value) ? '—' : value.toFixed(digits);
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Порог кластерной энтропии C6: `round(600 · log2 k)` ‰ при `entropyThresholdRel = 600`. */
function entropyThreshold(rel: number, niches: number): number {
  return roundHalfUp(rel * LOG2_PERMILLE[niches - 1]);
}

/** Отчёт выборки в схеме `antigen.runs` v1 — та же форма, что пишет `sim-cli bots`. */
function datasetReport(ds: Dataset): RunsReport {
  return {
    schema: RUNS_SCHEMA,
    version: RUNS_SCHEMA_VERSION,
    source: 'bots',
    at: new Date().toISOString(),
    git: null,
    contentHash: ds.contentHash,
    conditions: {
      bot: 'dense',
      difficulty: ds.difficulty,
      biome: BIOME,
      waves: ds.waves,
      runs: ds.runs.length,
      masterSeed: ds.masterSeed,
      leakTargetPermille: ds.leakTargetPermille,
      profile: Object.keys(ds.profileValues).length === 0 ? null : { name: ds.profileName, values: ds.profileValues },
    },
    summary: summarize(ds.runs, ds.leakTargetPermille),
    timing: { msTotal: Math.round(ds.msTotal), msPerRun: Math.round(ds.msTotal / Math.max(1, ds.runs.length)) },
    runs: ds.runs,
  };
}

function App(): ReactElement {
  const [profiles, setProfiles] = useState<Profile[]>(() => [...builtinProfiles(), ...loadStoredProfiles()]);
  const [selectedId, setSelectedId] = useState<string>('base:outbreak');
  const [checked, setChecked] = useState<Set<string>>(() => new Set(['base:outbreak']));
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [batch, setBatch] = useState<BatchState | null>(null);
  const [runs, setRuns] = useState(20);
  const [waves, setWaves] = useState(BASE_TUNING.run.waves);
  const [seedText, setSeedText] = useState('3a7f19c2');
  const [workers, setWorkers] = useState(() => Math.max(1, (navigator.hardwareConcurrency || 4) - 1));
  const [inspect, setInspect] = useState<{ dataset: string; wave: number } | null>(null);
  const [compare, setCompare] = useState<[string, string]>(['', '']);
  const pool = useRef<LabPool | null>(null);
  const nextJob = useRef(1);
  const stopped = useRef(false);

  useEffect(() => storeProfiles(profiles), [profiles]);
  // Выборки — наружу для сверки и отладки, как `window.__bench` у стенда замера кадра.
  useEffect(() => {
    (window as unknown as { __lab?: unknown }).__lab = { datasets, addReport };
  });
  useEffect(() => () => pool.current?.dispose(), []);

  const selected = profiles.find((p) => p.id === selectedId) ?? profiles[0];
  const visible = datasets.filter((d) => d.visible && d.runs.length > 0);

  function updateProfile(next: Profile): void {
    setProfiles((list) => list.map((p) => (p.id === next.id ? next : p)));
  }

  function cloneProfile(source: Profile): void {
    const copy: Profile = {
      id: newProfileId(),
      name: `${source.name} — копия`,
      base: source.base,
      values: { ...source.values },
      note: source.note,
      builtin: false,
    };
    setProfiles((list) => [...list, copy]);
    setSelectedId(copy.id);
  }

  function removeProfile(id: string): void {
    setProfiles((list) => list.filter((p) => p.id !== id || p.builtin));
    setSelectedId('base:outbreak');
    setChecked((set) => {
      const next = new Set(set);
      next.delete(id);
      return next;
    });
  }

  function importProfile(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    if (file === undefined) return;
    void file.text().then((text) => {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (!isProfile(parsed)) throw new Error('файл не похож на профиль');
        const profile: Profile = { ...parsed, id: newProfileId(), builtin: false };
        const errors = validateProfile(profile, BASE_TUNING).filter((i) => i.level === 'error');
        if (errors.length > 0) throw new Error(errors.map((e) => `${e.key}: ${e.message}`).join('; '));
        setProfiles((list) => [...list, profile]);
        setSelectedId(profile.id);
      } catch (failure) {
        alert(`Профиль не принят: ${failure instanceof Error ? failure.message : String(failure)}`);
      }
    });
    event.target.value = '';
  }

  function loadReport(event: ChangeEvent<HTMLInputElement>): void {
    const files = Array.from(event.target.files ?? []);
    for (const file of files) {
      void file.text().then((text) => {
        try {
          addReport(JSON.parse(text) as RunsReport, file.name);
        } catch (failure) {
          alert(`Отчёт не принят: ${failure instanceof Error ? failure.message : String(failure)}`);
        }
      });
    }
    event.target.value = '';
  }

  /** Отчёт `sim-cli bots` (или выгрузка страницы) — новой выборкой. */
  function addReport(report: RunsReport, name: string): void {
    if (report.schema !== RUNS_SCHEMA || report.version !== RUNS_SCHEMA_VERSION) {
      throw new Error(`ждётся схема ${RUNS_SCHEMA} v${RUNS_SCHEMA_VERSION}`);
    }
    const c = report.conditions;
    const tuning = BASE_TUNING.difficulty[c.difficulty];
    setDatasets((list) => [
      ...list,
      {
        id: `file:${name}:${list.length}`,
        // Подпись — из условий отчёта, как у выборки страницы; имя файла длинное и в подпись не идёт.
        label: `${DIFFICULTY_LABEL[c.difficulty]} · ${c.profile?.name ?? 'база'} · ${c.runs}×${c.waves} · ${c.masterSeed} · файл`,
        source: 'file',
        difficulty: c.difficulty,
        profileName: c.profile?.name ?? DIFFICULTY_LABEL[c.difficulty],
        profileValues: c.profile?.values ?? {},
        leakTargetPermille: c.leakTargetPermille,
        niches: Number(c.profile?.values[`difficulty.${c.difficulty}.niches`] ?? tuning.niches),
        entropyThresholdRel: BASE_TUNING.evolution.entropyThresholdRel,
        contentHash: report.contentHash,
        masterSeed: c.masterSeed,
        waves: c.waves,
        plannedRuns: report.runs.length,
        runs: report.runs,
        visible: true,
        color: COLORS[list.length % COLORS.length],
        msTotal: report.timing.msTotal,
      },
    ]);
  }

  /** Профили пачки, у которых есть ошибка проверки: такие не гоняются вовсе. */
  const blocked = profiles.filter(
    (p) => checked.has(p.id) && validateProfile(p, BASE_TUNING).some((issue) => issue.level === 'error'),
  );

  function startBatch(): void {
    const chosen = profiles.filter((p) => checked.has(p.id));
    // Профиль с ошибкой — вне пределов канона или с чужим ключом — в пачку не идёт (ответ (б)).
    if (chosen.length === 0 || blocked.length > 0) return;
    const master = parseInt(seedText, 16) | 0;
    const seeds = runSeeds(master, runs);
    pool.current?.dispose();
    pool.current = new LabPool(workers);
    const startedAt = performance.now();
    const created: Dataset[] = [];
    for (const profile of chosen) {
      const tuning = profileTuning(profile, BASE_TUNING);
      let content: ContentIndex;
      try {
        content = contentWith(tuning);
      } catch (failure) {
        alert(
          `${profile.name}: ручки не загружаются — ${failure instanceof Error ? failure.message : String(failure)}`,
        );
        continue;
      }
      created.push({
        id: `page:${profile.id}:${nextJob.current}`,
        label: `${DIFFICULTY_LABEL[profile.base]} · ${profile.name} · ${runs}×${waves} · ${seedHex(master)}`,
        source: 'page',
        difficulty: profile.base,
        profileName: profile.name,
        profileValues: { ...profile.values },
        leakTargetPermille: tuning.difficulty[profile.base].leakTargetPermille,
        niches: tuning.difficulty[profile.base].niches,
        entropyThresholdRel: tuning.evolution.entropyThresholdRel,
        contentHash: content.contentHash,
        masterSeed: seedHex(master),
        waves,
        plannedRuns: runs,
        runs: [],
        visible: true,
        color: COLORS[(datasets.length + created.length) % COLORS.length],
        msTotal: 0,
      });
    }
    setDatasets((list) => [...list, ...created]);
    setBatch({ total: created.length * seeds.length, done: 0, failed: [], startedAt, running: true });
    stopped.current = false;

    // Порядок записей — порядок сидов: так выборка страницы совпадает с выборкой CLI запись в запись.
    const order = new Map(seeds.map((seed, i) => [seedHex(seed), i]));
    const jobs: Promise<void>[] = [];
    for (const ds of created) {
      const profile = chosen.find((p) => ds.id.startsWith(`page:${p.id}:`)) as Profile;
      const tuning = profileTuning(profile, BASE_TUNING);
      const tuningKey = JSON.stringify(tuning);
      for (const seed of seeds) {
        const id = nextJob.current++;
        const job = (pool.current as LabPool)
          .run({ tuningKey, tuning, difficulty: profile.base, biome: BIOME, seed, waves }, id)
          .then(({ result, ms }) => {
            const record = runRecord(result);
            setDatasets((list) =>
              list.map((d) => {
                if (d.id !== ds.id) return d;
                const runsSoFar = [...d.runs, record];
                runsSoFar.sort((a, b) => (order.get(a.seed) ?? 0) - (order.get(b.seed) ?? 0));
                return { ...d, runs: runsSoFar, msTotal: d.msTotal + ms };
              }),
            );
            setBatch((b) => (b === null ? b : { ...b, done: b.done + 1 }));
          })
          .catch((failure: unknown) => {
            // Остановка — не отказ забега: снятые с очереди забеги в отказы не пишутся.
            if (stopped.current) return;
            const message = failure instanceof Error ? failure.message : String(failure);
            setBatch((b) =>
              b === null ? b : { ...b, done: b.done + 1, failed: [...b.failed, `${seedHex(seed)}: ${message}`] },
            );
          });
        jobs.push(job);
      }
    }
    void Promise.all(jobs).then(() => setBatch((b) => (b === null ? b : { ...b, running: false })));
  }

  function stopBatch(): void {
    stopped.current = true;
    pool.current?.cancel();
    setBatch((b) => (b === null ? b : { ...b, running: false }));
  }

  const statsById = useMemo(() => new Map(visible.map((d) => [d.id, waveStats(d.runs)])), [visible]);
  const maxWaves = Math.max(1, ...visible.map((d) => statsById.get(d.id)?.length ?? 0));

  return (
    <div className="lab">
      <header>
        <h1>Лаборатория сложности</h1>
        <p className="muted">
          Профили — накладки на tuning.json в пределах канона; прогоны — бот dense на раннере sim-cli. Страница данных
          игры не пишет: правка сложности идёт решением D и PR.
        </p>
        <p className="muted">{`Контент базы ${BASE_CONTENT.contentHash} · биом ${BIOME}`}</p>
      </header>

      <div className="columns">
        <section className="panel">
          <h2>Профили</h2>
          <ul className="profiles">
            {profiles.map((p) => (
              <li key={p.id} className={p.id === selected.id ? 'active' : ''}>
                <input
                  type="checkbox"
                  checked={checked.has(p.id)}
                  onChange={(e) =>
                    setChecked((set) => {
                      const next = new Set(set);
                      if (e.target.checked) next.add(p.id);
                      else next.delete(p.id);
                      return next;
                    })
                  }
                  title="включить в пачку"
                />
                <button type="button" className="link" onClick={() => setSelectedId(p.id)}>
                  {p.builtin ? `${p.name} (база)` : `${p.name} · ${DIFFICULTY_LABEL[p.base]}`}
                </button>
              </li>
            ))}
          </ul>
          <div className="row">
            <button type="button" onClick={() => cloneProfile(selected)}>
              Клонировать
            </button>
            {!selected.builtin && (
              <button type="button" onClick={() => removeProfile(selected.id)}>
                Удалить
              </button>
            )}
            <button
              type="button"
              onClick={() => download(`profile-${selected.name}.json`, JSON.stringify(selected, null, 2))}
            >
              Экспорт профиля
            </button>
            <label className="file">
              Импорт профиля
              <input type="file" accept="application/json" onChange={importProfile} />
            </label>
          </div>
          <ProfileEditor profile={selected} onChange={updateProfile} />
        </section>

        <section className="panel">
          <h2>Прогоны</h2>
          <div className="form">
            <label>
              Забегов на профиль
              <input type="number" min={1} max={500} value={runs} onChange={(e) => setRuns(Number(e.target.value))} />
            </label>
            <label>
              Волн
              <input
                type="number"
                min={1}
                max={BASE_TUNING.run.waves}
                value={waves}
                onChange={(e) => setWaves(Number(e.target.value))}
              />
            </label>
            <label>
              Мастер-сид, hex
              <input
                value={seedText}
                onChange={(e) => setSeedText(e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 8))}
              />
            </label>
            <label>
              Worker’ов
              <input
                type="number"
                min={1}
                max={32}
                value={workers}
                onChange={(e) => setWorkers(Number(e.target.value))}
              />
            </label>
            <label>
              Бот
              <select value="dense" disabled>
                <option value="dense">dense (D120, D329, D333)</option>
              </select>
            </label>
          </div>
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={batch?.running === true || checked.size === 0 || blocked.length > 0}
              onClick={startBatch}
            >
              {`Запустить: профилей ${checked.size} × забегов ${runs}`}
            </button>
            <button type="button" disabled={batch?.running !== true} onClick={stopBatch}>
              Остановить
            </button>
            <label className="file">
              Загрузить отчёт sim-cli
              <input type="file" accept="application/json" multiple onChange={loadReport} />
            </label>
          </div>
          {blocked.length > 0 && (
            <p className="bad">{`Не запускаются, пока есть ошибки проверки: ${blocked.map((p) => p.name).join(', ')}`}</p>
          )}
          {batch !== null && <BatchProgress batch={batch} />}
          <DatasetList datasets={datasets} onChange={setDatasets} />
        </section>
      </div>

      {visible.length > 0 && (
        <>
          <section className="panel">
            <h2>Утечка по волнам</h2>
            <p className="muted">
              Линия — медиана leak_permille по выборке (D133), полоса — межквартильный размах, бледная — 10–90 %.
              Пунктир — коридор D331: от 0 ‰ на первой волне до цели 15-й, ±50 ‰. Кружок с усами — цель 15-й волны и
              допуск ±5 п. п. (C9, D133). Клик по волне открывает её разбор.
            </p>
            <CurveChart
              waves={maxWaves}
              max={1000}
              ticks={[0, 250, 500, 750, 1000]}
              unit="‰ утечки"
              series={visible.map((d): Series => {
                const s = statsById.get(d.id) as WaveStats[];
                return {
                  label: d.label,
                  color: d.color,
                  mid: s.map((w) => w.leak.p50),
                  band: { lo: s.map((w) => w.leak.p25), hi: s.map((w) => w.leak.p75) },
                  outer: { lo: s.map((w) => w.leak.p10), hi: s.map((w) => w.leak.p90) },
                };
              })}
              targets={visible
                .filter((d) => d.waves >= TARGET_WAVE)
                .map((d) => ({
                  wave: TARGET_WAVE,
                  value: d.leakTargetPermille,
                  tolerance: CORRIDOR_HALF_WIDTH,
                  color: d.color,
                  label: d.label,
                }))}
              corridors={visible.map((d) => ({
                ...corridor(d.leakTargetPermille, maxWaves),
                color: d.color,
                label: d.label,
              }))}
              selectedWave={inspect?.wave}
              onWave={(wave) => setInspect({ dataset: inspect?.dataset ?? visible[0].id, wave })}
            />
            <Legend datasets={visible} />
          </section>

          <div className="columns">
            <section className="panel">
              <h3>Гибель ядра</h3>
              <p className="muted">Доля забегов, где ядро пало именно на этой волне (D196: забег доигрывается).</p>
              <BarsChart
                waves={maxWaves}
                max={1}
                ticks={[0, 0.25, 0.5, 0.75, 1]}
                unit="доля"
                series={visible.map((d) => ({
                  label: d.label,
                  color: d.color,
                  values: (statsById.get(d.id) as WaveStats[]).map((w) => w.lethalShare),
                }))}
              />
            </section>
            <section className="panel">
              <h3>АТФ на начало фазы строительства</h3>
              <p className="muted">Медиана. Бот покупает, пока хватает АТФ (D333), — остаток копится.</p>
              <CurveChart
                waves={maxWaves}
                max={Math.max(
                  100,
                  ...visible.flatMap((d) => (statsById.get(d.id) as WaveStats[]).map((w) => w.atpStart)),
                )}
                ticks={[0, 200, 400, 600, 800]}
                unit="АТФ"
                series={visible.map((d) => ({
                  label: d.label,
                  color: d.color,
                  mid: (statsById.get(d.id) as WaveStats[]).map((w) => w.atpStart),
                }))}
              />
            </section>
          </div>

          <div className="columns">
            <section className="panel">
              <h3>Время до убийства</h3>
              <p className="muted">Медиана ttk_ticks по забегам (§18.2), тиков.</p>
              <CurveChart
                waves={maxWaves}
                max={Math.max(
                  100,
                  ...visible.flatMap((d) =>
                    (statsById.get(d.id) as WaveStats[]).map((w) => w.ttk).filter((v) => !Number.isNaN(v)),
                  ),
                )}
                ticks={[0, 200, 400, 600, 800]}
                unit="тиков"
                series={visible.map((d) => ({
                  label: d.label,
                  color: d.color,
                  mid: (statsById.get(d.id) as WaveStats[]).map((w) => w.ttk),
                }))}
              />
            </section>
            <section className="panel">
              <h3>Энтропия ниш H</h3>
              <p className="muted">Медиана H[w] поколения после волны, ‰ бит; после последней волны поколения нет.</p>
              <CurveChart
                waves={maxWaves}
                max={2400}
                ticks={[0, 600, 1200, 1800, 2400]}
                unit="‰ бит"
                series={visible.map((d) => ({
                  label: d.label,
                  color: d.color,
                  mid: (statsById.get(d.id) as WaveStats[]).map((w) => w.hMedian ?? Number.NaN),
                }))}
              />
            </section>
          </div>

          <section className="panel">
            <h2>Тепловая карта: выборка × волна</h2>
            <p className="muted">
              Медиана утечки, ‰; ▲ — скачок, ▼ — просадка против коридора D331. Клик по ячейке открывает разбор волны.
            </p>
            <Heatmap
              rows={visible.map((d) => {
                const medians = (statsById.get(d.id) as WaveStats[]).map((w) => w.leak.p50);
                return {
                  label: d.label,
                  values: medians,
                  marks: detect(medians, d.leakTargetPermille).map((v) => v.kind),
                };
              })}
              waves={maxWaves}
              max={1000}
              onCell={(row, wave) => setInspect({ dataset: visible[row].id, wave })}
            />
          </section>

          <Detector
            datasets={visible}
            statsById={statsById}
            onWave={(dataset, wave) => setInspect({ dataset, wave })}
          />

          <Checks datasets={visible} statsById={statsById} />

          {inspect !== null && (
            <Inspector
              datasets={visible}
              inspect={inspect}
              onChange={setInspect}
              stats={statsById.get(inspect.dataset) ?? null}
            />
          )}

          <Compare datasets={visible} pair={compare} onPair={setCompare} />

          <DraftD datasets={visible} profiles={profiles} />
        </>
      )}

      <section className="panel">
        <h2>Ключи, которые страница не меняет</h2>
        <table>
          <tbody>
            {LOCKED_KEYS.map((k) => (
              <tr key={k.path}>
                <td>
                  <code>{k.path}</code>
                </td>
                <td>{k.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

/** Редактор профиля: рычаги реестра по группам, предел канона и пометка эксперимента. */
function ProfileEditor(props: { profile: Profile; onChange: (p: Profile) => void }): ReactElement {
  const { profile } = props;
  const issues = validateProfile(profile, BASE_TUNING);
  const tuning = profileTuning(profile, BASE_TUNING);
  let hash = '';
  let loadError = '';
  try {
    hash = contentWith(tuning).contentHash;
  } catch (failure) {
    loadError = failure instanceof Error ? failure.message : String(failure);
  }
  const groups = [...new Set(LEVERS.map((l) => l.group))];
  const diff = profileDiff(profile, BASE_TUNING);

  function setValue(key: string, value: number | boolean | null): void {
    const values = { ...profile.values };
    if (value === null || readPath(BASE_TUNING, key) === value) delete values[key];
    else values[key] = value;
    props.onChange({ ...profile, values });
  }

  return (
    <div className="editor">
      {profile.builtin ? (
        <p className="muted">Базовый профиль — сложность как есть. Чтобы менять рычаги, клонируйте его.</p>
      ) : (
        <div className="form">
          <label>
            Имя
            <input value={profile.name} onChange={(e) => props.onChange({ ...profile, name: e.target.value })} />
          </label>
          <label>
            База
            <select
              value={profile.base}
              onChange={(e) => props.onChange({ ...profile, base: e.target.value as DifficultyId, values: {} })}
            >
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>
                  {DIFFICULTY_LABEL[d]}
                </option>
              ))}
            </select>
          </label>
          <label className="wide">
            Обоснование (уйдёт в черновик решения D)
            <textarea value={profile.note} onChange={(e) => props.onChange({ ...profile, note: e.target.value })} />
          </label>
        </div>
      )}
      <p className="muted">{loadError === '' ? `contentHash профиля ${hash}` : `Ручки не загружаются: ${loadError}`}</p>
      {issues.length > 0 && (
        <ul className="issues">
          {issues.map((i) => (
            <li key={i.key} className={i.level}>
              {`${i.key}: ${i.message}`}
            </li>
          ))}
        </ul>
      )}
      {groups.map((group) => (
        <fieldset key={group} disabled={profile.builtin}>
          <legend>{group}</legend>
          {leversOf(profile)
            .filter(({ lever }) => lever.group === group)
            .map(({ lever, key }) => {
              const base = readPath(BASE_TUNING, key);
              const value = key in profile.values ? profile.values[key] : base;
              const changed = key in profile.values;
              return (
                <div key={key} className={`lever ${changed ? 'changed' : ''}`} title={`${key}\n${lever.note}`}>
                  <span className="lever-label">{lever.label}</span>
                  {lever.kind === 'bool' ? (
                    <input type="checkbox" checked={value === true} onChange={(e) => setValue(key, e.target.checked)} />
                  ) : (
                    <input
                      type="number"
                      min={lever.range?.min}
                      max={lever.range?.max}
                      value={Number(value)}
                      onChange={(e) => setValue(key, e.target.value === '' ? null : Number(e.target.value))}
                    />
                  )}
                  <span className={`badge ${lever.status}`}>
                    {lever.status === 'canon' ? `канон ${lever.range?.min}–${lever.range?.max}` : 'эксперимент'}
                  </span>
                  <span className="muted">{`база ${String(base)} ${lever.unit}`}</span>
                </div>
              );
            })}
        </fieldset>
      ))}
      {diff.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Рычаг</th>
              <th>Было</th>
              <th>Стало</th>
            </tr>
          </thead>
          <tbody>
            {diff.map((d) => (
              <tr key={d.key}>
                <td>{d.label}</td>
                <td>{String(d.from)}</td>
                <td>{String(d.to)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function BatchProgress(props: { batch: BatchState }): ReactElement {
  const { batch } = props;
  const elapsed = (performance.now() - batch.startedAt) / 1000;
  const eta = batch.done === 0 ? Number.NaN : (elapsed / batch.done) * (batch.total - batch.done);
  return (
    <div className="progress">
      <progress max={batch.total} value={batch.done} />
      <span>
        {batch.running
          ? `${batch.done} из ${batch.total} · прошло ${fmt(elapsed)} с · осталось ≈ ${fmt(eta)} с`
          : `${batch.done} из ${batch.total} · готово за ${fmt(elapsed)} с`}
      </span>
      {batch.failed.length > 0 && (
        <details>
          <summary>{`Отказов ${batch.failed.length}`}</summary>
          <ul>
            {batch.failed.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function DatasetList(props: { datasets: Dataset[]; onChange: (d: Dataset[]) => void }): ReactElement | null {
  if (props.datasets.length === 0)
    return <p className="muted">Выборок пока нет: запустите пачку или загрузите отчёт.</p>;
  return (
    <table className="datasets">
      <thead>
        <tr>
          <th />
          <th>Выборка</th>
          <th>Забегов</th>
          <th>Медиана последней волны</th>
          <th>Погибло</th>
          <th title="Правило D132 (D335): забегов, где бюджет мутаций понижен на ступень, и медиана волны, после которой это случилось">
            Ступень D132
          </th>
          <th />
        </tr>
      </thead>
      <tbody>
        {props.datasets.map((d) => {
          const summary = d.runs.length === 0 ? null : summarize(d.runs, d.leakTargetPermille);
          return (
            <tr key={d.id}>
              <td>
                <input
                  type="checkbox"
                  checked={d.visible}
                  onChange={(e) =>
                    props.onChange(props.datasets.map((x) => (x.id === d.id ? { ...x, visible: e.target.checked } : x)))
                  }
                />
                <span className="swatch" style={{ background: d.color }} />
              </td>
              <td>{d.label}</td>
              <td>{`${d.runs.length} / ${d.plannedRuns}`}</td>
              <td>
                {summary === null
                  ? '—'
                  : `${fmt(summary.medianLeakPermille, 1)} ‰ (цель ${d.leakTargetPermille}, ${summary.deltaPermille > 0 ? '+' : ''}${fmt(summary.deltaPermille, 1)})`}
              </td>
              <td>{summary === null ? '—' : `${summary.defeatedRuns}`}</td>
              <td>
                {summary === null
                  ? '—'
                  : summary.stepDownRuns === 0
                    ? '0'
                    : `${summary.stepDownRuns} (после волны ${fmt(median(summary.stepDownWaves), 1)})`}
              </td>
              <td>
                <button
                  type="button"
                  disabled={d.runs.length === 0}
                  onClick={() =>
                    download(`bots-${d.difficulty}-${d.profileName}.json`, JSON.stringify(datasetReport(d)))
                  }
                >
                  Отчёт
                </button>
                <button type="button" onClick={() => props.onChange(props.datasets.filter((x) => x.id !== d.id))}>
                  Убрать
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Legend(props: { datasets: Dataset[] }): ReactElement {
  return (
    <ul className="legend">
      {props.datasets.map((d) => (
        <li key={d.id}>
          <span className="swatch" style={{ background: d.color }} />
          {d.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * Детектор просадок и скачков D331: каждая волна выборки против коридора утечки.
 *
 * Вывод — по медиане выборки бота; это техническое измерение пары «баланс × бот», а не оценка игроков.
 */
function Detector(props: {
  datasets: Dataset[];
  statsById: Map<string, WaveStats[]>;
  onWave: (dataset: string, wave: number) => void;
}): ReactElement {
  return (
    <section className="panel">
      <h2>Просадки и скачки (коридор D331)</h2>
      <p className="muted">
        Норма волны — прямая от 0 ‰ на первой волне до цели 15-й волны, ±50 ‰. Медиана ниже коридора — просадка (волна
        легче нормы), выше — скачок. Число в скобках — на сколько медиана вышла за границу. Просадку или скачок,
        найденные ботом, проблемой игроков называет только плейтест.
      </p>
      <table>
        <thead>
          <tr>
            <th>Выборка</th>
            <th>В коридоре</th>
            <th>Просадки</th>
            <th>Скачки</th>
          </tr>
        </thead>
        <tbody>
          {props.datasets.map((d) => {
            const verdicts = detect(
              (props.statsById.get(d.id) ?? []).map((w) => w.leak.p50),
              d.leakTargetPermille,
            );
            const inside = verdicts.filter((v) => v.kind === null).length;
            return (
              <tr key={d.id}>
                <td>{d.label}</td>
                <td>{`${inside} из ${verdicts.length}`}</td>
                <td>
                  <WaveChips
                    verdicts={verdicts.filter((v) => v.kind === 'dip')}
                    onWave={(w) => props.onWave(d.id, w)}
                  />
                </td>
                <td>
                  <WaveChips
                    verdicts={verdicts.filter((v) => v.kind === 'spike')}
                    onWave={(w) => props.onWave(d.id, w)}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/** Волны вердикта кнопками: клик открывает разбор волны. */
function WaveChips(props: { verdicts: CorridorVerdict[]; onWave: (wave: number) => void }): ReactElement {
  if (props.verdicts.length === 0) return <span className="muted">нет</span>;
  return (
    <span className="chips">
      {props.verdicts.map((v) => (
        <button
          key={v.wave}
          type="button"
          className={`chip ${v.kind ?? ''}`}
          title={`медиана ${fmt(v.median, 1)} ‰, коридор ${fmt(v.lo)}–${fmt(v.hi)} ‰`}
          onClick={() => props.onWave(v.wave)}
        >
          {`${v.wave} (${v.outside > 0 ? '+' : ''}${fmt(v.outside)})`}
        </button>
      ))}
    </span>
  );
}

/** Проверки целей канона C14 и якорей 12-й волны — то, что каноном уже определено. */
function Checks(props: { datasets: Dataset[]; statsById: Map<string, WaveStats[]> }): ReactElement {
  return (
    <section className="panel">
      <h2>Цели канона</h2>
      <p className="muted">
        Проверки по выборке бота — техническое измерение, а не оценка игроков: просадку, найденную ботом, проблемой
        игроков называет только плейтест.
      </p>
      <table>
        <thead>
          <tr>
            <th>Выборка</th>
            <th>Цель 15-й волны ±5 п. п. (C9, D133)</th>
            <th>Якорь 12-й волны: ≤ 15 / 30 / 50 % (C13, §18.4)</th>
            <th>H ≥ порога в ≥ 90 % забегов (C14)</th>
            <th>{'fallback < 2 % (C14)'}</th>
            <th>аномалий 0 (C14)</th>
          </tr>
        </thead>
        <tbody>
          {props.datasets.map((d) => {
            const s = props.statsById.get(d.id) ?? [];
            const last = s[s.length - 1];
            const final = d.waves === BASE_TUNING.run.waves && last !== undefined;
            const hit = final && Math.abs(last.leak.p50 - d.leakTargetPermille) <= CORRIDOR_HALF_WIDTH;
            const anchor = s[WAVE12_ANCHOR.wave - 1];
            const anchorMax = WAVE12_ANCHOR.max[d.difficulty];
            const threshold = entropyThreshold(d.entropyThresholdRel, d.niches);
            const lowWaves = s
              .filter((w) => w.hMedian !== null)
              .filter(
                (w) =>
                  d.runs.filter((run) => {
                    const h = run.waves[w.wave - 1].entropyPermille;
                    return h !== null && h >= threshold;
                  }).length <
                  ENTROPY_SHARE_MIN * d.runs.length,
              )
              .map((w) => w.wave);
            const summary = summarize(d.runs, d.leakTargetPermille);
            return (
              <tr key={d.id}>
                <td>{d.label}</td>
                <td className={final ? (hit ? 'ok' : 'bad') : 'muted'}>
                  {final ? `${fmt(last.leak.p50, 1)} против ${d.leakTargetPermille}` : 'не 15 волн'}
                </td>
                <td className={anchor === undefined ? 'muted' : anchor.leak.p50 <= anchorMax ? 'ok' : 'bad'}>
                  {anchor === undefined ? '—' : `${fmt(anchor.leak.p50, 1)} против ≤ ${anchorMax}`}
                </td>
                <td className={lowWaves.length === 0 ? 'ok' : 'bad'}>
                  {lowWaves.length === 0
                    ? `порог ${threshold}: да`
                    : `порог ${threshold}: не взят на волнах ${lowWaves.join(', ')}`}
                </td>
                <td
                  className={summary.fallbackRatePermille < FALLBACK_MAX ? 'ok' : 'bad'}
                >{`${summary.fallbackRatePermille} ‰`}</td>
                <td className={summary.anomalies === 0 ? 'ok' : 'bad'}>{String(summary.anomalies)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/** Разбор волны: распределение по забегам и «при каких условиях» волна тяжела. */
function Inspector(props: {
  datasets: Dataset[];
  inspect: { dataset: string; wave: number };
  onChange: (i: { dataset: string; wave: number }) => void;
  stats: WaveStats[] | null;
}): ReactElement {
  const ds = props.datasets.find((d) => d.id === props.inspect.dataset) ?? props.datasets[0];
  const wave = Math.min(props.inspect.wave, Math.min(...ds.runs.map((r) => r.waves.length)));
  const rows = useMemo(() => waveConditions(ds.runs, wave), [ds, wave]);
  const sorted = [...ds.runs].sort((a, b) => b.waves[wave - 1].leakPermille - a.waves[wave - 1].leakPermille);
  const shown = [...sorted.slice(0, 5), ...sorted.slice(-5)];
  return (
    <section className="panel">
      <h2>{`Разбор волны ${wave}`}</h2>
      <div className="row">
        <label>
          Выборка
          <select value={ds.id} onChange={(e) => props.onChange({ dataset: e.target.value, wave })}>
            {props.datasets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Волна
          <input
            type="number"
            min={1}
            max={ds.waves}
            value={wave}
            onChange={(e) => props.onChange({ dataset: ds.id, wave: Number(e.target.value) })}
          />
        </label>
      </div>
      <p className="muted">
        Тяжёлая четверть — забеги с наибольшей утечкой этой волны, лёгкая — с наименьшей. Разница нормирована на размах
        признака по выборке. Это корреляция в выборке бота, а не причина.
      </p>
      <div className="columns">
        <table>
          <thead>
            <tr>
              <th>Признак</th>
              <th>Тяжёлая ¼</th>
              <th>Лёгкая ¼</th>
              <th>Разница</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 12).map((r) => (
              <tr key={r.name}>
                <td>{r.name}</td>
                <td>{fmt(r.heavy, 1)}</td>
                <td>{fmt(r.light, 1)}</td>
                <td className={r.weight > 0.15 ? 'bad' : r.weight < -0.15 ? 'ok' : ''}>{fmt(r.weight, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table>
          <thead>
            <tr>
              <th>Сид</th>
              <th>Утечка, ‰</th>
              <th>Ядро</th>
              <th>АТФ</th>
              <th>Башни</th>
              <th>Карты</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((run) => {
              const row = run.waves[wave - 1];
              return (
                <tr key={run.seed}>
                  <td>
                    <code title="тот же сид открывается в игре параметром ?seed=">{run.seed}</code>
                  </td>
                  <td className="num">{String(row.leakPermille)}</td>
                  <td className={row.defeated ? 'bad' : ''}>{row.defeated ? 'пало' : String(row.coreHp)}</td>
                  <td>{String(row.atpStart)}</td>
                  <td>
                    {Object.entries(row.towers)
                      .map(([t, n]) => `${t.slice('tower:'.length)} ${n}`)
                      .join(', ')}
                  </td>
                  <td>{row.cards.map((c) => c.gene.slice('gene:'.length)).join(', ')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {props.stats !== null && props.stats[wave - 1] !== undefined && (
        <p className="muted">
          {`Волна ${wave}: медиана ${fmt(props.stats[wave - 1].leak.p50, 1)} ‰, межквартильный размах ${fmt(props.stats[wave - 1].leak.p25)}–${fmt(props.stats[wave - 1].leak.p75)} ‰, ядро пало в ${fmt(props.stats[wave - 1].lethalShare * 100)} % забегов, медиана башен ${fmt(props.stats[wave - 1].towers)}`}
        </p>
      )}
    </section>
  );
}

/**
 * Сравнение двух выборок по волнам. На общих сидах (общие случайные числа) разность считается по
 * парам забегов одного сида — так шум сида не маскирует разницу профилей.
 */
function Compare(props: {
  datasets: Dataset[];
  pair: [string, string];
  onPair: (p: [string, string]) => void;
}): ReactElement {
  const a = props.datasets.find((d) => d.id === props.pair[0]);
  const b = props.datasets.find((d) => d.id === props.pair[1]);
  const rows: { wave: number; a: number; b: number; paired: number; pairs: number }[] = [];
  if (a !== undefined && b !== undefined) {
    const waves = Math.min(...a.runs.map((r) => r.waves.length), ...b.runs.map((r) => r.waves.length));
    const bySeed = new Map(b.runs.map((r) => [r.seed, r]));
    const sa = waveStats(a.runs);
    const sb = waveStats(b.runs);
    for (let w = 1; w <= waves; w++) {
      const diffs = a.runs
        .filter((r) => bySeed.has(r.seed))
        .map((r) => (bySeed.get(r.seed) as RunRecord).waves[w - 1].leakPermille - r.waves[w - 1].leakPermille);
      const sorted = [...diffs].sort((x, y) => x - y);
      const mid = sorted.length >> 1;
      const median =
        sorted.length === 0 ? Number.NaN : sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      rows.push({ wave: w, a: sa[w - 1].leak.p50, b: sb[w - 1].leak.p50, paired: median, pairs: diffs.length });
    }
  }
  return (
    <section className="panel">
      <h2>Сравнение выборок</h2>
      <div className="row">
        {(['A', 'B'] as const).map((side, i) => (
          <label key={side}>
            {side}
            <select
              value={props.pair[i]}
              onChange={(e) =>
                props.onPair(i === 0 ? [e.target.value, props.pair[1]] : [props.pair[0], e.target.value])
              }
            >
              <option value="">—</option>
              {props.datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {rows.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Волна</th>
              <th>Медиана A</th>
              <th>Медиана B</th>
              <th>B − A по парам сидов</th>
              <th>Пар</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.wave}>
                <td>{String(r.wave)}</td>
                <td>{fmt(r.a, 1)}</td>
                <td>{fmt(r.b, 1)}</td>
                <td className={r.paired > CORRIDOR_HALF_WIDTH ? 'bad' : r.paired < -CORRIDOR_HALF_WIDTH ? 'ok' : ''}>
                  {fmt(r.paired, 1)}
                </td>
                <td>{String(r.pairs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Черновик текста решения D: разница профиля с базой и замеры выборок. Страница его не применяет. */
function DraftD(props: { datasets: Dataset[]; profiles: Profile[] }): ReactElement {
  const [profileId, setProfileId] = useState('');
  const profile = props.profiles.find((p) => p.id === profileId && !p.builtin);
  const lines: string[] = [];
  if (profile !== undefined) {
    const diff = profileDiff(profile, BASE_TUNING);
    lines.push(`Предложение правки сложности «${DIFFICULTY_LABEL[profile.base]}» (профиль «${profile.name}»).`);
    lines.push('');
    lines.push('Изменения tuning.json:');
    for (const d of diff) lines.push(`- ${d.key}: ${String(d.from)} → ${String(d.to)}`);
    lines.push('');
    lines.push(`Обоснование: ${profile.note === '' ? '—' : profile.note}`);
    lines.push('');
    lines.push('Замеры (бот dense, медиана leak_permille последней волны по всей выборке, D133, D196):');
    for (const d of props.datasets.filter((x) => x.difficulty === profile.base)) {
      const s = summarize(d.runs, d.leakTargetPermille);
      lines.push(
        `- ${d.label}: ${fmt(s.medianLeakPermille, 1)} ‰ при цели ${d.leakTargetPermille} ‰; погибло ${s.defeatedRuns} из ${d.runs.length}; ступень D132 в ${s.stepDownRuns} забегах; contentHash ${d.contentHash}`,
      );
    }
    lines.push('');
    lines.push('Оговорка: это измерение бота, а не игроков; вывод об игроках — после плейтеста.');
  }
  return (
    <section className="panel">
      <h2>Черновик решения D</h2>
      <div className="row">
        <label>
          Профиль
          <select value={profileId} onChange={(e) => setProfileId(e.target.value)}>
            <option value="">—</option>
            {props.profiles
              .filter((p) => !p.builtin)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
        {profile !== undefined && (
          <button
            type="button"
            onClick={() =>
              download(
                `tuning-${profile.name}.json`,
                `${JSON.stringify(profileTuning(profile, BASE_TUNING), null, 2)}\n`,
              )
            }
          >
            Скачать tuning.json профиля
          </button>
        )}
      </div>
      {profile !== undefined && <textarea className="draft" readOnly value={lines.join('\n')} />}
    </section>
  );
}

// Корень живёт на самом элементе: горячая перезагрузка исполняет модуль заново, и второй `createRoot`
// на том же контейнере React отвергает.
const container = document.getElementById('lab') as (HTMLElement & { labRoot?: Root }) | null;
if (container === null) throw new Error('difficulty.html: нет элемента #lab');
container.labRoot ??= createRoot(container);
container.labRoot.render(
  <StrictMode>
    <App />
  </StrictMode>,
);
