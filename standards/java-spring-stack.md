# Default stack: Java / Spring Boot (`java-spring` profile)

The Java counterpart of `typescript-stack.md`. Chosen to keep **one framework, one build tool
and a small dependency surface**. Every item in `security-maintainability-baseline.md` is mapped
to a Java practice and an automated check in the checklist at the end. Deviations need an ADR.

| Concern | Default | Why |
|---|---|---|
| Runtime | **Java LTS 21 or 25** (Temurin JDK to build, distroless Java to run) | Long support windows, predictable quarterly CPUs |
| Framework | **Spring Boot** 3.x or later, on a line still in OSS support | One BOM manages Spring, Tomcat, Jackson, JUnit and more |
| Build | **Maven only**, through a checksum-verified Maven Wrapper. Gradle is unsupported | One build tool, one Renovate manager |
| HTTP/UI | Spring MVC + **Thymeleaf**, server-rendered with progressive enhancement. A SPA only via ADR | Few client dependencies, auto-escaping templates |
| Validation | `spring-boot-starter-validation` (Jakarta Bean Validation) on Java records | Boundary schema with no extra library |
| DB | **PostgreSQL** with `JdbcClient`/Spring Data JDBC and **Flyway** SQL migrations. Keep JPA only if the imported app already uses it | No ORM upgrade treadmill |
| Auth | Spring Security + OAuth2 client/resource server for **Entra ID OIDC** | Starters already in the BOM |
| Tests | JUnit Jupiter + Spring Boot test slices; acceptance tests via Failsafe against the shared test DB | Comes with `spring-boot-starter-test` |
| Lint/format | `javac -Xlint:all -Werror` + **Spotless** (google-java-format) `check` | The compiler is the linter; one formatter plugin |
| Container | Multi-stage Dockerfile → `gcr.io/distroless/java{21,25}-debian13:nonroot` pinned by digest | No shell, non-root, same CI path as the TS profile |
| Updates | Renovate (`maven`, `maven-wrapper`, `dockerfile`, `github-actions` managers) | Automated patch flow |

## Versions and end-of-life
- Allowed: Java **21 or 25** (`maven.compiler.release`), and a Spring Boot line that is in OSS
  support on endoflife.date (`spring-boot`, `eclipse-temurin`, `postgresql`) at build time.
  Maven 3.9.x is pinned by the wrapper. Moving to Maven 4 needs an ADR.
- Apps on Spring Boot < 3 or Java < 21 are a `high` finding and must be upgraded (FR-005 AC-5). A
  Boot line that leaves OSS support is the same `high` finding. `RUNBOOK.md` names the next
  Boot/Java target and its date (SMB-MNT-6).
- Major moves (Boot 3→4, Java 21→25, new distroless tag) are planned upgrades, not auto-merges.

## Dependencies
- Use Spring Boot starters and BOM-managed artifacts first. Never put a `<version>` on a
  BOM-managed dependency. The default set, which the project's dependency ADR may cite as a group:
  webmvc (`-web` on Boot 3), thymeleaf, validation, security, oauth2-client and/or
  oauth2-resource-server, jdbc (or data-jpa if inherited), flyway + `flyway-database-postgresql`,
  `org.postgresql:postgresql` (runtime), actuator, and session-jdbc for multiple replicas. Test scope:
  `spring-boot-starter-test`, `spring-security-test`.
- Anything else needs its own ADR entry (SMB-DEP-1): why the JDK/Spring isn't enough, maintainer
  health, and the transitive count from `./mvnw dependency:tree`.
- **Banned without an ADR**: Lombok (use records), H2/HSQLDB/Derby/MySQL/other non-Postgres
  drivers, `spring-boot-devtools`, Testcontainers, Bucket4j, BouncyCastle, Log4j 2, Jasypt, HTTP
  client libraries (OkHttp, Apache HttpClient, Feign), and the SaaS/cloud SDKs listed under FR-005
  AC-6.
- Overriding a BOM version property (for example `<tomcat.version>`) is allowed only to ship a
  security fix before the next Boot patch. Record it as a decision and remove it once Boot catches up.

## Pinning and the build (SMB-DEP-2, SMB-DEP-6, SMB-SUP-1)
- `spring-boot-starter-parent` (or the `spring-boot-dependencies` BOM) is set to an exact version.
  No version ranges, `LATEST`/`RELEASE` or `-SNAPSHOT` anywhere. Maven has no lockfile, so the
  BOM plus the enforcer rules below act as the lock.
