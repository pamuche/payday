# Dev toolbox: all project commands run inside this container.
FROM node:24-bookworm
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
WORKDIR /workspace
