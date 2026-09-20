/**
 * Общий пролог тестов проекта `game` (T-0.5.1).
 *
 * `IS_REACT_ACT_ENVIRONMENT` объявляет окружение пригодным для `act(...)`: без него React 19
 * печатает «The current testing environment is not configured to support act(...)» в каждом тесте,
 * который что-нибудь рендерит, — а первый такой тест приходит с панелью строительства (T-0.5.7).
 * Флаг ставится здесь, а не в самом тесте: `setupFiles` исполняется до модулей теста.
 *
 * Глобал объявляется вручную: в типах React 19 его нет, а `globalThis` без объявления не принимает
 * присваивание неизвестного свойства.
 */
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

export {};
