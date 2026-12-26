FROM node:22-bookworm-slim AS web
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build -- --mode connected

FROM node:22-bookworm-slim
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY backend/src/ ./src/
COPY backend/scripts/ ./scripts/
COPY frontend/src/match.js frontend/src/wicket-alerts.js /app/frontend/src/
COPY --from=web /app/frontend/package.json /app/frontend/package.json
COPY --from=web /app/frontend/dist /app/frontend/dist
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["npm", "start"]