- Every plugin has an exact version, either managed by the Boot parent or declared explicitly.
- **maven-enforcer-plugin** runs in `validate` and fails the build on: `requireMavenVersion`,
  `requireJavaVersion` (21 or 25), `requirePluginVersions`, `banDynamicVersions` (covers ranges and
  SNAPSHOTs), `requireReleaseDeps`, `banDuplicatePomDependencyVersions`,
  `bannedDependencies` (the banned list above, scoped to compile and runtime),
  `requireNoRepositories` (only Central or the riigipilv mirror, configured in CI `settings.xml`)
  and `bannedPlugins` (`exec-maven-plugin`, `maven-antrun-plugin`, `frontend-maven-plugin`).
- **Build-time code execution** (the npm `postinstall` equivalent): plugins, `.mvn/extensions.xml`
  and annotation processors run arbitrary code. Only Apache Maven core plugins, the Spring Boot,
  CycloneDX, Spotless and Flyway plugins are allowed without an ADR. No `.mvn/extensions.xml`.
  Annotation processors run only from explicit `annotationProcessorPaths` that the ADR lists.
- **Maven Wrapper**: `.mvn/wrapper/maven-wrapper.properties` pins `distributionUrl` to an exact
  version and sets `distributionSha256Sum`. Use the `only-script` wrapper type, so there is no
  committed jar. If `maven-wrapper.jar` is present, `wrapperSha256Sum` is required too. CI fails if
  either checksum is missing.
- `.mvn/maven.config`: `--batch-mode --no-transfer-progress --strict-checksums`.
- **Reproducible**: set `project.build.outputTimestamp` to a fixed ISO-8601 value.
  `./mvnw -B verify` is the single command that builds from a clean checkout. CI runs
  `./mvnw artifact:check-buildplan` and also builds twice and compares the jar's SHA-256.

## Renovate
Extend the factory's `templates/project/renovate.json` and drop `lockFileMaintenance`, which
doesn't apply to Maven. Group `org.springframework.boot` (parent, BOM and plugin) into one PR.
Patch and minor updates auto-merge on green CI, majors and Java/distroless tag changes need review,
and vulnerability alerts ignore the schedule. Check that wrapper PRs update `distributionSha256Sum`.
If they don't, CI fails, which is acceptable for a non-urgent bump. Unstable versions
(`-M`, `-RC`) are ignored by default, so keep it that way.

## Tests (SMB-MNT-2, SMB-AI-8)
- Unit and slice tests (`@WebMvcTest`, `@DataJdbcTest`/`@DataJpaTest` with
  `@AutoConfigureTestDatabase(replace = NONE)`) run in Surefire. Acceptance tests are `*IT` classes
  in `src/test/java/**/acceptance/`, run by Failsafe with `@SpringBootTest(webEnvironment =
  RANDOM_PORT)`, the JDK `HttpClient` and, for browser flows, Playwright for Java (test scope,
  browsers preinstalled in the worker image, not downloaded at test time).
- **Database**: like the TS profile, tests use the shared Postgres test database from
  `TEST_DATABASE_ADMIN_URL` (read at runtime only, never logged). Each run creates its own uniquely
  named database, runs Flyway, and drops it afterwards. **No Testcontainers or Docker in CI**: the
  pipeline workers are Kubernetes Jobs with no Docker daemon (SEC-004). No H2 in tests either.
- Security tests are mandatory: unauthenticated access is denied, CSRF is enforced, the headers are
  present, actuator endpoints other than health aren't reachable, and the mock IdP is refused
  outside preview.
- The acceptance lock (`.lock` SHA-256 list) is checked in CI exactly as in the TS template.

## Scanning (SMB-DEP-3, SMB-SUP-5)
The same tools as the TS profile, with nothing Java-specific added:
- **SCA**: the CycloneDX Maven plugin (`makeAggregateBom`, version managed by the Boot parent)
  writes `target/bom.json` at `package`. Then `trivy sbom target/bom.json --severity HIGH,CRITICAL
  --exit-code 1`, plus the Trivy image scan for the OS layer and jars. Not OWASP
  dependency-check (it needs an NVD API key, multi-GB data, a slow run and gives CPE false
  positives) and not osv-scanner (it would duplicate Trivy). Workers use a riigipilv mirror of the
  Trivy DB.
- **SAST**: semgrep through the shared factory scan (`tools/security-scan/scan.mjs`, rulesets in
  `scanners.json`, which include `p/java`; never `--config auto`, which needs metrics), plus
  `-Xlint:all -Werror`. SpotBugs/FindSecBugs or Error Prone only via ADR.
- **Secrets**: gitleaks, plus Trivy's secret scanner.

