/**
 * Типы ядра калькулятора ширины планки обшивки.
 *
 * Все длины — в миллиметрах модели. Ядро не округляет значения: округление
 * выполняет слой представления. Индексы шпангоутов начинаются с 1.
 */

/** Усреднённые константы корпуса. На расчёт реек не влияют. */
export interface PlankingConstants {
    /** Отношение длины корпуса к полуобводу миделя, L / G. */
    kH: number;
    /** Отношение ширины корпуса к полуобводу, B / G. */
    a: number;
    /** Отношение глубины трюма к полуобводу, D / G. */
    b: number;
    /** Минимальная допустимая ширина рейки, мм. Ниже — предложение drop-plank. */
    minWidth: number;
}

export type InterpolationMethod = 'pchip' | 'parabola';

/** Замер длины вдоль шпангоута от киля до верхней линии обшивки. */
export interface FrameMeasurement {
    index: number;
    length: number;
}

/**
 * Расстояния вдоль киля между соседними шпангоутами: элемент j — между
 * шпангоутами j + 1 и j + 2. Число — введено вручную и не пересчитывается;
 * null — расчётное. Отсутствующие элементы считаются расчётными, лишние
 * отбрасываются с сообщением.
 */
export type FrameSpacings = Array<number | null>;

export interface PlankingInput {
    /** Число шпангоутов n, не меньше 3. */
    frameCount: number;
    /** Ширина имеющейся рейки w, мм. */
    plankWidth: number;
    /** Индекс шпангоута-миделя: 1 < m < n. */
    midshipIndex: number;
    /** Замеры. Обязательны первый, последний шпангоуты и мидель. */
    measurements: FrameMeasurement[];
    /** Пусто или все null — равномерная расстановка. */
    spacings?: FrameSpacings;
    /** Расстояние от первого до последнего шпангоута H, мм. Если не задано — оценивается. */
    hullLength?: number | null;
    /**
     * Расстояние вдоль киля от форштевня до первого шпангоута, мм.
     * null/undefined — по умолчанию один равномерный шаг между шпангоутами
     * (если расстояния рассчитываются) или 0, если все они введены.
     * 0 — корпус заканчивается первым шпангоутом.
     */
    stemToFirst?: number | null;
    /**
     * Расстояние от последнего шпангоута до ахтерштевня, мм.
     * null/undefined — 0: корпус заканчивается последним шпангоутом (транец).
     */
    lastToStern?: number | null;
    /** Метод интерполяции; по умолчанию PCHIP. */
    interpolation?: InterpolationMethod;
    /** Переопределение констант; недостающие берутся из DEFAULTS. */
    constants?: Partial<PlankingConstants>;
}

export type IssueSeverity = 'error' | 'warning' | 'info';

export type IssueCode =
    | 'frame_count_invalid'
    | 'plank_width_invalid'
    | 'midship_index_invalid'
    | 'anchor_missing'
    | 'measurement_index_invalid'
    | 'measurement_duplicate'
    | 'measurement_invalid'
    | 'spacing_truncated'
    | 'spacing_invalid'
    | 'spacing_exceeds_hull_length'
    | 'hull_length_estimate_too_short'
    | 'computed_spacing_outlier'
    | 'hull_length_invalid'
    | 'gap_invalid'
    | 'constant_invalid'
    | 'interpolated_nonpositive'
    | 'midship_not_max'
    | 'hull_length_mismatch'
    | 'parabola_fallback'
    | 'hull_length_estimated'
    | 'stealer_required'
    | 'drop_plank_suggested';

export interface PlankingIssue {
    severity: IssueSeverity;
    code: IssueCode;
    message: string;
    /** Поле ввода, к которому относится сообщение. */
    field?: string;
    frameIndex?: number;
}

export type ValueSource = 'measured' | 'interpolated';

/** Оценочное сечение корпуса у шпангоута — только для эскиза борта. */
export interface SectionEstimate {
    /** Полная ширина по палубе, мм. */
    beam: number;
    /** Высота шпангоута от киля до палубы, мм. */
    depth: number;
}

export interface StealerAdvice {
    /** Сколько ширины не закрывают N реек максимальной ширины, мм. */
    excess: number;
    /** Число вставок шириной не больше w. */
    count: number;
}

export interface DropPlankAdvice {
    /** Сколько реек выпустить у этого шпангоута. */
    count: number;
    /** Ширина оставшихся реек после выпуска, мм. */
    widthAfterDrop: number;
}

export interface SpacingResult {
    /** Расстояние между шпангоутами index и index + 1, мм. */
    value: number;
    source: SpacingSource;
}

export type SpacingSource = 'entered' | 'computed';

export interface FrameResult {
    index: number;
    /** Положение вдоль киля от форштевня (или от первого шпангоута), мм. */
    x: number;
    /** Длина вдоль шпангоута L_i, мм. */
    length: number;
    source: ValueSource;
    /** Ширина рейки у шпангоута w_i = L_i / N, мм. */
    width: number;
    /** Сужение с верхней кромки t_i = w − w_i, мм. Отрицательное — нужны stealers. */
    taper: number;
    section: SectionEstimate;
    stealer: StealerAdvice | null;
    dropPlank: DropPlankAdvice | null;
}

/**
 * entered — введена вручную; estimated — оценка k_h · L_mid;
 * spacings — сумма расстояний (все введены или оценка оказалась короче введённых).
 */
export type HullLengthSource = 'entered' | 'spacings' | 'estimated';

export interface PlankingResult {
    ok: boolean;
    issues: PlankingIssue[];
    /** Число реек на борт N = ceil(L_mid / w). 0, если расчёт невозможен. */
    plankCount: number;
    plankWidth: number;
    midshipIndex: number;
    /** Расстояние между первым и последним шпангоутами, мм. */
    hullLength: number;
    hullLengthSource: HullLengthSource;
    /** Расстояние от форштевня до первого шпангоута, мм. */
    stemGap: number;
    /** Расстояние от последнего шпангоута до ахтерштевня, мм. */
    sternGap: number;
    /** Полная длина от форштевня до ахтерштевня, мм. */
    hullExtent: number;
    interpolation: InterpolationMethod;
    constants: PlankingConstants;
    /** n − 1 расстояний между шпангоутами. */
    spacings: SpacingResult[];
    frames: FrameResult[];
}
