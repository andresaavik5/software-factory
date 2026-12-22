# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# Workbench sandbox image, typescript profile (SEC-004, A-38, ARCH-2). Runs untrusted managed-app
# code under `bin/vaiva sandbox` (rootless, read-only root, no capabilities, no network except the
# proxied install phase). Node and npm only: no git, no credentials, non-root user.
# PLACEHOLDER DIGEST: no registry access when this was written. CI (.github/workflows/ci.yml,
# job images) refuses to tag a release while a placeholder remains; Renovate keeps it current.
FROM node:26-trixie-slim@sha256:0000000000000000000000000000000000000000000000000000000000000000
RUN rm -rf /var/lib/apt/lists/* /usr/local/lib/node_modules/corepack /usr/local/bin/corepack
ENV NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false NPM_CONFIG_AUDIT=false NPM_CONFIG_CACHE=/tmp/.npm
USER node
WORKDIR /work
