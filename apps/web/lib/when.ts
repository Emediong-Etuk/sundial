/** Dates are unix seconds everywhere, because that is what the contract stores. */
export const DAY = 86_400;

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** "Africa/Lagos" to "Lagos time". */
export function zoneLabel(zone: string): string {
  if (zone === "UTC" || zone.startsWith("Etc/")) return "UTC";
  return `${zone.split("/").pop()!.replace(/_/g, " ")} time`;
}

export function formatDate(t: number, zone = "UTC"): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(t * 1000);
}

export function formatShort(t: number, zone = "UTC"): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    day: "numeric",
    month: "short",
  }).format(t * 1000);
}

export function formatTime(t: number, zone = "UTC", seconds = false): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    second: seconds ? "2-digit" : undefined,
    hourCycle: "h23",
  }).format(t * 1000);
}

/** "31 January 2027, 18:00 Lagos time" */
export function formatMoment(t: number, zone = "UTC", seconds = false): string {
  return `${formatDate(t, zone)}, ${formatTime(t, zone, seconds)} ${zoneLabel(zone)}`;
}

/** "3 days 18 hours", with the two largest units that matter. */
export function formatSpan(seconds: number): string {
  const s = Math.abs(Math.round(seconds));
  const parts: [number, string][] = [
    [Math.floor(s / DAY), "day"],
    [Math.floor((s % DAY) / 3600), "hour"],
    [Math.floor((s % 3600) / 60), "minute"],
    [s % 60, "second"],
  ];
  const first = parts.findIndex(([n]) => n > 0);
  if (first < 0) return "0 seconds";
  return parts
    .slice(first, first + 2)
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n} ${unit}${n === 1 ? "" : "s"}`)
    .join(" ");
}

/** Value for a datetime-local input, in the browser's own time zone. */
export function toLocalInput(t: number): string {
  const d = new Date(t * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fromLocalInput(v: string): number | null {
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : Math.floor(t / 1000);
}
