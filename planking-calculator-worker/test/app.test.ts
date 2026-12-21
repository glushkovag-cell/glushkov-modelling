import { describe, expect, it } from 'vitest';

import { handleRequest } from '../src/http/app';
import { computePlanks } from '../../src/lib/planking/compute.ts';
import { DEFAULTS, PLANKING_ALGORITHM_VERSION } from '../../src/lib/planking/constants.ts';
import { toCsv } from '../../src/lib/planking/csv.ts';
import { buildPreset, serializePreset } from '../../src/lib/planking/preset.ts';
import { exampleState, toInput } from '../../src/lib/planking/state.ts';
import type { PlankingInput } from '../../src/lib/planking/types.ts';

const API = 'https://planking.example.test';

function get(path: string, headers: Record<string, string> = {}): Request {
  return new Request(`${API}${path}`, { headers });
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${API}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function json(response: Response): Promise<any> {
  return response.json();
}

/** Пример страницы при первом открытии: 11 шпангоутов, рейка 5 мм. */
const exampleInput = (): PlankingInput => toInput(exampleState());

/** Корпус с введённой длиной, вставками у кормы и узкой рейкой у носа. */
const detailedInput: PlankingInput = {
  frameCount: 8,
  plankWidth: 5,
  midshipIndex: 4,
  measurements: [
    { index: 1, length: 20 },
    { index: 4, length: 96 },
    { index: 6, length: 103 },
    { index: 8, length: 80 },
  ],
  spacings: [null, 30, null, null, null, null, 25],
  hullLength: 200,
  stemToFirst: 10,
  lastToStern: 5,
  constants: { minWidth: 2 },
};

describe('planking API', () => {
  it('health сообщает версии контракта и алгоритма', async () => {
    const response = await handleRequest(get('/api/planking/v1/health'));
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({
      ok: true,
      apiVersion: '1',
      algorithmVersion: PLANKING_ALGORITHM_VERSION,
    });
  });

  it('meta отдаёт константы ядра, пределы, коды сообщений и рабочий пример', async () => {
    const response = await handleRequest(get('/api/planking/v1/meta'));
    expect(response.status).toBe(200);
    const meta = await json(response);
    expect(meta.constants.defaults).toEqual({ ...DEFAULTS });
    expect(meta.limits).toMatchObject({ minFrames: 3, maxFrames: 60 });
    expect(meta.exampleInput).toEqual(JSON.parse(JSON.stringify(exampleInput())));
    expect(meta.examplePreset.schemaVersion).toBe(2);
    expect(meta.examplePreset.generatedAt).toBeUndefined();
    expect(Object.keys(meta.issueCodes)).toContain('stealer_required');
    expect(meta.constants.kHSample.ships).toHaveLength(5);

    const calc = await json(await handleRequest(post('/api/planking/v1/calculate', { input: meta.exampleInput })));
    expect(calc.ok).toBe(true);
  });

  it('calculate по input совпадает с ядром бит в бит', async () => {
    for (const input of [exampleInput(), detailedInput]) {
      const response = await handleRequest(post('/api/planking/v1/calculate', { input }));
      expect(response.status).toBe(200);
      const data = await json(response);
      const expected = JSON.parse(JSON.stringify(computePlanks({ ...input, constants: { ...DEFAULTS, ...input.constants } })));
      expect(data.result).toEqual(expected);
      expect(data.ok).toBe(expected.ok);
      expect(data.source).toBe('input');
      expect(data.algorithmVersion).toBe(PLANKING_ALGORITHM_VERSION);
    }
  });

  it('таблица округлена как на странице, итог перечисляет советы', async () => {
    const data = await json(await handleRequest(post('/api/planking/v1/calculate', { input: detailedInput })));
    const result = computePlanks(detailedInput);
    expect(data.table.columns).toEqual([
      'frame', 'spacingMm', 'spacingSource', 'xMm', 'girthMm', 'source', 'widthMm', 'taperMm', 'notes',
    ]);
    expect(data.table.rows).toHaveLength(8);
    const [frame, spacing, spacingSource, x, girth, source, width, taper] = data.table.rows[1];
    const f = result.frames[1]!;
    expect(frame).toBe(2);
    expect(spacing).toBe(30);
    expect(spacingSource).toBe('entered');
    expect(x).toBe(Number(f.x.toFixed(1)));
    expect(girth).toBe(Number(f.length.toFixed(1)));
    expect(source).toBe('interpolated');
    expect(width).toBe(Number(f.width.toFixed(2)));
    expect(taper).toBe(Number(f.taper.toFixed(2)));
    expect(data.table.rows[7][1]).toBeNull();

    expect(data.summary.plankCount).toBe(result.plankCount);
    expect(data.summary.hullLengthSource).toBe('entered');
    expect(data.summary.measuredFrames).toEqual([1, 4, 6, 8]);
    expect(data.summary.stealerFrames.map((s: { frame: number }) => s.frame)).toContain(6);
    expect(data.summary.dropPlankFrames.map((s: { frame: number }) => s.frame)).toContain(1);
    const stealerRow = data.table.rows.find((row: unknown[]) => row[0] === 6);
    expect(stealerRow[8]).toMatch(/stealer/);
  });

  it('preset — объект и текст — даёт тот же расчёт, что и форма', async () => {
    const state = exampleState();
    const expected = JSON.parse(JSON.stringify(computePlanks(toInput(state))));
    for (const preset of [buildPreset(state), serializePreset(buildPreset(state))]) {
      const data = await json(await handleRequest(post('/api/planking/v1/calculate', { preset })));
      expect(data.source).toBe('preset');
      expect(data.result).toEqual(expected);
      expect(data.preset.frames).toEqual([
        { index: 1, length: 62 },
        { index: 6, length: 88 },
        { index: 11, length: 70 },
      ]);
    }
  });

  it('settings поправляют пресет', async () => {
    const data = await json(
      await handleRequest(
        post('/api/planking/v1/calculate', {
          preset: buildPreset(exampleState()),
          settings: { plankWidth: 4, hullLength: 300, constants: { minWidth: 3 } },
        }),
      ),
    );
    expect(data.input.plankWidth).toBe(4);
    expect(data.summary.plankCount).toBe(22);
    expect(data.summary.hullLengthSource).toBe('entered');
    expect(data.input.constants.minWidth).toBe(3);
    expect(data.preset.plankWidth).toBe(4);
  });

  it('csv со страницы читается обратно без закрепления расчётных значений', async () => {
    const state = exampleState();
    const original = computePlanks(toInput(state));
    const csv = toCsv(original);
    const data = await json(
      await handleRequest(
        post('/api/planking/v1/calculate', { csv, settings: { plankWidth: 5, midshipIndex: 6 } }),
      ),
    );
    expect(data.source).toBe('csv');
    expect(data.summary.measuredFrames).toEqual([1, 6, 11]);
    expect(data.result).toEqual(JSON.parse(JSON.stringify(original)));
    expect(data.importNotes.join(' ')).toMatch(/interpolated girth/);
  });

  it('csv без заголовка с запятой как десятичным разделителем', async () => {
    const data = await json(
      await handleRequest(
        post('/api/planking/v1/calculate', {
          csv: '1;40,5\n3;60\n5;45\n',
          settings: { plankWidth: 4, midshipIndex: 3 },
        }),
      ),
    );
    expect(data.ok).toBe(true);
    expect(data.input.frameCount).toBe(5);
    expect(data.input.measurements[0]).toEqual({ index: 1, length: 40.5 });
  });

  it('include csv возвращает ведомость страницы', async () => {
    const data = await json(
      await handleRequest(post('/api/planking/v1/calculate', { input: exampleInput(), include: ['csv'] })),
    );
    expect(data.csv).toBe(toCsv(computePlanks(exampleInput())));
  });

  it('доменные ошибки возвращаются в issues, а не HTTP-ошибкой', async () => {
    const input = { ...exampleInput(), measurements: [{ index: 1, length: 62 }] };
    const response = await handleRequest(post('/api/planking/v1/calculate', { input }));
    expect(response.status).toBe(200);
    const data = await json(response);
    expect(data.ok).toBe(false);
    expect(data.issues.map((i: { code: string }) => i.code)).toContain('anchor_missing');
    expect(data.table.rows).toEqual([]);
    expect(data.csv).toBeUndefined();
  });

  it('нужен ровно один источник данных', async () => {
    for (const body of [{}, { input: exampleInput(), preset: buildPreset(exampleState()) }]) {
      const response = await handleRequest(post('/api/planking/v1/calculate', body));
      expect(response.status).toBe(422);
      expect((await json(response)).error.code).toBe('INVALID_PARAMS');
    }
    const withSettings = await handleRequest(
      post('/api/planking/v1/calculate', { input: exampleInput(), settings: { plankWidth: 3 } }),
    );
    expect((await json(withSettings)).error.fields).toEqual(['settings']);
  });

  it('форма input проверяется до расчёта', async () => {
    const response = await handleRequest(
      post('/api/planking/v1/calculate', {
        input: { frameCount: '11', plankWidth: 5, midshipIndex: 6, measurements: [{ index: 1 }] },
      }),
    );
    expect(response.status).toBe(422);
    const data = await json(response);
    expect(data.error.fields).toEqual(['input.frameCount', 'input.measurements[0]']);
  });

  it('больше 60 шпангоутов — ошибка лимита', async () => {
    const response = await handleRequest(
      post('/api/planking/v1/calculate', { input: { ...exampleInput(), frameCount: 61 } }),
    );
    expect(response.status).toBe(422);
    expect((await json(response)).error.fields).toEqual(['input.frameCount']);
  });

  it('ошибки пресета и CSV приходят с путями и строками', async () => {
    const preset = await handleRequest(
      post('/api/planking/v1/calculate', {
        preset: { schemaVersion: 2, frameCount: 11, frames: [{ index: 1, length: -1 }] },
      }),
    );
    expect(preset.status).toBe(422);
    const presetError = (await json(preset)).error;
    expect(presetError.code).toBe('INVALID_PRESET');
    expect(presetError.fields).toEqual(['preset.frames[0].length']);
    expect(presetError.details[0].path).toBe('frames[0].length');

    const foreign = await json(await handleRequest(post('/api/planking/v1/calculate', { preset: { tool: 'rigging' } })));
    expect(foreign.error.code).toBe('INVALID_PRESET');

    const csv = await handleRequest(post('/api/planking/v1/calculate', { csv: 'Frame,Girth\n1,abc\n' }));
    expect(csv.status).toBe(422);
    const csvError = (await json(csv)).error;
    expect(csvError.code).toBe('INVALID_CSV');
    expect(csvError.details[0].row).toBe(2);
  });

  it('template отдаёт SVG 1:1 в миллиметрах', async () => {
    const response = await handleRequest(post('/api/planking/v1/template', { input: detailedInput }));
    expect(response.status).toBe(200);
    const data = await json(response);
    expect(data.axis).toBe('keel');
    expect(data.templateLengthMm).toBeCloseTo(215, 9);
    expect(data.surfaceFactor).toBe(1);
    expect(data.stationsMm).toHaveLength(8);
    expect(data.svg).toMatch(/^<svg[^>]*width="[\d.]+mm"/);
    expect(data.svg).toContain('100 mm control ruler');
  });

  it('template по развёртке длиннее, чем вдоль киля', async () => {
    const data = await json(
      await handleRequest(post('/api/planking/v1/template', { input: detailedInput, axis: 'surface' })),
    );
    expect(data.axis).toBe('surface');
    expect(data.surfaceFactor).toBeGreaterThan(1);
    expect(data.templateLengthMm).toBeGreaterThan(data.keelLengthMm);
  });

  it('template без корректного расчёта — 422 с сообщениями ядра', async () => {
    const response = await handleRequest(
      post('/api/planking/v1/template', { input: { ...exampleInput(), plankWidth: 0 } }),
    );
    expect(response.status).toBe(422);
    const data = await json(response);
    expect(data.error.code).toBe('PLANKING_INVALID');
    expect(data.error.fields).toEqual(['plankWidth']);
    expect(data.error.details[0].code).toBe('plank_width_invalid');

    const axis = await handleRequest(post('/api/planking/v1/template', { input: exampleInput(), axis: 'deck' }));
    expect((await json(axis)).error.fields).toEqual(['axis']);
  });

  it('транспортные ошибки', async () => {
    expect((await handleRequest(post('/api/planking/v1/calculate', '{'))).status).toBe(400);
    expect((await handleRequest(post('/api/planking/v1/calculate', ''))).status).toBe(400);
    const big = await handleRequest(
      post('/api/planking/v1/calculate', { csv: 'x'.repeat(70 * 1024) }),
    );
    expect(big.status).toBe(413);
    const method = await handleRequest(get('/api/planking/v1/calculate'));
    expect(method.status).toBe(405);
    expect(method.headers.get('allow')).toBe('POST');
    expect((await handleRequest(get('/api/planking/v1/unknown'))).status).toBe(404);
  });

  it('CORS: preflight и заголовки для сайта', async () => {
    const preflight = await handleRequest(
      new Request(`${API}/api/planking/v1/calculate`, {
        method: 'OPTIONS',
        headers: { origin: 'https://www.glushkov-modelling.com' },
      }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://www.glushkov-modelling.com');

    const foreign = await handleRequest(get('/api/planking/v1/health', { origin: 'https://evil.example' }));
    expect(foreign.headers.get('access-control-allow-origin')).toBeNull();
  });
});
