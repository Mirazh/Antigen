/**
 * T-0.8.1 · правило D132 «помощь отчаявшимся» в редакции D335 (GDD §8.18, §12.3, канон C9).
 *
 * Правило — одна чистая функция ядра, и её зовут три стороны: автомат забега `apps/game`, раннер
 * ботов `sim-cli` и (с дня 10) проверка реплея. Поэтому здесь проверяется сама функция, а не чья-то
 * проводка: что считается плохой волной, как идёт серия, когда наступает ступень и что она меняет.
 *
 * Определение D335, по пунктам, и по тесту на каждый:
 *
 * 1. «Ступень» — только число генов и амплитуда мутаций: они берутся из строки таблицы §12.3 на
 *    одну позицию ниже сложности запуска, а ниши, запертые гены, множитель биомассы и цель утечки
 *    остаются от сложности запуска.
 * 2. Волна 1 в счёте не участвует: считаются волны со 2-й.
 * 3. Правило срабатывает не более одного раза за забег: после понижения счётчик не ведётся.
 * 4. Порог «выше 60 %» и «две волны подряд» прежние (D132, D197); на `carrier` правило ничего не
 *    меняет, а счётчик продолжает считать (D330).
 *
 * Числа порога и серии приходят из ручек `run.stepDownLeakPermille` и `run.stepDownWaves` (§18.5):
 * литералов в ядре нет, и тест «порог и число волн берутся из ручек» красит любую функцию, которая
 * держит 600 или 2 у себя.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';

import type { BiomeJson } from '../src/content/biome';
import type { DifficultyId, GeneJson, RawContentFiles, TowerJson, TuningJson } from '../src/content/index';
import { loadContent } from '../src/content/index';
import type { StepDownState } from '../src/index';
import {
  initialStepDown,
  leakPermille,
  lowerDifficulty,
  runBudget,
  runBudgetAt,
  stepDownAfterWave,
  stepDownBudget,
} from '../src/index';

const raw: RawContentFiles = {
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
};
const content = loadContent(raw);
const tuning = content.tuning;
const biome = content.biomes['biome:bloodstream'];

/** Утечка выше порога на единицу — «плохая» волна по D132. */
const BAD = tuning.run.stepDownLeakPermille + 1;
/** Ровно порог — не «выше». */
const AT_THRESHOLD = tuning.run.stepDownLeakPermille;
/** Утечка, которая плохой волной не считается. */
const GOOD = 0;
/** Утечка первой волны на открытии забега: у бота v2 она около 500–600 ‰, у прежнего — 900. */
const OPENING = 900;

/**
 * Прогнать утечки по волнам с первой: `leaks[0]` — волна 1.
 *
 * @returns состояние после каждой волны
 */
function run(difficulty: DifficultyId, leaks: readonly number[], t = tuning): StepDownState[] {
  const states: StepDownState[] = [];
  let state = initialStepDown();
  leaks.forEach((leak, index) => {
    state = stepDownAfterWave(t, difficulty, index + 1, leak, state);
    states.push(state);
  });
  return states;
}

/** Контент с правлеными ручками правила: индекс пересобирается из тех же файлов. */
function withRule(leakPermilleThreshold: number, waves: number) {
  const patched = JSON.parse(JSON.stringify(tuningJson)) as TuningJson;
  patched.run.stepDownLeakPermille = leakPermilleThreshold;
  patched.run.stepDownWaves = waves;
  return loadContent({ ...raw, tuning: patched }).tuning;
}

