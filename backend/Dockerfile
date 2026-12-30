# Base runtime
FROM python:3.12-slim

# Fast, clean Python and default Cloud Run port
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8080

# Minimal OS deps
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Non-root user
# Render needs this ~/.ssh to allow SSH and scp, which restoring a backup uses
RUN useradd -m appuser \
 && install -d -m 700 -o appuser -g appuser /home/appuser/.ssh
WORKDIR /app

# Install the exact versions in uv.lock, on this image's Python
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /bin/uv
ENV UV_PYTHON_DOWNLOADS=never \
    UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    PATH="/app/.venv/bin:$PATH"
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --locked --no-dev

# Copy application code, owned by appuser (the read-only .venv can stay root-owned)
COPY --chown=appuser:appuser . .
RUN chown appuser:appuser /app

# PORT
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:8080/health || exit 1

# Drop privileges
USER appuser

# Single worker: in-memory football API cache and SQLite RLock are process-local.
# Scaling to multiple workers requires migrating to a shared cache (Redis) first.
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]