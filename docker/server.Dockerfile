# Production image: server + built UI in one container.
FROM node:24-bookworm AS build
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm --filter @payday/ui build \
 && pnpm --filter @payday/server build \
 && mkdir -p /out/migrations \
 && cp -r packages/db/src/migrations/* /out/migrations/ \
 && mkdir -p /out/data \
 && cp -r packages/data/banks packages/data/charts packages/data/layouts packages/data/legal-forms packages/data/size-classes packages/data/tax /out/data/ \
 && pnpm --filter @payday/server deploy --prod --legacy /out/app

FROM node:24-bookworm-slim
ENV NODE_ENV=production PAYDAY_UI_DIR=/app/ui PAYDAY_DATA_DIR=/app/data PAYDAY_CHARTS_DIR=/app/kontenrahmen PAYDAY_DOCUMENTS_DIR=/var/lib/payday/documents PAYDAY_FILES_DIR=/files PORT=3000
WORKDIR /app
COPY --from=build /out/app/node_modules ./node_modules
COPY --from=build /src/packages/server/dist/main.js ./main.js
COPY --from=build /out/migrations ./migrations
COPY --from=build /out/data ./data
COPY --from=build /src/packages/ui/dist ./ui
RUN install -d -o node -g node -m 700 /var/lib/payday/documents
USER node
EXPOSE 3000
HEALTHCHECK CMD node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "main.js"]
