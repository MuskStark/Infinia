# Infinia cloud service image (card R10.20): the `infinia cloud serve`
# composition root plus the official website bundle, served from one origin.
#
# Build:  docker build -t infinia/cloud .
# Run:    docker run -v infinia-data:/data -p 24180:24180 infinia/cloud \
#           --origin https://cloud.example.com --mail smtp://user:pass@host:587
# (everything after the image name lands after the ENTRYPOINT's argv, so the
# deployer appends `--origin`, `--mail`, `--releases`, `--trusted-proxies`, …; the
# INFINIA_CLOUD_* environment variables are read as the flags' defaults too).
#
# Node 22 (the repository's runtime), Debian slim. better-sqlite3 ships
# prebuilt binaries for these platforms; the python3/make/g++ toolchain in the
# builder stage is only the fallback for the rare case no prebuild matches, so
# the runtime stage needs no compiler at all.

# --- Stage 1: install and build -------------------------------------------
FROM node:22-bookworm-slim AS build

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

# Yarn 4 comes from the `packageManager` pin through corepack.
RUN corepack enable

WORKDIR /repo

# The whole tree minus the .dockerignore exclusions (no node_modules, no
# built dist, no old-line trees): `yarn install --immutable` needs every
# workspace member's package.json, the builds need their sources.
COPY . .
# The desktop workspaces are members of the same lockfile, so their `electron`
# packages get installed here too; its install script would download the
# Electron binaries (~100 MB per version) that a cloud image never runs.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
RUN corepack yarn install --immutable

# The vendored Cherry UI (@cherrystudio/ui, the ported component library) has
# no dist/ in git — exactly as in CI, it is built first: packages/ui (a
# project reference of the website) reads its build output for types and
# styles, so without this step the website build fails on a clean checkout.
RUN corepack yarn workspace @cherrystudio/ui run build

# The two build outputs the image serves: the CLI + its workspace
# dependencies (`tsc -b` walks the project references: protocol, agent,
# adapters, server, cloud) and the website bundle.
RUN corepack yarn workspace @infinia/v2-website run build \
  && corepack yarn workspace @infinia/v2-infinia run build

# Everything the entry needs from the workspaces, DERIVED from the dependency
# graph (the closure of apps/infinia's workspace dependencies) into one
# directory — see deploy/stage-runtime.mjs for why it is not a hand-kept list.
RUN node deploy/stage-runtime.mjs /runtime

# --- Stage 2: runtime -------------------------------------------------------
FROM node:22-bookworm-slim AS runtime

# Non-root runtime user; /data (the volume) must be writable by it before
# the VOLUME is declared, so a fresh named volume inherits the ownership.
RUN groupadd --system infinia \
  && useradd --system --gid infinia --create-home infinia \
  && mkdir -p /data /app/site \
  && chown -R infinia:infinia /data /app/site

WORKDIR /repo

# Only what the entry needs at runtime: the manifest files, the hoisted
# dependencies (workspace links are relative symlinks into packages/, so the
# staged layout mirrors the build stage's), the workspace packages the entry
# reaches, and the site.
COPY --from=build /repo/package.json /repo/yarn.lock /repo/.yarnrc.yml ./
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /runtime ./
COPY --from=build /repo/packages/website/dist /app/site
# store/official is the single source of the official packages; `cloud seed`
# builds them from here (specs/store R28).
COPY --from=build /repo/store ./store

USER infinia

EXPOSE 24180
VOLUME /data

# `cloud serve` binds the loopback address by default — right on a host, but
# inside a container that address is unreachable through a published port, so
# the image binds every container interface. How much of that reaches the host
# is the run's `-p` (127.0.0.1:24180:24180 for a local test).
ENTRYPOINT ["node", "apps/infinia/dist/main.js", "cloud", "serve", "--host", "0.0.0.0", "--data-dir", "/data", "--web", "/app/site"]
