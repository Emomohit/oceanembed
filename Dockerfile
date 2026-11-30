# Stage 1: Build the React + Vite frontend bundle
FROM node:22-bookworm-slim AS frontend-builder

WORKDIR /build
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
RUN npm run build

# Stage 2: Lightweight Python FastAPI + CPU PyTorch runtime (Render / Docker)
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=7860 \
    HOME=/home/user \
    OCEANEMBED_DATA_DIR=/home/user/app/data

RUN useradd -m -u 1000 user

WORKDIR /home/user/app

# Install CPU-only PyTorch first to avoid ~2.5 GB CUDA download, then remaining deps
COPY requirements.txt ./
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu && \
    pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu -r requirements.txt

# Copy backend code, precomputed processed datasets, trained weights, and built frontend
COPY --chown=user:user backend ./backend
COPY --chown=user:user data/processed ./data/processed
COPY --chown=user:user --from=frontend-builder /build/dist ./dist

# Ensure /home/user/app/data is writable for optional runtime uploads/exports
RUN mkdir -p /home/user/app/data/processed && chown -R user:user /home/user/app/data

USER user

EXPOSE 7860

CMD ["sh", "-c", "uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