describe('T-0.8.1 · правило D132 (D335): чистая функция', () => {
  it('ручки правила лежат в tuning.json: порог 600 ‰ и две волны подряд (D132, D197)', () => {
    expect(tuning.run.stepDownLeakPermille).toBe(600);
    expect(tuning.run.stepDownWaves).toBe(2);
  });

  it('нижняя сложность — строка таблицы §12.3 на одну позицию ниже; у carrier её нет', () => {
    expect(lowerDifficulty('pandemic')).toBe('outbreak');
    expect(lowerDifficulty('outbreak')).toBe('carrier');
    expect(lowerDifficulty('carrier')).toBeNull();
  });

  it('две плохие волны подряд, начиная со второй, дают ступень на второй из них', () => {
    const states = run('pandemic', [GOOD, BAD, BAD]);
    expect(states[1]).toEqual({ badWaves: 1, steppedAfterWave: 0 });
    expect(states[2]).toEqual({ badWaves: 2, steppedAfterWave: 3 });
  });

  it('плохая — строго выше порога: ровно порог волну не портит (D132: «выше 60 %»)', () => {
    const states = run('pandemic', [GOOD, AT_THRESHOLD, AT_THRESHOLD, AT_THRESHOLD]);
    for (const state of states) expect(state).toEqual({ badWaves: 0, steppedAfterWave: 0 });
  });

  it('волна 1 в счёте не участвует: плохая первая волна серию не начинает (D335)', () => {
    // Если бы волна 1 считалась, ступень наступила бы на волне 2.
    const states = run('pandemic', [OPENING, BAD]);
    expect(states[0]).toEqual({ badWaves: 0, steppedAfterWave: 0 });
    expect(states[1]).toEqual({ badWaves: 1, steppedAfterWave: 0 });
    // Раньше всего ступень наступает после 3-й волны.
    expect(run('pandemic', [OPENING, BAD, BAD])[2].steppedAfterWave).toBe(3);
    expect(run('outbreak', [OPENING, OPENING, GOOD, GOOD]).every((s) => s.steppedAfterWave === 0)).toBe(true);
  });

  it('хорошая волна обрывает серию, и следующая плохая начинает её заново', () => {
    const states = run('pandemic', [GOOD, BAD, GOOD, BAD, BAD]);
    expect(states.map((s) => s.badWaves)).toEqual([0, 1, 0, 1, 2]);
    expect(states[3].steppedAfterWave).toBe(0);
    expect(states[4].steppedAfterWave).toBe(5);
  });

  it('ступень однократна: после неё состояние не меняется ни плохими, ни хорошими волнами (D335)', () => {
    const states = run('pandemic', [GOOD, BAD, BAD, BAD, GOOD, BAD, BAD, BAD]);
    const stepped = states[2];
    expect(stepped.steppedAfterWave).toBe(3);
    for (const state of states.slice(3)) expect(state).toEqual(stepped);
    // Счётчик после ступени не ведётся вовсе: у «Пандемии» бюджета carrier быть не может.
    expect(states[7].badWaves).toBe(2);
  });

  it('на carrier ступени нет: серия считается, флаг «ступень понижена» остаётся снятым (D330)', () => {
    const states = run('carrier', [GOOD, BAD, BAD, BAD, GOOD, BAD]);
    expect(states.map((s) => s.badWaves)).toEqual([0, 1, 2, 3, 0, 1]);
    for (const state of states) expect(state.steppedAfterWave).toBe(0);
  });

  it('порог и число волн берутся из ручек, а не из функции', () => {
    // Порог 500 ‰ и три волны подряд: 550 ‰ уже плохая волна, а двух подряд мало.
    const custom = withRule(500, 3);
    const states = run('pandemic', [GOOD, 550, 550, 550], custom);
    expect(states.map((s) => s.badWaves)).toEqual([0, 1, 2, 3]);
    expect(states[2].steppedAfterWave).toBe(0);
    expect(states[3].steppedAfterWave).toBe(4);
    // На штатных ручках те же утечки второй волны дают ступень на третьей.
    expect(run('pandemic', [GOOD, 550, 550])[2].steppedAfterWave).toBe(0);
    expect(run('pandemic', [GOOD, 650, 650])[2].steppedAfterWave).toBe(3);
  });

  it('функция чистая: входное состояние не правится, а без изменений возвращается тот же объект', () => {
    const before = Object.freeze({ badWaves: 1, steppedAfterWave: 0 });
    const after = stepDownAfterWave(tuning, 'pandemic', 3, BAD, before);
    expect(after).toEqual({ badWaves: 2, steppedAfterWave: 3 });
    expect(before).toEqual({ badWaves: 1, steppedAfterWave: 0 });

    // Волна 1, ступень уже понижена и хорошая волна при пустой серии — состояние то же, той же ссылкой.
    const idle = initialStepDown();
    expect(stepDownAfterWave(tuning, 'pandemic', 1, OPENING, idle)).toBe(idle);
    expect(stepDownAfterWave(tuning, 'pandemic', 4, GOOD, idle)).toBe(idle);
    const done: StepDownState = { badWaves: 2, steppedAfterWave: 3 };
    expect(stepDownAfterWave(tuning, 'pandemic', 5, BAD, done)).toBe(done);
  });
});

