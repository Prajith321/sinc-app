export interface BirthDateParts {
  day: string;
  month: string;
  year: string;
}

export const MINIMUM_AGE = 18;

const isoDate = (year: number, month: number, day: number): string =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** 'YYYY-MM-DD', or null when a part is missing or there is no such day. */
export const toBirthDate = ({ day, month, year }: BirthDateParts): string | null => {
  if (!day || !month || !year) return null;
  const [y, m, d] = [Number(year), Number(month), Number(day)];
  const date = new Date(y, m - 1, d);
  return date.getMonth() === m - 1 && date.getDate() === d ? isoDate(y, m, d) : null;
};

export const birthDateProblem = (parts: BirthDateParts, today = new Date()): string => {
  if (!parts.day || !parts.month || !parts.year) return 'Enter your date of birth';
  const birthDate = toBirthDate(parts);
  if (!birthDate) return 'That date does not exist. Check the day and month';
  const latest = isoDate(today.getFullYear() - MINIMUM_AGE, today.getMonth() + 1, today.getDate());
  return birthDate <= latest ? '' : `You must be ${MINIMUM_AGE} or older to join SINC`;
};
