// Dates in the app language. Values stay ISO (YYYY-MM-DD); only the text in the field changes.

const valid = (y: number, m: number, d: number): boolean => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const iso = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Text typed into a date field → ISO date, or undefined. Accepts ISO in every language, and D.M.YY(YY) and D.M.YYYY. */
export function parseDateText(text: string): string | undefined {
  const s = text.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return valid(y, mo, d) ? iso(y, mo, d) : undefined;
  }
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/.exec(s);
  if (m) {
    const [d, mo] = [Number(m[1]), Number(m[2])];
    const y = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return valid(y, mo, d) ? iso(y, mo, d) : undefined;
  }
  return undefined;
}

/** ISO date → text in the app language: 15.01.2026 (de), 2026-01-15 (en). */
export function formatDateText(value: string, lang: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return value;
  return lang === "en" ? value : `${m[3]}.${m[2]}.${m[1]}`;
}

export const datePlaceholder = (lang: string) => (lang === "en" ? "YYYY-MM-DD" : "TT.MM.JJJJ");