## SBOM, signing, provenance (SMB-SUP-2..4)
CI attests the Maven CycloneDX SBOM, which is the accurate app SBOM, to the image with
`cosign attest --type cyclonedx`, alongside the image SBOM (syft) that the shared CI template
produces. The image is keyless-signed with cosign and gets `actions/attest-build-provenance`
(SLSA L2+), exactly as in `templates/project/.github/workflows/ci.yml`. `actions/setup-java` and
every other action are pinned by SHA. Boot embeds an SBOM in the jar, but the `sbom` actuator
endpoint stays unexposed.

## Container image (SMB-RUN-1)
```dockerfile
FROM eclipse-temurin:21-jdk-noble@sha256:<digest> AS build      # Renovate-maintained digest
WORKDIR /src
COPY .mvn .mvn
COPY mvnw pom.xml ./
RUN ./mvnw -B dependency:go-offline
COPY src src
RUN ./mvnw -B -DskipTests package && \
    java -Djarmode=tools -jar target/app.jar extract --layers --launcher --destination /out

FROM gcr.io/distroless/java21-debian13:nonroot@sha256:<digest>
WORKDIR /app
COPY --from=build --chown=nonroot:nonroot /out/dependencies/ /out/spring-boot-loader/ /out/snapshot-dependencies/ /out/application/ ./
USER nonroot
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-XX:+ExitOnOutOfMemoryError", \
  "-Djava.io.tmpdir=/tmp", "org.springframework.boot.loader.launch.JarLauncher"]
```
Never use `-agentlib:jdwp`, remote JMX or a dev profile in the image. Jib only via ADR, because it
would bypass the shared Docker build and provenance path. The read-only root filesystem needs an
`emptyDir` at `/tmp`, with `server.tomcat.basedir` under `/tmp`.

## Spring Security baseline (SMB-APP-2, SMB-RUN-3, SMB-OWASP-3/5, SMB-AI-3)
- One `SecurityFilterChain`. Explicit `permitAll` only for static assets and the error page, then
  `anyRequest().authenticated()`. Method security (`@PreAuthorize`) for roles mapped from Entra
  groups or app records keyed by `oid`.
- **OIDC**: `issuer-uri: https://login.microsoftonline.com/<tervisekassa-tenant-id>/v2.0`. Never
  `common` or `organizations`. Use the authorization code flow with PKCE (set
  `OAuth2AuthorizationRequestCustomizers.withPkce()` unless the Spring Security version does it by
  default; a test asserts that `code_challenge` is sent). Spring validates the ID token's signature,
  `iss`, `aud`, `exp` and `nonce`. Resource servers also set `jwt.audiences`. Logout invalidates the
  server-side session and uses `OidcClientInitiatedLogoutSuccessHandler`. The client secret comes
  from the secret store. Entra is reached only through the central exception: the JVM ignores
  `HTTPS_PROXY`, so if that exception is a proxy, set `https.proxyHost`/`https.proxyPort` and
  `http.nonProxyHosts`.
- The mock IdP (FR-008 AC-10) is active only under the `preview` profile. Startup fails if the
  mock issuer is configured while `prod` is active.
- **Sessions/cookies**: server-side sessions (Spring Session JDBC when there is more than one
  replica). Keep the default session-fixation protection (`changeSessionId`).
  `server.servlet.session.cookie.{secure: true, http-only: true, same-site: lax}`, name
  `__Host-SESSION`, timeout ≤ 30 min.
- **CSRF** stays on. `csrf.disable()` is allowed only for a cookie-less bearer-token API, with an ADR.
- **Headers**: keep the Spring defaults (nosniff, HSTS, frame DENY, cache-control) and add the CSP
  `default-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors
  'none'` with no `unsafe-inline`/`unsafe-eval`, plus Referrer-Policy and Permissions-Policy.
  Use `server.forward-headers-strategy: native`, trusting only the ingress.
- **Actuator**: `management.server.port: 8081` (not in the Service or Ingress),
  `endpoints.web.exposure.include: health`, `endpoint.health.probes.enabled: true`,
  `show-details: never`. `env`, `heapdump`, `configprops`, `loggers`, `sbom` and `shutdown` are
  never exposed.
- **Errors**: `server.error.include-{stacktrace,message,binding-errors}: never`,
  `include-exception: false`, and a custom error page. A `@ControllerAdvice` returns `ProblemDetail`
  without internals. Exceptions in auth, authorisation or validation deny the action.
- **Input/output**: `@Valid` records at every controller boundary. Never bind entities (mass
  assignment). Thymeleaf `th:text` only. No `th:utext` on user data.
