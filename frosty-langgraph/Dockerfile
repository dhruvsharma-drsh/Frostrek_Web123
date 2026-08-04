# --- Base Stage ---
FROM mcr.microsoft.com/playwright/python:v1.44.0-jammy AS base
WORKDIR /app

RUN apt-get update && \
    apt-get install -y libpq-dev gcc && \
    rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Install Playwright's Chromium browser + its OS dependencies.
# Without this step the Playwright fallback in scraper_worker.py
# always throws "executable not found" and scrapes 0 JS-rendered content.
RUN playwright install chromium

# --- Development Stage ---
FROM base AS development
ENV ENVIRONMENT=development
COPY . .
EXPOSE 8001
CMD ["uvicorn", "bot_api:app", "--host", "0.0.0.0", "--port", "8001", "--reload"]

# --- Production Stage ---
FROM base AS production
ENV ENVIRONMENT=production
COPY . .

RUN useradd -m appuser && chown -R appuser:appuser /app
USER appuser

EXPOSE 8001
CMD ["uvicorn", "bot_api:app", "--host", "0.0.0.0", "--port", "8001", "--workers", "2"]
