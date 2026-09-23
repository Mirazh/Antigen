/**
 * HUD забега: верхняя полоса значений и нижняя строка отчёта (GDD §14.1, §14.2, §14.3, §12.6).
 *
 * Это оверлей, а не экран: §14.1 относит `run_hud` к состояниям `build`, `wave` и `report` сразу, и
 * полноэкранного корня у него нет. Экрана конца волны здесь нет тоже — `wave_report` остаётся фазе 1
 * (D261), поэтому единственное, что день 6 берёт из вайрфрейма отчёта §14.2, — его нижняя строка:
 * «⟳ Штамм готовится… · [ Дальше ] (неакт.)». Она и живёт нижней полосой HUD.
 *
 * **Разметка — компонент, значения — через `ref`.** §14.3 в редакции D249 делит слой ровно пополам:
 * «DOM рисует React: панель, экраны, модалки и тосты — компоненты, значения HUD, меняющиеся каждый
 * тик, пишутся императивно через `ref`». HUD стоит по обе стороны этой черты, и обе половины здесь
 * настоящие: скелет полос собирает компонент `Hud`, а `renderHud` пишет в его узлы текст, не
 * перерисовывая дерево. Зовёт его подписка на снимок забега: значений, меняющихся каждый тик, у
 * HUD фазы 0 нет вовсе (HP ядра и номер волны приходят снимком, а не из тика), — но писать их
 * императивно он обязан уже сейчас, потому что коммит React на каждый тик и есть то, что D249 из
 * HUD убирает, а первое такое значение приедет в фазе 1.
 *
 * Корень коммитится синхронно (`flushSync`): `renderHud` зовут сразу за `mountHud` — и подписка на
 * стор зовёт его следом, — а отложенный коммит оставил бы первому вызову пустые `ref`.
 *
 * **Строка собирается только `t()`.** В словаре у подписей HUD стоят ШАБЛОНЫ с плейсхолдерами
 * («Волна {wave}/{waves}»), а не голые слова: §14.2 печатает «АТФ 118», «Волна 7/20» и «Ядро 1000»,
 * а §14.6 запрещает дописывать число к подписи в коде — порядок слов и разделитель принадлежат
 * языку.
 *
 * **Чисел игры здесь нет** (§18.5): число волн приходит параметром из `tuning.run.waves`, HP ядра и
 * номер поколения — из снимка забега, остаток АТФ — из стора интерфейса.
 */
