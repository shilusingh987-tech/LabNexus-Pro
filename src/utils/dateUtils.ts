/**
 * Safely normalizes dates coming from Firestore, local storage, or form state.
 * Supports Firestore Timestamp, Date, ISO/date strings, and numeric timestamps.
 * Returns null for missing or invalid values instead of throwing.
 */
export function toSafeDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value : null;
  }

  if (typeof value === 'object' && value !== null) {
    const timestamp = value as {
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
    };

    if (typeof timestamp.toDate === 'function') {
      try {
        const converted = timestamp.toDate();
        if (converted instanceof Date && Number.isFinite(converted.getTime())) {
          return converted;
        }
      } catch {
        // Fall through to seconds-based timestamp parsing.
      }
    }

    const seconds =
      typeof timestamp.seconds === 'number'
        ? timestamp.seconds
        : timestamp._seconds;

    if (typeof seconds === 'number' && Number.isFinite(seconds)) {
      const converted = new Date(seconds * 1000);
      return Number.isFinite(converted.getTime()) ? converted : null;
    }
  }

  if (typeof value === 'string' || typeof value === 'number') {
    if (typeof value === 'string' && value.trim() === '') return null;
    const converted = new Date(value);
    return Number.isFinite(converted.getTime()) ? converted : null;
  }

  return null;
}

/** Returns a UTC YYYY-MM-DD value suitable for an HTML date input. */
export function toSafeDateInputValue(value: unknown): string {
  return toSafeDate(value)?.toISOString().slice(0, 10) ?? '';
}

/** Returns a UTC YYYY-MM value suitable for month-based filtering. */
export function toSafeMonthInputValue(value: unknown): string {
  return toSafeDate(value)?.toISOString().slice(0, 7) ?? '';
}
