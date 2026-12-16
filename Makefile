# Shortcuts for the Docker Compose stack. Run `make` or `make help`.
# No make on Windows? Every target is a single docker compose command; see
# "Without make" in README.md.

COMPOSE      ?= docker compose
PROD_COMPOSE ?= $(COMPOSE) -f compose.yaml -f compose.prod.yaml

# Extra arguments, e.g.  make artisan ARGS="route:list"
ARGS    ?=
# Limit logs/restart to one service, e.g.  make logs SERVICE=queue
SERVICE ?=

.DEFAULT_GOAL := help

.PHONY: help up down build restart ps shell artisan composer npm vite \
        migrate fresh test logs prod-build prod-up prod-down prod-migrate prod-logs

help: ## List the available targets
	@grep -E '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*## "}; {printf "  %-14s %s\n", $$1, $$2}'

## ---------------------------------------------------------------- development

up: ## Start the development stack in the background
	$(COMPOSE) up -d

down: ## Stop and remove the containers (data volumes are kept)
	$(COMPOSE) down

build: ## Rebuild the PHP image, e.g. make build ARGS=--no-cache
	$(COMPOSE) build $(ARGS)

restart: ## Restart all services, or one with SERVICE=name
	$(COMPOSE) restart $(SERVICE)

ps: ## Show container status and health
	$(COMPOSE) ps

shell: ## Open a shell in the app container (as the app user)
	$(COMPOSE) exec app sh

artisan: ## Run artisan, e.g. make artisan ARGS="make:model Post -m"
	$(COMPOSE) exec app php artisan $(ARGS)

composer: ## Run Composer, e.g. make composer ARGS="require laravel/pint --dev"
	$(COMPOSE) exec app composer $(ARGS)

npm: ## Run npm in a throwaway node container, e.g. make npm ARGS="run build"
	$(COMPOSE) run --rm --no-deps node npm $(ARGS)

vite: ## Start the Vite dev server (node service, "vite" profile)
	$(COMPOSE) --profile vite up -d node

migrate: ## Run database migrations
	$(COMPOSE) exec app php artisan migrate

fresh: ## Drop all tables, migrate and seed (development data is lost)
	$(COMPOSE) exec app php artisan migrate:fresh --seed

test: ## Run the test suite, e.g. make test ARGS="--filter=UserTest"
	$(COMPOSE) exec app php artisan test $(ARGS)

logs: ## Follow logs of all services, or one with SERVICE=name
	$(COMPOSE) logs -f --tail=100 $(SERVICE)

## ----------------------------------------------------------------- production

prod-build: ## Build the production images
	$(PROD_COMPOSE) build $(ARGS)

prod-up: ## Start the production stack
	$(PROD_COMPOSE) up -d

prod-down: ## Stop the production stack (volumes are kept)
	$(PROD_COMPOSE) down

prod-migrate: ## Run migrations in production (--force)
	$(PROD_COMPOSE) exec app php artisan migrate --force

prod-logs: ## Follow production logs, or one service with SERVICE=name
	$(PROD_COMPOSE) logs -f --tail=100 $(SERVICE)
