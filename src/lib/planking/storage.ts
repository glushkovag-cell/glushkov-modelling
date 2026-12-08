/**
 * Сохранение рабочего состояния калькулятора в localStorage.
 *
 * Хранится тот же JSON-пресет, что и в файле: измеренные шпангоуты,
 * введённые расстояния, ширина рейки, мидель, длина корпуса, метод
 * интерполяции и константы. Расчётные значения восстанавливаются ядром.
 *
 * Хранилище передаётся параметром, чтобы модуль можно было проверить без
 * браузера. Ошибки доступа (приватный режим, переполнение) не ломают
 * калькулятор: сохранение просто не выполняется.
 */

import { buildPreset, parsePresetJson, serializePreset } from './preset.ts';
import type { PrintAxis } from './print.ts';
import type { PlankingFormState } from './state.ts';

export const PLANKING_STORAGE_KEY = 'planking-calculator-state-v1';

/** Режим оси шаблона 1:1 хранится отдельно: это настройка печати, не расчёт. */
export const PRINT_AXIS_KEY = 'planking-calculator-print-axis-v1';

export interface PlankingStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

export interface SavedSession {
    state: PlankingFormState;
    /** ISO-время сохранения или пустая строка, если его не было в файле. */
    savedAt: string;
}

/** localStorage браузера; null, если доступ к нему запрещён. */
export function browserStorage(): PlankingStorage | null {
    try {
        const storage = globalThis.localStorage;
        if (!storage) return null;
        const probe = `${PLANKING_STORAGE_KEY}-probe`;
        storage.setItem(probe, '1');
        storage.removeItem(probe);
        return storage;
    } catch {
        return null;
    }
}

export function loadSavedSession(storage: PlankingStorage | null): SavedSession | null {
    if (!storage) return null;
    let raw: string | null;
    try {
        raw = storage.getItem(PLANKING_STORAGE_KEY);
    } catch {
        return null;
    }
    if (!raw) return null;
    const parsed = parsePresetJson(raw);
    if (!parsed.ok) return null;
    return { state: parsed.state, savedAt: parsed.preset.generatedAt };
}

/** Сохраняет состояние. Возвращает время сохранения или null при ошибке. */
export function saveSession(storage: PlankingStorage | null, state: PlankingFormState): string | null {
    if (!storage) return null;
    const preset = buildPreset(state);
    try {
        storage.setItem(PLANKING_STORAGE_KEY, serializePreset(preset));
    } catch {
        return null;
    }
    return preset.generatedAt;
}

export function loadPrintAxis(storage: PlankingStorage | null): PrintAxis {
    if (!storage) return 'keel';
    try {
        return storage.getItem(PRINT_AXIS_KEY) === 'surface' ? 'surface' : 'keel';
    } catch {
        return 'keel';
    }
}

export function savePrintAxis(storage: PlankingStorage | null, axis: PrintAxis): void {
    if (!storage) return;
    try {
        storage.setItem(PRINT_AXIS_KEY, axis);
    } catch {
        // Хранилище недоступно — режим останется в памяти до перезагрузки.
    }
}

export function clearSavedSession(storage: PlankingStorage | null): void {
    if (!storage) return;
    try {
        storage.removeItem(PLANKING_STORAGE_KEY);
    } catch {
        // Хранилище недоступно — очищать нечего.
    }
}
