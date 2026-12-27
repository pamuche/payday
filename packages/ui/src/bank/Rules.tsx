import { useDeferredValue, useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { bankApi, type Account, type BankRuleContent, type BankRuleDto, type ConfigChangeDto, type TaxCode } from "../api/client";
import { AccountPicker } from "../booking/AccountPicker";
import { KINDS_FOR } from "../booking/format";
import { ChangeTable, SaveActions } from "../components/SaveFlow";
import { Button, Notice, Panel } from "../components/ui";
import { useHasVat } from "../vat";
import { emptyRule, formToRule, hasCondition, ruleToForm, type RuleForm } from "./ruleForm";
import { INPUT, ProblemNotice, TxTable, useLang } from "./shared";

// Rules (E1 to E4): which Gegenkonto a bank transaction gets. Checked from top to bottom, the first match counts.

export interface RuleStart {
  form: RuleForm;
  /** Set when a stored rule is changed. */
  existing?: BankRuleDto;
}

const useRefresh = (companyId: string) => {
  const qc = useQueryClient();
  return () => Promise.all(["bank-rules", "bank-proposals"].map((k) => qc.invalidateQueries({ queryKey: [k, companyId] })));
};

function describe(t: TFunction, r: BankRuleContent, lang: "de" | "en"): string {
  const f = ruleToForm(r, lang);
  const any = (l: string[] | undefined) => (l ?? []).map((x) => `„${x}“`).join(` ${t("bank.rules.or")} `);
  return [
    r.when.direction && t(`bank.rules.${r.when.direction}`),
    r.when.name && `${t("bank.col.name")}: ${any(r.when.name)}`,
    r.when.purpose && `${t("bank.col.purpose")}: ${any(r.when.purpose)}`,
    r.when.iban && `IBAN ${r.when.iban}`,
    f.min && t("bank.rules.from", { amount: f.min }),
    f.max && t("bank.rules.to", { amount: f.max }),
    r.when.bank && `${t("bank.account")}: ${r.when.bank}`,
  ].filter(Boolean).join(" · ");
}

export function RuleList({ companyId, rules, accounts, onOpen, onMessage }: { companyId: string; rules: BankRuleDto[]; accounts: Account[]; onOpen: (s: RuleStart) => void; onMessage: (m: string | undefined) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const api = bankApi(companyId);
  const refresh = useRefresh(companyId);
  const [confirm, setConfirm] = useState<string>();
  const order = useMutation({ mutationFn: (ids: string[]) => api.orderRules(ids), onSettled: refresh });
  const remove = useMutation({
    mutationFn: (r: BankRuleDto) => api.deleteRule(r.id).then(() => r),
    onSuccess: (r) => onMessage(t("bank.rules.deleted", { name: r.rule.name })),
    onSettled: async () => {
      setConfirm(undefined);
      await refresh();
    },
  });
  const move = (i: number, by: -1 | 1) => {
    const ids = rules.map((r) => r.id);
    [ids[i], ids[i + by]] = [ids[i + by]!, ids[i]!];
    order.mutate(ids);
  };
  return (
    <Panel title={t("bank.rules.title")} actions={<Button data-testid="rule-new" onClick={() => onOpen({ form: emptyRule() })}>{t("bank.rules.new")}</Button>}>
      <p className="mb-3 text-xs text-muted">{t("bank.rules.hint")}</p>
      <ProblemNotice error={order.error ?? remove.error} />
      {rules.length === 0 ? (
        <p className="text-sm text-muted">{t("bank.rules.none")}</p>
      ) : (
        <ol data-testid="rule-list" className="flex flex-col divide-y divide-border">
          {rules.map((r, i) => {
            const account = accounts.find((a) => a.number === r.rule.then.account);
            return (
              <li key={r.id} data-testid="rule-row" className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="min-w-56 flex-1">
                  <span className="font-medium">{r.rule.name}</span> → {r.rule.then.account} {account?.name}
                  {r.rule.then.interest_account && ` · ${t("bank.rules.interest")}: ${r.rule.then.interest_account} ${accounts.find((a) => a.number === r.rule.then.interest_account)?.name ?? ""}`}
                  {r.rule.then.tax_code && ` · ${r.rule.then.tax_code}`}
                  <span className="block break-words text-xs text-muted">{describe(t, r.rule, lang)} · {t("bank.rules.hits", { n: r.hits })}</span>
                </span>
                <Button variant="ghost" data-testid="rule-up" aria-label={t("bank.rules.up", { name: r.rule.name })} disabled={i === 0 || order.isPending} onClick={() => move(i, -1)}>↑</Button>
                <Button variant="ghost" data-testid="rule-down" aria-label={t("bank.rules.down", { name: r.rule.name })} disabled={i === rules.length - 1 || order.isPending} onClick={() => move(i, 1)}>↓</Button>
                <Button variant="ghost" data-testid="rule-edit" onClick={() => onOpen({ form: ruleToForm(r.rule, lang), existing: r })}>{t("bank.config.edit")}</Button>
                {confirm === r.id ? (
                  <Button variant="danger" data-testid="rule-confirm-delete" onClick={() => remove.mutate(r)}>{t("bank.config.confirmDelete")}</Button>
                ) : (
                  <Button variant="ghost" data-testid="rule-delete" onClick={() => setConfirm(r.id)}>{t("bank.config.delete")}</Button>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm text-muted">
      {label}
      {children}
    </label>
  );
}

export function RuleEditor({ companyId, banks, accounts, taxCodes, start, onSaved, onCancel }: {
  companyId: string;
  banks: { id: string; label: string }[];
  accounts: Account[];
  taxCodes: TaxCode[];
  start: RuleStart;
  onSaved: (name: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const vat = useHasVat();
  const api = bankApi(companyId);
  const refresh = useRefresh(companyId);
  const { existing } = start;
  const box = useRef<HTMLDivElement>(null);
  // opened from a list further down
  useEffect(() => {
    void box.current?.scrollIntoView({ block: "center" }); // a promise in newer browsers, not a cleanup
  }, []);
  const [form, setForm] = useState(start.form);
  const [changes, setChanges] = useState<ConfigChangeDto[]>();
  const set = (patch: Partial<RuleForm>) => {
    setForm((o) => ({ ...o, ...patch }));
    setChanges(undefined);
  };
  const rule = formToRule(form, lang);
  // which transactions it catches doesn't depend on name, account or text
  const probe = useDeferredValue(JSON.stringify({ name: "-", when: rule.when, then: { account: "-", ...(form.interest ? { interest_account: form.interest } : {}) } }));
  const trial = useQuery({
    queryKey: ["bank-proposals", companyId, "try", existing?.id, probe],
    queryFn: () => api.tryRule(JSON.parse(probe) as BankRuleContent, existing?.id),
    enabled: hasCondition(form),
    retry: false,
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: async (preview: boolean): Promise<ConfigChangeDto[] | undefined> => {
      if (!existing) return void (await api.createRule(rule));
      const r = await api.updateRule(existing.id, rule, existing.version, preview);
      return preview ? r.changes : undefined;
    },
    onSuccess: async (c) => {
      if (c) return setChanges(c);
      await refresh();
      onSaved(rule.name);
    },
  });
  const account = accounts.find((a) => a.number === form.account);
  const kinds: readonly string[] = form.direction ? KINDS_FOR[form.direction] : [...KINDS_FOR.in, ...KINDS_FOR.out];
  const input = (k: "name" | "iban" | "min" | "max" | "text", hint?: string) => (
    <input data-testid={`rule-${k}`} className={INPUT} value={form[k]} placeholder={hint} {...(k === "min" || k === "max" ? { inputMode: "decimal" as const } : {})} onChange={(e) => set({ [k]: e.target.value })} />
  );
  const area = (k: "names" | "purposes") => (
    <textarea data-testid={`rule-${k}`} rows={2} className={`${INPUT} py-1.5`} value={form[k]} onChange={(e) => set({ [k]: e.target.value })} />
  );
  const grid = "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3";
  return (
    <Panel title={existing ? t("bank.rules.editTitle", { name: existing.rule.name }) : t("bank.rules.newTitle")}>
      <div ref={box} data-testid="rule-editor" className="flex flex-col gap-4">
        <div className={grid}><Field label={t("bank.rules.name")}>{input("name")}</Field></div>
        <fieldset>
          <legend className="mb-2 font-semibold">{t("bank.rules.when")}</legend>
          <div className={grid}>
            <Field label={t("bank.rules.nameContains")}>{area("names")}</Field>
            <Field label={t("bank.rules.purposeContains")}>{area("purposes")}</Field>
            <Field label={t("bank.rules.iban")}>{input("iban")}</Field>
            <Field label={t("bank.rules.direction")}>
              <select data-testid="rule-direction" className={INPUT} value={form.direction} onChange={(e) => set({ direction: e.target.value as RuleForm["direction"] })}>
                <option value="">{t("bank.rules.both")}</option>
                <option value="in">{t("bank.rules.in")}</option>
                <option value="out">{t("bank.rules.out")}</option>
              </select>
            </Field>
            <Field label={t("bank.rules.min")}>{input("min")}</Field>
            <Field label={t("bank.rules.max")}>{input("max")}</Field>
            {banks.length > 1 && (
              <Field label={t("bank.account")}>
                <select data-testid="rule-bank" className={INPUT} value={form.bank} onChange={(e) => set({ bank: e.target.value })}>
                  <option value="">{t("bank.allAccounts")}</option>
                  {banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                </select>
              </Field>
            )}
          </div>
          <p className="mt-2 text-xs text-muted">{t("bank.rules.whenHint")}</p>
        </fieldset>
        <fieldset>
          <legend className="mb-2 font-semibold">{t("bank.rules.then")}</legend>
          <div className={grid}>
            <AccountPicker label={t("bank.rules.account")} accounts={accounts} value={form.account} onChange={(a) => set({ account: a, tax: "auto" })} testId="rule-account" />
            {vat && account && !account.auto && (
              <Field label={t("book.tax")}>
                <select data-testid="rule-tax" className={INPUT} value={form.tax} onChange={(e) => set({ tax: e.target.value })}>
                  <option value="auto">{t("book.noTax")}</option>
                  {form.tax === "none" && <option value="none">{t("book.noTax")}</option>}
                  {taxCodes.filter((c) => kinds.includes(c.kind)).map((c) => <option key={c.id} value={c.id}>{c.id}</option>)}
                </select>
              </Field>
            )}
            <AccountPicker label={t("bank.rules.interestAccount")} accounts={accounts} value={form.interest} onChange={(a) => set({ interest: a })} testId="rule-interest" />
            <Field label={t("bank.rules.text")}>{input("text", t("bank.rules.textHint"))}</Field>
          </div>
          <p className="mt-2 text-xs text-muted">{t("bank.rules.interestHint")}</p>
        </fieldset>
        <ProblemNotice error={hasCondition(form) ? trial.error : undefined} />
        {hasCondition(form) && trial.data && (
          <div data-testid="rule-trial" className="flex flex-col gap-2">
            <p className="text-sm">
              {t("bank.rules.trial", { n: trial.data.count })}
              {trial.data.earlier > 0 && ` ${t("bank.rules.earlier", { n: trial.data.earlier })}`}
              {trial.data.unsplit > 0 && ` ${t("bank.rules.unsplit", { n: trial.data.unsplit })}`}
            </p>
            {trial.data.count > 0 && (
              <details>
                <summary className="cursor-pointer text-sm text-muted">{t("bank.rules.show")}</summary>
                <TxTable testId="rule-trial-table" rows={trial.data.transactions.map((tx) => ({ key: tx.id, tx, status: "" }))} />
              </details>
            )}
          </div>
        )}
        {changes && (changes.length > 0 ? <ChangeTable testId="rule-changes" changes={changes} /> : <Notice>{t("bank.config.noChanges")}</Notice>)}
        <ProblemNotice error={save.error} />
        <SaveActions
          prefix="rule"
          ready={!!changes?.length}
          busy={save.isPending || !hasCondition(form) || !form.account || !form.name.trim()}
          onCheck={existing ? () => save.mutate(true) : undefined}
          onSave={() => save.mutate(false)}
          onCancel={onCancel}
        />
      </div>
    </Panel>
  );
}
