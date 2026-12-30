SHELL := /bin/bash
BACKEND_DEV_ENV ?= BRACKET_AUTO_SYNC_RESULTS=false
BACKEND_DEV_CMD = cd backend && $(BACKEND_DEV_ENV) uv run python app.py

.PHONY: dev dev-clean dev-reset dev-backend dev-frontend clean-frontend-cache reset-frontend free-dev-ports smoke-local lint format typecheck test

free-dev-ports:
	@for port in 3000 8000; do \
		pids=$$(lsof -ti tcp:$$port 2>/dev/null || true); \
		if [ -n "$$pids" ]; then \
			echo "Freeing port $$port: $$pids"; \
			kill $$pids 2>/dev/null || true; \
			sleep 1; \
			remaining=$$(lsof -ti tcp:$$port 2>/dev/null || true); \
			if [ -n "$$remaining" ]; then \
				echo "Force killing port $$port: $$remaining"; \
				kill -9 $$remaining 2>/dev/null || true; \
			fi; \
		fi; \
	done

dev-backend:
	$(BACKEND_DEV_CMD)

dev-frontend:
	cd frontend && npm run dev

dev:
	@set -m; \
	($(BACKEND_DEV_CMD)) & BACKEND_PID=$$!; \
	(cd frontend && npm run dev:clean) & FRONTEND_PID=$$!; \
	trap "kill $$BACKEND_PID $$FRONTEND_PID 2>/dev/null" EXIT INT TERM; \
	wait

dev-clean:
	@set -m; \
	($(BACKEND_DEV_CMD)) & BACKEND_PID=$$!; \
	(cd frontend && npm run dev:clean) & FRONTEND_PID=$$!; \
	trap "kill $$BACKEND_PID $$FRONTEND_PID 2>/dev/null" EXIT INT TERM; \
	wait

dev-reset: free-dev-ports
	@$(MAKE) dev-clean

smoke-local:
	@set -e; \
	echo "Checking backend health..."; \
	curl -fsS http://localhost:8000/health >/dev/null || { echo "Backend health check failed"; exit 1; }; \
	echo "Checking bracket config..."; \
	curl -fsS "http://localhost:8000/api/bracket/config?tournament_slug=wc-2026" >/dev/null || { echo "Bracket config check failed"; exit 1; }; \
	echo "Checking frontend routes..."; \
	curl -fsS http://localhost:3000/bracket >/dev/null || { echo "Frontend /bracket failed"; exit 1; }; \
	curl -fsS http://localhost:3000/standings >/dev/null || { echo "Frontend /standings failed"; exit 1; }; \
	curl -fsS http://localhost:3000/news >/dev/null || { echo "Frontend /news failed"; exit 1; }; \
	echo "Local smoke checks passed."

clean-frontend-cache:
	cd frontend && node -e "const fs=require('fs');try{fs.rmSync('.next',{recursive:true,force:true,maxRetries:8,retryDelay:120});}catch(e){console.warn('warn: .next cleanup issue:',e.message)}"

reset-frontend:
	rm -rf frontend/.next frontend/node_modules frontend/package-lock.json
	cd frontend && npm install

lint:
	cd frontend && npm run lint
	cd backend && uv run ruff check .

format:
	cd frontend && npm run format
	cd backend && uv run ruff format .

typecheck:
	cd frontend && npm run typecheck
	cd backend && uv run mypy

test:
	cd frontend && npm test
	uv run --project backend python -m pytest backend/tests
