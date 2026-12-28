/** The standard menu: every screen, fixed (C19). The personal menu is arranged by the user. */
export const NAV = [
  { to: "/", key: "dashboard" },
  { to: "/book", key: "book" },
  { to: "/bank", key: "bank" },
  { to: "/documents", key: "documents" },
  { to: "/journal", key: "journal" },
  { to: "/accounts", key: "accounts" },
  { to: "/trial-balance", key: "trialBalance" },
  { to: "/partners", key: "partners" },
  { to: "/settings", key: "settings" },
] as const;
