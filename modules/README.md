# Modules

Switchable feature modules (Anlagen, Verträge, later Direktkredite, Mietverwaltung, Nebenkosten).
See docs/PLAN.md section 3.11. A module:

- lives in `modules/<id>/` with its own `package.json`, `src/`, `test/` and fixtures
- writes bookings only through the core posting API and uses the core document, rules and contact services
- never imports another package's internals or the database driver (enforced by ESLint)
