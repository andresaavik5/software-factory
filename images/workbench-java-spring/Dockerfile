# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# Workbench sandbox image, java-spring profile (SEC-004, A-38, ARCH-2). Runs `./mvnw` builds and
# tests of managed apps inside `bin/vaiva sandbox`. Temurin JDK only: no git, non-root user.
# PLACEHOLDER DIGEST: see images/workbench-typescript/Dockerfile.
FROM eclipse-temurin:21-jdk-noble@sha256:0000000000000000000000000000000000000000000000000000000000000000
RUN groupadd -r -g 10001 vaiva && useradd -r -u 10001 -g vaiva -d /tmp vaiva && rm -rf /var/lib/apt/lists/*
ENV MAVEN_OPTS="-Dmaven.repo.local=/tmp/.m2" HOME=/tmp
USER 10001
WORKDIR /work