- **Rate limiting** (SMB-APP-5): ingress rate limits on sign-in and expensive paths (platform
  config, no dependency). Per-user app limits use a small stdlib filter. Bucket4j only via ADR.
- **Dangerous APIs** (SMB-APP-3, SMB-AI-6): SQL only with bound parameters (`JdbcClient` named
  params, JPA `:param`). No string-built SQL/JPQL, `Runtime.exec`/`ProcessBuilder`, SpEL on user
  input, `ObjectInputStream`, Jackson default typing, custom `TrustManager`/`HostnameVerifier`,
  `java.util.Random` for tokens (use `SecureRandom`), or non-constant-time secret comparison (use
  `MessageDigest.isEqual`). Crypto uses JCA only. No outbound HTTP client beans except Spring
  Security's OIDC calls.

## Config and secrets (SMB-RUN-2, SMB-AI-2)
`application.yml` holds no secrets, only `${ENV}` placeholders or
`spring.config.import: optional:configtree:/run/secrets/` (files mounted from Kubernetes Secrets
synced from the platform secret store). No credentials in profile files, no Jasypt-encrypted
values, and `.env` is gitignored. `@ConfigurationProperties` + `@Validated`, so a missing value
fails at startup. `spring.jpa.open-in-view: false`.

## Logging (SMB-RUN-4, SMB-OWASP-4)
Logback via `spring-boot-starter-logging` with `logging.structured.format.console: ecs` (Boot 3.4+,
no encoder dependency). Log the Entra `oid` only: never names, emails, tokens, cookies,
`Authorization` headers or request bodies. `spring.mvc.log-request-details: false`. Never DEBUG
or TRACE for `org.springframework.security` in prod. Listeners for `AuthenticationSuccessEvent`,
`AbstractAuthenticationFailureEvent` and `AuthorizationDeniedEvent` write the security events, and
`RUNBOOK.md` documents an alert path for each.

## Database (SMB-APP-3, SMB-RUN-6)
Flyway SQL migrations live in `src/main/resources/db/migration/`. Use two roles: an **owner** role
(DDL), used only by a Flyway init container running the same image with
`--spring.profiles.active=migrate`, which has its own secret, and an **app** role with DML only for
the app container. `spring.jpa.hibernate.ddl-auto: validate` (or none). The JDBC URL uses
`sslmode=verify-full`.

## Kubernetes manifests (FR-008 AC-1, NFR-016)
Image by digest. `automountServiceAccountToken: false`. Pod/container `securityContext`:
`runAsNonRoot`, `runAsUser: 65532`, `readOnlyRootFilesystem`, `allowPrivilegeEscalation: false`,
`capabilities.drop: [ALL]`, `seccompProfile: RuntimeDefault`. `emptyDir` `/tmp` with a `sizeLimit`.
Memory request equals the limit, and CPU is requested. Probes: `startupProbe` and `livenessProbe`
on `/actuator/health/liveness`, `readinessProbe` on `/actuator/health/readiness`, all on port 8081.
`server.shutdown: graceful`, with `terminationGracePeriodSeconds` longer than the shutdown phase.
≥ 2 replicas and a PodDisruptionBudget. A default-deny NetworkPolicy that allows egress only to
DNS, the app's Postgres and, for sign-in apps, the central Entra exception referenced by label
(never defined per app). Ingress only from the ingress controller.

## Project skeleton
```
pom.xml  mvnw  .mvn/maven.config  .mvn/wrapper/maven-wrapper.properties
src/main/java/<pkg>/{domain,web,db,security}/
src/main/resources/{application.yml, db/migration/, templates/, static/, messages_et.properties, messages_en.properties}
src/test/java/<pkg>/acceptance/   written by test-designer and LOCKED for the developer
src/test/java/<pkg>/...           unit and slice tests by the developer
Dockerfile  renovate.json  RUNBOOK.md  .github/workflows/ci.yml
```
There is no Java project template yet, so build it from this file and adapt the shared CI template:
replace the npm steps with `./mvnw -B verify` and the checks below.

