# LayoutHero — optional self-host Docker image (AGPL-3.0-only)
# This image is optional. LayoutHero works fully offline/local-first without it.
#
# Build:
#   docker build -t layouthero/web -f docker/Dockerfile .
# Run:
#   docker run -p 8080:80 layouthero/web
# Or with compose:
#   docker compose -f docker/docker-compose.yml up

# --- Stage 1: build the engine (WASM) ---
# Same toolchain as rust-toolchain.toml. Without this stage the editor canvas cannot work.
FROM rust:1.100.1-slim AS engine
WORKDIR /engine
COPY rust-toolchain.toml Cargo.toml Cargo.lock ./
COPY benchmarks/native ./benchmarks/native
RUN rustup target add wasm32-unknown-unknown
RUN cargo build --locked --release -p lh-adapter --target wasm32-unknown-unknown
RUN cargo build --locked --profile encoders -p lh-encode-jpg -p lh-encode-avif --target wasm32-unknown-unknown

# --- Stage 2: build the web app ---
FROM node:22-alpine AS builder
WORKDIR /app
ENV PNPM_HOME=/root/.local/share/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

# Install workspace dependencies (frozen lockfile for reproducibility)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# Copy sources
COPY apps/web ./apps/web
COPY packages ./packages
COPY scripts/fonts ./scripts/fonts

# Install workspace dependencies: the install above only sees the root
# manifest, so workspace node_modules (tsc, vite, ...) are linked here.
RUN pnpm install --frozen-lockfile

COPY --from=engine /engine/target/wasm32-unknown-unknown/release/lh_adapter.wasm ./target/wasm32-unknown-unknown/release/
COPY --from=engine /engine/target/wasm32-unknown-unknown/encoders/*.wasm ./target/wasm32-unknown-unknown/encoders/

# The emoji, Japanese and Korean fonts are not in Git: the script downloads the files whose SHA-256 the sources name, or fails.
RUN node scripts/fonts/fetch-emoji-font.mts

# Build web app
WORKDIR /app/apps/web
RUN pnpm run build

# --- Stage 3: serve with nginx ---
FROM nginx:1.27-alpine
WORKDIR /usr/share/nginx/html

# Remove default nginx static content
RUN rm -rf /usr/share/nginx/html/*

# Copy built web app from builder
COPY --from=builder /app/apps/web/dist ./

# nginx config
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf

# /healthz says the server started. The health check asks for readiness: app, engine and worker.
COPY docker/ready.sh /usr/local/bin/lh-ready
RUN chmod +x /usr/local/bin/lh-ready
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 CMD ["/usr/local/bin/lh-ready"]

EXPOSE 80

# Create healthz file
RUN echo "ok" > /usr/share/nginx/html/healthz

CMD ["nginx", "-g", "daemon off;"]
