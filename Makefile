# PayDay commands. Everything runs in Docker (compose.dev.yml); the host needs only Docker, git and make.
# `make` or `make help` lists the targets.

DC   := docker compose -f compose.dev.yml
RUN  := $(DC) run --rm dev
E2E  := $(DC) --profile e2e

.DEFAULT_GOAL := help
.PHONY: help up up-full down logs install shell test test-file typecheck lint format check e2e e2e-reset e2e-test fixtures fixtures-reset skr04 db-shell build prod-up clean-modules

help: ## list the targets
	@grep -hE '^[a-z0-9-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "} {printf "  \033[1m%-14s\033[0m %s\n", $$1, $$2}'

## --- app ---
up: ## start the app (UI http://localhost:5173, API :3000); Ctrl+C stops
	$(DC) up
up-full: ## start with Nextcloud (:8080) and Mailpit (:8025)
	$(DC) --profile full up
down: ## stop all dev containers
	$(DC) --profile full --profile e2e down
logs: ## follow the server log
	$(DC) logs -f server

## --- setup ---
install: ## install dependencies (after changing package.json or switching branches)
	$(RUN) pnpm install
skr04: ## install the SKR04 chart into kontenrahmen/ (git-ignored, DATEV names)
	$(RUN) pnpm data:skr04
fixtures: ## load fixture companies into the dev database; one only: make fixtures NAME=monat-gmbh; again as a copy: NEW=1
	$(RUN) pnpm fixtures:load $(if $(NEW),--new) $(NAME)
fixtures-reset: ## delete ALL data of the dev database and load all fixtures again (asks first; YES=1 doesn't)
	$(RUN) pnpm fixtures:load --reset $(if $(YES),--yes)
shell: ## a shell in the dev toolbox container
	$(RUN) sh
db-shell: ## psql on the dev database
	$(DC) exec postgres psql -U payday payday
clean-modules: ## remove node_modules (fixes "Cannot find module" after switching branches); then make up
	$(DC) --profile full --profile e2e down
	rm -rf node_modules packages/*/node_modules

## --- checks ---
typecheck: ## TypeScript
	$(RUN) pnpm typecheck
lint: ## ESLint incl. money and import guards
	$(RUN) pnpm lint
test: ## unit, property and database tests (SQLite + Postgres)
	$(RUN) pnpm test
test-file: ## one test file: make test-file F=tests/ledger/batch.test.ts
	$(RUN) pnpm vitest run $(F)
format: ## prettier --write
	$(RUN) pnpm format
check: typecheck lint test ## typecheck + lint + tests (run before every commit)
e2e: e2e-reset e2e-test ## browser tests on a fresh SQLite database (dev data untouched)
e2e-reset: ## restart the browser-test server with an empty database
	$(E2E) up -d --force-recreate e2e-server e2e-ui
	sleep 15
e2e-test: ## run the browser tests (one file: make e2e-test F=chart)
	$(E2E) run --rm e2e npx playwright test $(F)

## --- production-like ---
build: ## build the production server image locally
	docker build -f docker/server.Dockerfile -t payday-server:local .
prod-up: ## web version with Caddy (needs .env, see .env.example)
	docker compose up -d --build