describe('T-0.8.1 · правило D132 (D335): что меняет ступень', () => {
  it('меняются только гены и амплитуда, взятые у нижней строки; ниши и запертые гены остаются (D335)', () => {
    const own = runBudget(content, biome, 'pandemic');
    const lowered = stepDownBudget(tuning, 'pandemic', own);
    expect(lowered.genes).toBe(tuning.difficulty.outbreak.mutationGenes);
    expect(lowered.amplitudePermille).toBe(tuning.difficulty.outbreak.mutationAmplitudePermille);
    expect(lowered.nicheCount).toBe(tuning.difficulty.pandemic.niches);
    expect(lowered.lockedGenes).toBe(own.lockedGenes);
    // Исходный бюджет не тронут.
    expect(own.genes).toBe(tuning.difficulty.pandemic.mutationGenes);

    const second = stepDownBudget(tuning, 'outbreak', runBudget(content, biome, 'outbreak'));
    expect(second.genes).toBe(tuning.difficulty.carrier.mutationGenes);
    expect(second.amplitudePermille).toBe(tuning.difficulty.carrier.mutationAmplitudePermille);
    expect(second.nicheCount).toBe(tuning.difficulty.outbreak.niches);
  });

  it('у carrier бюджет возвращается тем же объектом (D330)', () => {
    const own = runBudget(content, biome, 'carrier');
    expect(stepDownBudget(tuning, 'carrier', own)).toBe(own);
  });

  it('бюджет забега в данный момент: до ступени — сложность запуска, после — понижённый', () => {
    const fresh = initialStepDown();
    expect(runBudgetAt(content, biome, 'pandemic', fresh)).toEqual(runBudget(content, biome, 'pandemic'));

    const stepped: StepDownState = { badWaves: 2, steppedAfterWave: 3 };
    const budget = runBudgetAt(content, biome, 'pandemic', stepped);
    expect(budget).toEqual(stepDownBudget(tuning, 'pandemic', runBudget(content, biome, 'pandemic')));
    expect(budget.genes).toBe(tuning.difficulty.outbreak.mutationGenes);

    // Серия без ступени бюджет не меняет.
    const counting: StepDownState = { badWaves: 1, steppedAfterWave: 0 };
    expect(runBudgetAt(content, biome, 'pandemic', counting)).toEqual(runBudget(content, biome, 'pandemic'));
    // На carrier даже «ступень» (недостижимая) бюджета не меняет.
    expect(runBudgetAt(content, biome, 'carrier', stepped)).toEqual(runBudget(content, biome, 'carrier'));
  });
});

describe('T-0.8.1 · утечка волны для правила — та же величина, что пишет ядро', () => {
  it('leakPermille — §12.5 дословно: утёкшая биомасса × 1000 / выпущенная, усечением', () => {
    expect(leakPermille(250, 1000)).toBe(250);
    expect(leakPermille(1, 3)).toBe(333);
    expect(leakPermille(2, 3)).toBe(666);
    expect(leakPermille(1000, 1000)).toBe(1000);
    // Волна, не выпустившая никого, утечки не имеет: делить не на что (ядро пишет ноль).
    expect(leakPermille(0, 0)).toBe(0);
    expect(leakPermille(5, 0)).toBe(0);
  });
});
