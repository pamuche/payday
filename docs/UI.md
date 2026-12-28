# PayDay screen pattern

Every screen is built from the same parts, so a new screen (M3 inbox, rules, documents …) looks and
works like the existing ones. The parts live in `packages/ui/src/components/`. Colours come only from
theme tokens (a lint rule refuses raw colours).

## Layout

- **Page header** (`PageHeader`): screen name, company as subtitle.
- **Panels** (`Panel`): one per topic. The panel header carries the title on the left and the
  screen's controls on the right, in this order: **search field** (`SearchField`), **period**
  (`PeriodPicker`), **Filter** (`FilterButton`, details open below the header), then **icons**
  (`IconButton`, `IconSelect`: columns, views, "+"). Small actions that belong to the title (e.g.
  the Kontoblatt's ⇄ and ✎) sit right after it and show on mouse-over.
- **Lists of bookings** use `DataTable`: adjustable columns, sorting, hover checkboxes, row icons,
  the drawer from the right (`EntryDrawer`), account lines, a bold sum line (`footer`). From two
  ticked rows the `BatchBar` appears above the table.
- **Panes** (`documents/Panes.tsx`, screen "Dokumente"): parts of one screen side by side, which the
  user moves, resizes and hides; each scrolls on its own, below each other in a narrow window.
- **Settings** (`settings/SettingsLayout.tsx`): sections at the side, one shown at a time; a new setting
  goes into an existing section or gets its own entry there, never a further long page.
- **Wide tables scroll inside their own box** (`overflow-x-auto`), never the whole page.

## Changing stored data: preview → save

`SaveFlow.tsx` is the one way to change settings and master data:

1. **"Änderungen prüfen"** asks the server for a preview (nothing is saved).
2. **`ChangeTable`** lists every change: field, old value (struck through), new value.
3. **"Speichern"** appears only after a successful check; **"Abbrechen"** leaves.
4. **Problems** show as one error notice (`ErrorNotice`) or next to the field they belong to.

The appearance (Einstellungen › Darstellung) is the exception: a choice applies and is saved at once.

Creating something new (no old values) saves directly with the same buttons (`SaveActions` without
`onCheck`). Bookings follow GoBD instead: drafts, posting, Storno, or the drawer's correction.

## States

- **Loading:** "Laden …" in the panel.
- **Empty:** say what is missing and what to do (`EmptyState`, or the table's `empty` text).
- **Errors:** `Notice tone="error"` with the server's message.

## Checklist (every screen)

Checked automatically by [ui-checklist.spec.ts](../tests/e2e/ui-checklist.spec.ts) on every screen,
in light and dark mode, in an 800 px wide window:

- **Language:** all texts from the translation files; no translation keys, no "undefined" or "NaN".
- **Heading:** the screen has a visible heading.
- **Keyboard:** Tab reaches a control; Escape closes drawers, menus and row editing; Enter saves.
- **Narrow window:** the page never scrolls sideways.
- **Dark mode:** the screen works in dark mode.
- **Errors and empty states:** as above.

## Language

- Dates are entered with `DateInput` (TT.MM.JJJJ in German, ISO also accepted; the value stays ISO). No `type="date"` fields.
- Problems from the core are shown with `issueText(t, issue)`: the core sends `code` + `params`; every code needs a German and an English text under `issue.` (checked by packages/ui/test/issues.test.ts).
