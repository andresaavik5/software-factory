# syntax=docker/dockerfile:1
# Pin both images by digest (Renovate maintains it): image:tag@sha256:...
# Keep the Node major in sync with the current LTS and the distroless tag.
FROM node:26-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM gcr.io/distroless/nodejs26-debian13:nonroot
WORKDIR /app
COPY --from=build --chown=nonroot:nonroot /app/node_modules ./node_modules
COPY --from=build --chown=nonroot:nonroot /app/dist ./dist
COPY --from=build --chown=nonroot:nonroot /app/package.json ./
USER nonroot
ENV NODE_ENV=production
EXPOSE 8080
CMD ["dist/src/server.js"]
# Run with: --read-only --cap-drop=ALL --security-opt=no-new-privileges
