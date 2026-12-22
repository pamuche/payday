# Dev toolbox: all project commands run inside this container.
FROM node:24-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
WORKDIR /workspace
