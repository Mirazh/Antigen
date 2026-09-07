/**
 * Единственная публичная поверхность `@antigen/core` (GDD §17.1).
 *
 * Каждая следующая задача фазы 0 дописывает сюда реэкспорт своего модуля:
 * grid, flowfield, sim, genome, evolve, compose, explain, rng, hash, replay, worker-protocol.
 */

// hash — T-0.1.3. `hashState`, `hashWaveEnd` (день 2) и `hashLayout` (день 9) добавятся сюда же.
export { FNV_OFFSET, FNV_PRIME, FNV_OFFSET_B, fnv1a32Str, fnv1a32Words, hash64lite } from './hash/fnv';
