/**
 * Форматирование чисел калькулятора для таблицы и итоговой строки.
 * Длины и положения — 0,1 мм, ширины и сужения — 0,01 мм.
 */

function trim(value: number, digits: number): string {
    if (!Number.isFinite(value)) return '—';
    const fixed = value.toFixed(digits);
    // −0.00 → 0.00
    return /^-0\.?0*$/.test(fixed) ? fixed.slice(1) : fixed;
}

export function formatLength(value: number): string {
    return trim(value, 1);
}

export function formatWidth(value: number): string {
    return trim(value, 2);
}

/** Значение для поля ввода: без лишних нулей, точка как разделитель. */
export function formatInputValue(value: number | null): string {
    if (value === null || !Number.isFinite(value)) return '';
    return String(Number(value.toFixed(3)));
}
