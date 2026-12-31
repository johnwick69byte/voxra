/**
 * Chat timestamps are UTC. Older servers send them without an offset, which
 * JavaScript would read as local time, so add the "Z" when it is missing.
 * Fractions are cut to milliseconds because not every engine accepts more.
 */
export function parseServerTime(value?: string | null): Date | null {
  if (!value) return null;
  let text = value.trim().replace(/(\.\d{3})\d+/, "$1");
  if (/T/.test(text) && !/(Z|[+-]\d{2}:?\d{2})$/i.test(text)) text += "Z";
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

function daysAgo(date: Date, now: Date) {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((start(now) - start(date)) / 86400000);
}

export function formatClock(date: Date | null) {
  return date ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
}

export function formatDay(date: Date, now = new Date()) {
  const days = daysAgo(date, now);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return date.toLocaleDateString([], { weekday: "long" });
  return date.toLocaleDateString([], {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** Clock for today, otherwise the day. Used in the chat list. */
export function formatWhen(value?: string | null) {
  const date = parseServerTime(value);
  if (!date) return "";
  const day = formatDay(date);
  return day === "Today" ? formatClock(date) : day;
}

/** "Today, 4:12 PM". For records, where the time always matters. */
export function formatWhenFull(value?: string | null) {
  const date = parseServerTime(value);
  return date ? `${formatDay(date)}, ${formatClock(date)}` : "";
}
