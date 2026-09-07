/**
 * Единственная публичная поверхность `@antigen/core` (GDD §17.1).
 *
 * Каждая следующая задача фазы 0 дописывает сюда реэкспорт своего модуля:
 * grid, flowfield, sim, genome, evolve, compose, explain, rng, hash, replay, worker-protocol.
 */

// hash — T-0.1.3. `hashState`, `hashWaveEnd` (день 2) и `hashLayout` (день 9) добавятся сюда же.
export { FNV_OFFSET, FNV_PRIME, FNV_OFFSET_B, fnv1a32Str, fnv1a32Words, hash64lite } from './hash/fnv';

// rng — T-0.1.4. `weightedPick` допишет T-0.3.5 в тот же `rng/helpers`.
export type { Rng } from './rng/sfc32';
export { Sfc32, splitmix32, stream } from './rng/sfc32';
export { pickDistinct, signedPermille } from './rng/helpers';
