# Short names for the web and desktop application commands. The package.json
# scripts they call stay the source of truth (dsh-style thin wrapper).
.DEFAULT_GOAL := help
.PHONY := help build web desktop dev-web dev-desktop

YARN ?= yarn
ARGS ?=

help:
	@echo "Infinia — targets (package.json scripts are the source of truth):"
	@echo "  make build      $(YARN) run build           build every workspace member (topological)"
	@echo "  make web        $(YARN) run start:web      serve the built web artifacts (vite preview)"
	@echo "  make desktop    $(YARN) run start:desktop  launch the built desktop artifacts (--skip-build)"
	@echo "  make dev-web    $(YARN) run dev:web        Vite dev server (browser flow, proxies /api)"
	@echo "  make dev-desktop $(YARN) run dev:desktop   launch the desktop shell in dev"
	@echo "ARGS='--port 3081' forwards options to the launched application"

build:
	$(YARN) run build $(ARGS)

web:
	$(YARN) run start:web $(ARGS)

desktop:
	$(YARN) run start:desktop $(ARGS)

dev-web:
	$(YARN) run dev:web $(ARGS)

dev-desktop:
	$(YARN) run dev:desktop $(ARGS)
