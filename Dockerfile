# PM Ready: website + API in one container.
# Build:  docker build -t pm-ready .
# Run:    docker run -p 4000:4000 --env-file backend/.env -e HOST=0.0.0.0 pm-ready
# Hosting platforms (Render, Railway, Fly.io, a VPS…) build this file directly; set the variables from backend/.env.example there.
FROM node:22-alpine
WORKDIR /app
COPY backend/package.json backend/package-lock.json backend/
RUN cd backend && npm ci --omit=dev && npm cache clean --force
COPY . .
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 TRUST_PROXY=1 COOKIE_SECURE=true
EXPOSE 4000
USER node
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1
CMD ["node", "backend/src/server.js"]
