/** NSE RSS pubDate has no time zone and is in IST; servers would otherwise read it as UTC. */
export function parseNseDate(value: string): number {
  const text = value.trim();
  if (!text) return Number.NaN;
  const zoned = /(Z|GMT|UTC|[+-]\d{2}:?\d{2})$/i.test(text);
  return Date.parse(zoned ? text : `${text} GMT+0530`);
}