import type { ReactElement, RefObject } from 'react';
import { createRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import { t } from '../i18n/index';
import type { RunModel } from '../state/run';

/** Всё, что HUD берёт снаружи. */
export interface HudDeps {
  /**
   * Сколько волн в забеге — `tuning.run.waves` (§18.5).
   *
   * Параметром, потому что модель забега несёт НОМЕР идущей волны, а не их общее число: вторая
   * половина «Волна 7/20» приходит из ручек, и второго места, знающего это число, у игры нет.
   */
  waves: number;
  /**
   * Стартовое HP ядра забега — `tuning.run.coreHp` (§18.5).
   *
   * Параметром по той же причине, что и число волн: модель несёт ТЕКУЩЕЕ HP, а полоса §14.2 рисует
   * долю от стартового, и второго места, знающего это число, у игры нет (D280).
   */
  coreHpMax: number;
  /**
   * Кого звать по нажатию «Готов» — единственный выход из фазы строительства (§4.2, §14.2).
   *
   * Кнопка «Готов» отличается от соседней «Дальше» именно этим: переход `build → wave` делает
   * ИГРОК, и канон другого способа не знает, тогда как из `report` забег выходит сам — по `evolved`
   * или по дедлайну. Поэтому у одной кнопки обработчик есть, а у другой его нет и быть не должно.
   */
  onReady(): void;
}

/** Узлы значений HUD — те самые «`ref`» §14.3: их держит компонент, а пишет в них `renderHud`. */
/** Процентов в доле: ширина полосы ядра пишется в CSS процентами, а не долей. */
const PERCENT = 100;

interface HudRefs {
  /** Остаток АТФ: первое значение верхней полосы §14.2. */
  atp: RefObject<HTMLElement | null>;
  wave: RefObject<HTMLElement | null>;
  generation: RefObject<HTMLElement | null>;
  core: RefObject<HTMLElement | null>;
  /** Заливка полосы ядра §14.2: ширина в процентах от стартового HP забега (D280). */
  coreBar: RefObject<HTMLElement | null>;
  seed: RefObject<HTMLElement | null>;
  /** «⟳ Штамм готовится…» — строка отчёта §14.2. Пуста вне `report`. */
  ready: RefObject<HTMLButtonElement | null>;
  outcome: RefObject<HTMLElement | null>;
  strain: RefObject<HTMLElement | null>;
  /** «[ Дальше ]» — кнопка той же строки. */
  next: RefObject<HTMLButtonElement | null>;
}

/** Поднятый HUD: число волн забега и узлы его значений. */
interface MountedHud {
  /** Сколько волн в забеге: подано `mountHud`, меняться за забег не может. */
  waves: number;
  /** Стартовое HP ядра: знаменатель полосы §14.2, за забег не меняется (D280). */
  coreHpMax: number;
  refs: HudRefs;
}

/**
 * Поднятый HUD — один на страницу: слой `#hud` в разметке ровно один (§14.3).
 *
 * Модульная переменная, потому что контракт разводит сборку и запись по двум функциям: `renderHud`
 * зовут из кадрового цикла и из подписки на стор, и таскать через них узлы было бы нечем.
 */
let hud: MountedHud | null = null;

/** Знаков в записи сида на экране — восемь hex (§12.6, §14.2: `#3A7F19C2`). */
const SEED_DIGITS = 8;

/** Основание записи сида: hex (§12.6). */
const SEED_RADIX = 16;

/**
 * Поднять HUD в его слое и вернуть снятие.
 *
 * @param root корень слоя HUD (`#hud`, слой 1 §14.3)
 * @param deps число волн забега
 * @returns снять HUD: убрать разметку и забыть узлы
 */
export function mountHud(root: HTMLElement, deps: HudDeps): () => void {
  const refs: HudRefs = {
    atp: createRef<HTMLElement>(),
    wave: createRef<HTMLElement>(),
    generation: createRef<HTMLElement>(),
    core: createRef<HTMLElement>(),
    coreBar: createRef<HTMLElement>(),
    seed: createRef<HTMLElement>(),
    ready: createRef<HTMLButtonElement>(),
    outcome: createRef<HTMLElement>(),
    strain: createRef<HTMLElement>(),
    next: createRef<HTMLButtonElement>(),
  };
  const reactRoot = createRoot(root);
  // Синхронный коммит: после `mountHud` узлы обязаны существовать — первый `renderHud` приходит
  // той же задачей, из подписки на стор.
  flushSync(() => {
    reactRoot.render(<Hud refs={refs} />);
  });

  hud = { waves: deps.waves, coreHpMax: deps.coreHpMax, refs };

  // Нажатие «Готов» — родным слушателем на самом узле, мимо синтетических событий React (см.
  // комментарий у кнопки). Вешается один раз на монтировании: доступность меняется значением, а
  // подписка — нет.
  const ready = refs.ready.current;
  if (ready === null) {
    throw new Error('mountHud: узла «Готов» нет после коммита корня — разметка и `refs` разошлись');
  }
  ready.addEventListener('click', deps.onReady);

  return (): void => {
    ready.removeEventListener('click', deps.onReady);
    reactRoot.unmount();
    hud = null;
  };
}

/**
 * Написать в HUD значения забега — §14.2 дословно: «АТФ 118 | Волна 7/20 | Поколение 7 | Ядро 1000
 * | #…».
 *
 * Остаток АТФ приходит отдельным аргументом, а не полем модели: он живёт в сторе интерфейса (его
 * ведёт `dispatch` точки входа, D253), а забег о нём не знает вовсе. Аргумент обязательный —
 * необязательный давал бы забытому вызову молча пустую полосу.
 *
 * Кнопка «Дальше» отпирается тем, что забег ВЫШЕЛ из отчёта, а не снятым флагом `evolving`. Выходов
 * из `report` ровно два — `evolved` и дедлайн (C2, §4.2), — то есть это и есть «по `evolved` или по
 * дедлайну». Читать флаг буквально нельзя: он снимается ТОЛЬКО приходом поколения (§4.4), и на
 * промахе дедлайна забег идёт дальше с поднятым флагом (§8.12) — кнопка осталась бы запертой.
 *
 * @param model снимок забега из стора (T-0.6.4)
 * @param atp остаток АТФ из того же снимка интерфейса (D253)
 */
export function renderHud(model: RunModel, atp: number, live: number | null = null): void {
  const mounted = hud;
  if (mounted === null) {
    throw new Error('hud: renderHud до mountHud — узлов слоя §14.3 ещё нет');
  }
  const { refs } = mounted;

  node(refs.atp).textContent = t('ui.hud.atp', { atp });
  node(refs.wave).textContent = t('ui.hud.wave', { wave: model.wave, waves: mounted.waves });
  node(refs.generation).textContent = t('ui.hud.generation', { generation: model.generation });
  // Живое HP волны, если оно есть, и состояние забега, если его нет (D280): во время боя число
  // падает по журналу, между волнами показывает модель — при `coreHpRestore` она возвращает полное.
  const coreHp = live ?? model.coreHp;
  node(refs.core).textContent = t('ui.hud.core', { hp: coreHp });
  // Полоса §14.2 («Ядро [##########] 1000»): ширина в процентах от стартового HP забега. Числа
  // игры здесь нет — максимум приходит из ручек в `mountHud`.
  const share = mounted.coreHpMax > 0 ? Math.max(0, Math.min(1, coreHp / mounted.coreHpMax)) : 0;
  node(refs.coreBar).style.width = `${Math.round(share * PERCENT)}%`;
  node(refs.seed).textContent = t('ui.hud.seed', { seed: seedHex(model.masterSeed) });

  // «Готов» доступен ровно в фазе строительства: §4.2 знает один переход `build → wave`, и делает
  // его игрок. Нажатие вне фазы автомат отвергает охраной `ready()`, но показывать кнопку живой
  // там, где она ничего не сделает, — обещание, которого интерфейс не держит.
  const readyButton = node(refs.ready);
  readyButton.textContent = t('ui.button.ready');
  readyButton.disabled = model.state !== 'build';

  // Конец забега — строкой нижней полосы (D270). Экрана итогов в фазе 0 нет (D261), и до этой
  // строки в `victory` и `defeat` на экране менялись только «Ядро 0» и погасшая «Готов»: игрок не
  // понимал ни что забег кончился, ни почему. Обе строки транскрибированы из §14.2, куда D270 их и
  // дописал: сочинить их в обход вайрфрейма запрещает D256.
  node(refs.outcome).textContent = outcomeText(model, mounted.waves);

  const preparing = model.state === 'report';
  node(refs.strain).textContent = preparing ? t('ui.report.strain_pending') : '';

  // «Дальше» заперта ВСЕГДА, и это не забытая ветка. Действия у неё нет и быть не должно: выходов
  // из `report` ровно два — `evolved` и дедлайн (C2, §4.2), — и кнопка, двигающая отчёт, была бы
  // третьим. Отпирать её вне отчёта значило бы показывать игроку живую кнопку, которая ничего не
  // делает, — ровно то, что двумя абзацами выше запрещено про «Готов». Сам вайрфрейм рисует её
  // только в `wave_report` («[ Дальше ] (неакт.)», §14.2), а этого экрана в фазе 0 нет вовсе
  // (D261): кнопка осталась указателем готовности штамма, и живой она не бывает никогда.
  const next = node(refs.next);
  next.textContent = t('ui.button.next');
  next.disabled = true;
}

/**
 * Скелет HUD: две полосы §14.2 и семь узлов значений.
 *
 * Компонент рисуется РОВНО ОДИН раз за забег и состояния не имеет: всё, что меняется, приходит
 * текстом в `ref` (§14.3, D249). Текстовых узлов в разметке нет вовсе — строку целиком собирает
 * `t()` (§14.6).
 *
 * @param props узлы значений, которые вернутся наружу
 */
function Hud(props: { refs: HudRefs }): ReactElement {
  const { refs } = props;
  return (
    <>
      {/* Класс `bar` — дословный блок §14.3: слой `#hud` кликов не ловит, а полосы ловят. */}
      <div className="hud__bar bar hud__bar--top">
        <span className="hud__value" data-hud="atp" ref={refs.atp} />
        <span className="hud__value" data-hud="wave" ref={refs.wave} />
        <span className="hud__value" data-hud="generation" ref={refs.generation} />
        {/* Полоса ядра §14.2 стоит ПЕРЕД числом, как в вайрфрейме: «Ядро [##########] 1000». */}
        <span className="hud__corebar" data-hud="core-bar">
          <span className="hud__corebar-fill" data-hud="core-bar-fill" ref={refs.coreBar} />
        </span>
        <span className="hud__value" data-hud="core" ref={refs.core} />
        {/* Сид — моноширинным: ART §2.1 отдаёт числа, сиды и id IBM Plex Mono. */}
        <span className="hud__value hud__seed" data-hud="seed" ref={refs.seed} />
      </div>
      <div className="hud__bar bar hud__bar--bottom">
        {/*
         * «Готов» §14.2 — единственный выход из фазы строительства: переход `build → wave` делает
         * игрок, а не забег. Обработчик у неё есть, но вешается он НЕ здесь, а `addEventListener`
         * по `ref` в `mountHud`, — и это не вкус. React не доставляет `onClick` элементу, который
         * ОН САМ считает запертым, а `disabled` стоит в разметке литералом: доступность кнопки —
         * значение снимка, и пишет его `renderHud` прямо в DOM, о чём React не знает никогда
         * (§14.3 в редакции D249: разметка компонентом, значения через `ref`). Синтетическое
         * нажатие молча не доходило бы до забега, и волну снова нельзя было бы начать мышью.
         */}
        <button type="button" className="hud__ready" data-hud="ready" ref={refs.ready} disabled />
        <span className="hud__value hud__outcome" data-hud="outcome" ref={refs.outcome} />
        <span className="hud__value" data-hud="strain" ref={refs.strain} />
        {/*
         * «Дальше» заперта ВСЕГДА, и обработчика у неё нет — ни то, ни другое не забытая проводка.
         * Выходов из `report` ровно два: `evolved` и дедлайн 5 с от входа в отчёт (C2, §4.2). Забег
         * проходит их сам, и кнопка, двигающая отчёт, была бы третьим выходом, которого канон не
         * знает. Отпирать её вне отчёта тоже нечем: §14.2 рисует её только в вайрфрейме
         * `wave_report` и только неактивной, а самого экрана в фазе 0 нет (D261). Она осталась
         * указателем готовности штамма — рядом со строкой «⟳ Штамм готовится…», которая и гаснет
         * по выходу из отчёта. Живой кнопка станет там же, где появится экран отчёта, — E1.2.
         */}
        <button type="button" className="hud__next" data-hud="next" ref={refs.next} disabled />
      </div>
    </>
  );
}

/**
 * Строка конца забега — §14.2, нижняя полоса (D270).
 *
 * Пустая во всех фазах, кроме конечных: забег, который ещё идёт, итога не имеет, а строка, висящая
 * с начала, обесценила бы ту единственную, ради которой она и заведена.
 *
 * @param model снимок забега
 * @param waves сколько волн в забеге
 */
function outcomeText(model: Readonly<RunModel>, waves: number): string {
  if (model.state === 'defeat') return t('ui.hud.defeat', { wave: model.wave, waves });
  if (model.state === 'victory') return t('ui.hud.victory', { waves });
  return '';
}

/**
 * Узел значения: `ref` после коммита корня пуст быть не может, и молчаливый `null` здесь означал бы
 * полосу, которая перестала печататься, — а её пустоту на экране не отличить от нулевых значений.
 *
 * @param ref ссылка на узел значения
 */
function node<T extends HTMLElement>(ref: RefObject<T | null>): T {
  const found = ref.current;
  if (found === null) {
    throw new Error('hud: узел значения не смонтирован — корень HUD не закоммичен (§14.3)');
  }
  return found;
}

/**
 * Сид на экране — восемь hex в верхнем регистре (§12.6, §14.2).
 *
 * Запись беззнаковая: `masterSeed` — целое Int32 (§17.3), старший бит в нём поднимается на каждом
 * втором сиде, и знак минус на экране означал бы сид, которого игрок не сможет ни повторить, ни
 * передать челлендж-строкой `antigen://seed/<hex>`. Ведущие нули дописываются по той же причине:
 * челлендж читает восемь знаков.
 *
 * @param seed сид забега
 */
function seedHex(seed: number): string {
  return (seed >>> 0).toString(SEED_RADIX).toUpperCase().padStart(SEED_DIGITS, '0');
}
