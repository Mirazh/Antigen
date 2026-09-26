/**
 * Фоновый Worker ткани «Препарата» (D288; ART, раздел 2.6): растр 1× и чёткий растр K× считаются
 * здесь, а не в главном потоке — счёт полей ткани на 768×512 занимает секунды, и кадр игры не должен
 * их ждать. Worker ядра остаётся ядром: этот — отдельный и про ядро не знает.
 *
 * Протокол:
 * - `{ id, kind: 'base', input, colors, seed }` → `{ id, kind: 'base', pixels, region, sdL, sdD, sdWalk }`:
 *   растр 1× и поля, по которым главный поток дорисует волокна;
 * - `{ id, kind: 'k', K }` → `{ id, kind: 'k', K, pixels }`: растр K× по уже посчитанным полям.
 */
import type { TissueColors, TissueFields, TissueInput } from './tissue';
import { paintTissueK, shadeTissue, tissueFields } from './tissue';

type Request =
  | { id: number; kind: 'base'; input: TissueInput; colors: TissueColors; seed: number }
  | { id: number; kind: 'k'; K: number };

let fields: TissueFields | null = null;
let colors: TissueColors | null = null;
let seed = 0;

self.onmessage = (e: MessageEvent<Request>): void => {
  const req = e.data;
  if (req.kind === 'base') {
    fields = tissueFields(req.input, req.seed);
    colors = req.colors;
    seed = req.seed;
    const { pixels, region } = shadeTissue(fields, colors, seed);
    const sdL = fields.sdL.slice();
    const sdD = fields.sdD.slice();
    const sdWalk = fields.sdWalk.slice();
    const sdL0 = fields.sdL0.slice();
    (self as unknown as Worker).postMessage(
      { id: req.id, kind: 'base', pixels, region, sdL, sdD, sdWalk, sdL0, rs: fields.rs },
      [pixels.buffer, region.buffer, sdL.buffer, sdD.buffer, sdWalk.buffer, sdL0.buffer],
    );
    return;
  }
  if (fields === null || colors === null) return;
  const pixels = paintTissueK(fields, colors, seed, req.K);
  (self as unknown as Worker).postMessage({ id: req.id, kind: 'k', K: req.K, pixels }, [pixels.buffer]);
};
