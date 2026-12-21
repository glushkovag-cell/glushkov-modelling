/**
 * Паритет MCP с калькулятором сайта /tools/planking-calculator.
 *
 * Сайт строит вход ядра в src/lib/planking/state.ts (toInput); MCP — в
 * src/lib/planking-input.ts (buildPlankingRequest) из аргументов инструмента.
 * Тест строит вход обоими способами и сравнивает результат общего ядра
 * (src/lib/planking/compute.ts — тот же код, что в Worker'е). Тест живёт вне
 * src/, чтобы tsc сборки MCP не тянул файлы сайта.
 */

import { describe, expect, it } from "vitest";

import { exampleState, toInput, type PlankingFormState } from "../../src/lib/planking/state.ts";
import { computePlanks } from "../../src/lib/planking/compute.ts";
import { DEFAULTS } from "../../src/lib/planking/constants.ts";
import type { PlankingInput } from "../../src/lib/planking/types.ts";

import { buildPlankingRequest, toolArgumentsFromInput } from "../src/lib/planking-input.js";

function viaMcp(state: PlankingFormState): PlankingInput {
  const args = toolArgumentsFromInput(toInput(state));
  const body = buildPlankingRequest({ ...args, constants: { ...state.constants } });
  return body.input as unknown as PlankingInput;
}

function states(): Array<[string, PlankingFormState]> {
  const example = exampleState();
  const spaced = exampleState();
  spaced.spacings[2] = 21;
  spaced.spacings[7] = 18.5;
  spaced.hullLength = 200;
  spaced.stemToFirst = 0;
  spaced.lastToStern = 6;
  const dense: PlankingFormState = {
    frameCount: 7,
    plankWidth: 3,
    midshipIndex: 4,
    hullLength: null,
    stemToFirst: null,
    lastToStern: null,
    lengths: [40, 52, 60, 64, 61, 50, 30],
    spacings: [12, 12, 12, 12, 12, 12],
    constants: { ...DEFAULTS, minWidth: 1.5 },
  };
  return [
    ["page example", example],
    ["manual spacings and gaps", spaced],
    ["all frames measured, all spacings given", dense],
  ];
}

describe("planking MCP ↔ site parity", () => {
  for (const [name, state] of states()) {
    it(`${name}: same core input and result`, () => {
      const site = toInput(state);
      const mcp = viaMcp(state);
      expect(mcp).toEqual(site);
      expect(computePlanks(mcp)).toEqual(computePlanks(site));
    });
  }
});