## Baseline mapping: reviewer checklist
- [ ] **DEP-1** Dependency ADR (default set cited, each extra justified with its `dependency:tree` count)
- [ ] **DEP-2** Exact Boot parent/BOM and plugin versions, enforcer rules pass, wrapper `distributionSha256Sum` (and `wrapperSha256Sum` if there is a jar), `--strict-checksums`
- [ ] **DEP-3** `trivy sbom target/bom.json` and the Trivy image scan have no HIGH/CRITICAL
- [ ] **DEP-4** Renovate with `maven`/`maven-wrapper`/`dockerfile`/`github-actions`, auto-merge on green, security not scheduled
- [ ] **DEP-5** < 15 direct runtime dependencies (each starter counts as one)
- [ ] **DEP-6** Only allowlisted plugins, no `.mvn/extensions.xml`, `bannedPlugins` enforced, annotation processors listed in the ADR
- [ ] **DEP-7** No dependency without a release in 18 months (check the SBOM against Central dates)
- [ ] **SUP-1** `./mvnw -B verify` from a clean checkout, `outputTimestamp` set, double-build hash matches
- [ ] **SUP-2** CycloneDX Maven SBOM plus the image SBOM, both attested
- [ ] **SUP-3** cosign signature and SLSA provenance on the image digest
- [ ] **SUP-4** Base and build images and actions pinned by digest/SHA
- [ ] **SUP-5** gitleaks and semgrep run on every change
- [ ] **RUN-1** Distroless java nonroot, no shell, read-only root filesystem with `/tmp` `emptyDir`, JVM flags as above
- [ ] **RUN-2** No secrets in `application*.yml`, the image or the repo; configtree/env from the secret store
- [ ] **RUN-3** CSP/HSTS/nosniff/frame-ancestors present, `__Host-` Secure/HttpOnly/SameSite cookie, Postgres TLS `verify-full`
- [ ] **RUN-4** Liveness/readiness probes, ECS JSON logs, no PII or secrets in logs
- [ ] **RUN-5** Default-deny NetworkPolicy exactly per NFR-016, no HTTP client beans
- [ ] **RUN-6** Sessions in Postgres (Spring Session JDBC) or stateless, ≥ 2 replicas
- [ ] **APP-1** `@Valid` records at every boundary, Thymeleaf escaping, no `th:utext` on user data
- [ ] **APP-2** One deny-by-default `SecurityFilterChain`, method security, tests for unauthenticated and wrong-role access
- [ ] **APP-3** Bound parameters only, no exec/SpEL/deserialization of user input (semgrep clean)
- [ ] **APP-4** STRIDE-lite threat model in `.factory/adr/` when personal or health data is involved
- [ ] **APP-5** Ingress rate limits on sign-in and expensive paths, plus app limits where per-user
- [ ] **APP-6** GDPR: minimisation, retention job, access audit log, data only in riigipilv Postgres
- [ ] **OWASP-1** A01–A10 matrix in the security review
- [ ] **OWASP-2** JCA only, `SecureRandom`, no custom TrustManager, keys from the secret store
- [ ] **OWASP-3** Tenant-specific issuer, PKCE asserted, iss/aud/exp/nonce validated, session-fixation protection, timeout, server-side logout
- [ ] **OWASP-4** Auth success/failure and authz-denied event listeners log structured events, with alert paths in `RUNBOOK.md`
- [ ] **OWASP-5** Error properties set to `never`, `ProblemDetail` without internals, fail-closed handlers
- [ ] **OWASP-6** Cloudflare attack-class guides covered, findings marked `confirmed`/`needs_validation`
- [ ] **AI-1** Every `groupId:artifactId` exists on Maven Central with real history and the intended namespace
- [ ] **AI-2** No real-looking credentials in `src/test` or `application-*.yml`
- [ ] **AI-3** No `csrf.disable()`, `permitAll()` on `/**`, `allowedOrigins("*")`, CSP `unsafe-*`, trust-all TLS, or skipped tests/enforcer/scans in the CI verify job (the image stage may skip tests because `verify` already ran them)
- [ ] **AI-4** Authorisation enforced in Java, not just hidden in templates
- [ ] **AI-5** No devtools, H2 console, mock auth outside `preview`, debug endpoints or seeded admin
- [ ] **AI-6** `JwtDecoder` validation (not just parsing), real Spring Security APIs and properties
- [ ] **AI-7** Each flaw class searched across all controllers and repositories
- [ ] **AI-8** No `@Disabled`, empty or assert-free tests, or mock-only tests counted as coverage
- [ ] **MNT-1** `-Xlint:all -Werror`, `spotless:check` in CI, no raw types or unchecked warnings suppressed without a reason
- [ ] **MNT-2** Locked acceptance ITs cover every requirement, unit tests cover the domain
- [ ] **MNT-3** `RUNBOOK.md`: deploy, rollback, secret rotation, urgent patch, Flyway rollback approach
- [ ] **MNT-4** One deployable jar and image
- [ ] **MNT-5** Methods ~≤ 50 lines, packages by domain, no reflection tricks
- [ ] **MNT-6** Java and Boot EOL dates and the next upgrade target in `RUNBOOK.md`
- [ ] **UX-1..4** As in the TS profile; strings in `messages_et/en.properties`, error page actionable
