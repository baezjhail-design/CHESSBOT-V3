FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production ONLINE_HOST=0.0.0.0 ONLINE_PORT=8090 DATA_DIR=/data PUBLIC_DIR=/app/public
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY public ./public
VOLUME /data
USER node
EXPOSE 8090
CMD ["node", "dist/main.js"]
