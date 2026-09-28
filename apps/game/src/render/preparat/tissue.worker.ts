/**
 * Фоновый Worker ткани «Препарата» (D288; ART, раздел 2.6): растр 1× и чёткий растр K× считаются
 * здесь, а не в главном потоке — счёт полей ткани на 768×512 занимает секунды, и кадр игры не должен
 * их ждать. Worker ядра остаётся ядром: этот — отдельный и про ядро не знает.
 *
 * Протокол:
 * - `{ id, kind: 'base', input, colors, seed, surround }` → `{ id, kind: 'base', pixels, region, sdL,
 *   sdD, sdWalk, sdL0, rs, surround }`: растр 1× и поля, по которым главный поток дорисует волокна.
 *   С `surround` (D322: `input` — расширенная сетка, карта в середине) растр приходит с успокоенной
 *   периферией, а `surround` несёт расстояния до проходимых клеток, низкочастотную копию ткани с тоном
 *   дальней периферии и долю плотной ткани для вуали «Где строить»;
 * - `{ id, kind: 'k', K }` → `{ id, kind: 'k', K, pixels }`: растр K× по уже посчитанным полям, с тем
 *   же успокоением.
 */
import type { CalmGrid } from './surround';
import { calmGrid, calmRaster, denseCover, lowCopy, meanTone, walkDistance } from './surround';
import type { TissueColors, TissueFields, TissueInput } from './tissue';
import { paintTissueK, shadeTissue, tissueFields } from './tissue';

type Request =
  | { id: number; kind: 'base'; input: TissueInput; colors: TissueColors; seed: number; surround?: boolean }
  | { id: number; kind: 'k'; K: number };

let fields: TissueFields | null = null;
let colors: TissueColors | null = null;
let seed = 0;
/** Успокоение периферии для растров K× этой же сетки. */
let calm: { G: CalmGrid; mean: Float32Array } | null = null;

self.onmessage = (e: MessageEvent<Request>): void => {
  const req = e.data;
  if (req.kind === 'base') {
    fields = tissueFields(req.input, req.seed);
    colors = req.colors;
    seed = req.seed;
    calm = null;
    const { pixels, region } = shadeTissue(fields, colors, seed);
    const sdL = fields.sdL.slice();
    const sdD = fields.sdD.slice();
    const sdWalk = fields.sdWalk.slice();
    const sdL0 = fields.sdL0.slice();
    const transfer: Transferable[] = [pixels.buffer, region.buffer, sdL.buffer, sdD.buffer, sdWalk.buffer, sdL0.buffer];
    let surround = null;
    if (req.surround === true) {
      const { W, H } = fields;
      const dist = walkDistance(req.input);
      const G = calmGrid(req.input, dist, seed);
      const mean = meanTone(pixels, W, H);
      calmRaster(pixels, 1, W, H, G, mean);
      calm = { G, mean };
      const low = lowCopy(pixels, W, H, G);
      const veil = denseCover(region, W, H);
      surround = { dist, low: low.rgb, lw: low.lw, lh: low.lh, far: low.far, veil };
      transfer.push(dist.buffer, low.rgb.buffer, veil.buffer);
    }
    (self as unknown as Worker).postMessage(
      { id: req.id, kind: 'base', pixels, region, sdL, sdD, sdWalk, sdL0, rs: fields.rs, surround },
      transfer,
    );
    return;
  }
  if (fields === null || colors === null) return;
  const pixels = paintTissueK(fields, colors, seed, req.K);
  if (calm !== null) calmRaster(pixels, req.K, fields.W, fields.H, calm.G, calm.mean);
  (self as unknown as Worker).postMessage({ id: req.id, kind: 'k', K: req.K, pixels }, [pixels.buffer]);
};
