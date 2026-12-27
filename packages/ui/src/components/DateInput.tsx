import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { useTranslation } from "react-i18next";
import { datePlaceholder, formatDateText, parseDateText } from "../dates";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange" | "min" | "max"> & {
  /** ISO date or "". */
  value: string;
  /** Called with an ISO date, or "" when the field is emptied; same shape as an input's change event. */
  onChange: (e: { target: { value: string } }) => void;
  min?: string;
  max?: string;
};

/**
 * Date field in the app language (TT.MM.JJJJ in German, YYYY-MM-DD in English), also accepting ISO.
 * The value stays ISO. The calendar button opens the browser's date picker.
 */
export function DateInput({ value, onChange, min, max, className = "", disabled, ...rest }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [text, setText] = useState(() => formatDateText(value, lang));
  const picker = useRef<HTMLInputElement>(null);

  // follow outside changes (prefill, reset) and a language switch; runs only when value or language change,
  // so text being typed is never overwritten
  const lastLang = useRef(lang);
  useEffect(() => {
    if (lastLang.current !== lang || (parseDateText(text) ?? "") !== value) setText(formatDateText(value, lang));
    lastLang.current = lang;
  }, [value, lang]);

  const invalid = text.trim() !== "" && parseDateText(text) === undefined;
  const wide = /\bw-full\b/.test(className);
  return (
    <span className={`relative ${wide ? "block w-full" : "inline-block"}`}>
      <input
        {...rest}
        type="text"
        inputMode="numeric"
        disabled={disabled}
        placeholder={rest.placeholder ?? datePlaceholder(lang)}
        aria-invalid={rest["aria-invalid"] ?? invalid}
        className={`${className} pr-7 ${invalid ? "border-danger" : ""}`}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value.trim() === "") onChange({ target: { value: "" } });
          else {
            const d = parseDateText(e.target.value);
            if (d) onChange({ target: { value: d } });
          }
        }}
        onBlur={(e) => {
          const d = parseDateText(text);
          if (d) setText(formatDateText(d, lang));
          rest.onBlur?.(e);
        }}
      />
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        aria-hidden="true"
        title={t("common.calendar")}
        className="absolute right-1 top-1/2 -translate-y-1/2 px-1 text-muted hover:text-text disabled:opacity-40"
        onClick={() => {
          const p = picker.current;
          if (!p) return;
          p.value = value;
          try {
            p.showPicker();
          } catch {
            p.focus();
          }
        }}
      >
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="2" y="3" width="12" height="11" rx="1" />
          <path d="M2 6h12M5 1.5v3M11 1.5v3" />
        </svg>
      </button>
      <input
        ref={picker}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 right-0 h-0 w-0 opacity-0"
        min={min}
        max={max}
        onChange={(e) => {
          if (!e.target.value) return;
          setText(formatDateText(e.target.value, lang));
          onChange({ target: { value: e.target.value } });
        }}
      />
    </span>
  );
}
