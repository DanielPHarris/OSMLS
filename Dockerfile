FROM node:22-slim
WORKDIR /app
# pg_dump and pg_restore of the database's major version, for `pnpm backup` and
# `pnpm restore`. Debian's own packages are older, so they come from the
# PostgreSQL project's repository.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && install -d /usr/share/postgresql-common/pgdg \
  && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
  && . /etc/os-release \
  && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends postgresql-client-17 \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
# Settings come from the environment. Commands look for this file, and say so when it is missing.
RUN touch .env
# The installation's own settings are not here yet, and are not used. Without some, the
# build complains of a missing secret, which would alarm whoever has just set theirs.
RUN BETTER_AUTH_SECRET=for-the-build-only-and-never-kept-in-the-image BETTER_AUTH_URL=http://localhost:3000 pnpm build
EXPOSE 3000
# Apply migrations, then serve. Nothing is added: demonstration data is loaded only
# where it is asked for, as docker-compose.demo.yml does.
CMD ["sh", "-c", "pnpm db:migrate && pnpm start"]
