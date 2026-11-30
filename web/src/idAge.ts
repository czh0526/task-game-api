/** Whole years from a Chinese ID number, as of today in Asia/Shanghai. */

export interface CalendarDay {
  year: number;
  month: number;
  day: number;
}

export function shanghaiToday(now: Date = new Date()): CalendarDay {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: pick("year"), month: pick("month"), day: pick("day") };
}

function validDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Birth date inside a 15- or 18-digit ID. 15-digit years are 19YY. */
export function birthFromID(idNumber: string): CalendarDay | null {
  const id = idNumber.trim().toUpperCase();
  let year: number;
  let month: number;
  let day: number;
  if (/^\d{17}[\dX]$/.test(id)) {
    year = Number(id.slice(6, 10));
    month = Number(id.slice(10, 12));
    day = Number(id.slice(12, 14));
  } else if (/^\d{15}$/.test(id)) {
    year = 1900 + Number(id.slice(6, 8));
    month = Number(id.slice(8, 10));
    day = Number(id.slice(10, 12));
  } else {
    return null;
  }
  if (!validDate(year, month, day)) return null;
  return { year, month, day };
}

/**
 * Whole years as of Asia/Shanghai today.
 * Returns null when the ID is empty or the birth date cannot be parsed, and when the birthday is still in the future.
 */
export function ageFromID(idNumber: string, now: Date = new Date()): number | null {
  const birth = birthFromID(idNumber);
  if (!birth) return null;
  const today = shanghaiToday(now);
  let years = today.year - birth.year;
  if (today.month < birth.month || (today.month === birth.month && today.day < birth.day)) years -= 1;
  if (years < 0) return null;
  return years;
}

export function ageLabel(age: number | null | undefined): string {
  if (age == null || age <= 0) return "";
  return `${age} 岁`;
}
