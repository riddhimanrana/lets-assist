// ICU setup is expensive on repeated rows. Retain a small number of formatter
// configurations per style, never the input dates, records or formatted text.
const maxZones = 32;

export function zonedFormatter(
  locale: string,
  options: Omit<Intl.DateTimeFormatOptions, "timeZone">,
) {
  const cache = new Map<string, Intl.DateTimeFormat>();
  return (timeZone: string) => {
    const existing = cache.get(timeZone);
    if (existing) return existing;
    const formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone });
    if (cache.size >= maxZones) cache.delete(cache.keys().next().value!);
    cache.set(timeZone, formatter);
    return formatter;
  };
}
