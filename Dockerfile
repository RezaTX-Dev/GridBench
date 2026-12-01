FROM node:22-bookworm-slim
WORKDIR /app
COPY python/requirements.txt ./python/requirements.txt
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv && rm -rf /var/lib/apt/lists/* \
  && python3 -m venv /opt/opf-venv \
  && /opt/opf-venv/bin/pip install --no-cache-dir torch==2.7.1 --index-url https://download.pytorch.org/whl/cpu \
  && /opt/opf-venv/bin/pip install --no-cache-dir -r python/requirements.txt
ENV PATH="/opt/opf-venv/bin:$PATH"
ENV PYTHON_BIN=python3
RUN corepack enable && corepack prepare pnpm@10.18.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN CI=1 pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000
CMD ["node", "dist/index.js"]
