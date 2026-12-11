import { BUSINESS_CONFIG } from '@/config/business';

/**
 * Formats a UTC Date or ISO string into IST (Asia/Kolkata) for display & scheduling.
 * All DB persistence remains in UTC.
 */
export function formatIST(input: Date | string): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: BUSINESS_CONFIG.timezone,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

/** Returns current hour (0-23) in IST */
export function getISTHour(date: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BUSINESS_CONFIG.timezone,
    hour: 'numeric',
    hour12: false,
  }).formatToParts(date);
  const hourPart = parts.find((p) => p.type === 'hour');
  const h = Number(hourPart?.value ?? '0');
  return h === 24 ? 0 : h;
}

/**
 * Checks if `date` falls inside configured IST business hours (default 9am to 9pm IST).
 */
export function isBusinessHoursIST(date: Date = new Date()): boolean {
  const hour = getISTHour(date);
  return (
    hour >= BUSINESS_CONFIG.businessHoursIST.startHour &&
    hour < BUSINESS_CONFIG.businessHoursIST.endHour
  );
}

/** Returns human-friendly expectation message when outside IST business hours */
export function getOutsideHoursNote(date: Date = new Date()): string | null {
  if (isBusinessHoursIST(date)) return null;
  const hour = getISTHour(date);
  const when = hour < BUSINESS_CONFIG.businessHoursIST.startHour ? 'today at 9:00 AM IST' : 'tomorrow at 9:00 AM IST';
  return `Our formulation specialists operate 9:00 AM – 9:00 PM IST and will reach out ${when}.`;
}
