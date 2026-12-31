# finance-tracker

A finance tracking application with a Java/Spring Boot backend and an Angular frontend. Tracks
expenses, income, budgets, payment method rewards, and savings accounts (deposits, goals, and how
much of each month's profit has not yet been moved into savings).

## Tech Stack

**Backend** (`backend/`)

- **Java** 21
- **Spring Boot** 4.1.1 (`spring-boot-starter-webmvc`)
- **Maven** 3.9.16 (via Maven Wrapper)

**Frontend** (`frontend/`)

- **Angular** 22
- **Node.js** ^22.22.3 || ^24.15.0 || >=26.0.0
- **npm** 10

**Database**

- **PostgreSQL** (runs via [Postgres.app](https://postgresapp.com/))

This app is a Spring Java Maven backend with an Angular frontend. For the latest deployment, go to the latest `release/*` branch.

## Prerequisites

You need Java 21 (JDK), Node.js and Postgres.app installed. Maven and the Angular CLI are bundled per-project (Maven Wrapper for the backend, local `node_modules` for the frontend), so you don't need to install them globally.

If you don't already have these installed, run the setup script for your OS from the `scripts/` folder:

**macOS / Linux:**

```bash
./scripts/setup.sh
```

This installs [SDKMAN](https://sdkman.io/) if it isn't already present and uses it to install Java 21 and Maven 3.9.16, then installs [nvm](https://github.com/nvm-sh/nvm) if it isn't already present and uses it to install the latest LTS release of Node.js.

**Windows (PowerShell):**

```powershell
.\scripts\setup.ps1
```

This uses [winget](https://learn.microsoft.com/windows/package-manager/winget/) to install Eclipse Temurin JDK 21, Maven, and the latest LTS release of Node.js.

**Postgres.app:** install it manually from [postgresapp.com](https://postgresapp.com/) (the setup scripts don't install it) and make sure it's running before starting the backend.

## Database Setup

The PostgreSQL database runs locally via [Postgres.app](https://postgresapp.com/). Its settings are read from a `.env` file in the project root.

1. Create your `.env` file from the example:

   ```bash
   cp .env.example .env
   ```

   On Windows (PowerShell): `Copy-Item .env.example .env`

2. Open `.env` and set `POSTGRES_USER`/`POSTGRES_PASSWORD` to match a role in your Postgres.app instance. Do not commit this file; it is git-ignored.

3. Start Postgres.app: open the app and click **Start** next to your server in the menu-bar dropdown (or use `pg_ctl start`, see the app's docs). It listens on `localhost:5432` by default.

4. Check that it is healthy:

   ```bash
   /Applications/Postgres.app/Contents/Versions/18/bin/psql -h 127.0.0.1 -p 5432 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\l"
   ```

Data lives in Postgres.app's own data directory (`~/Library/Application Support/Postgres/var-18` by default), so it survives app restarts and machine reboots.

> **Port conflict:** only one Postgres server can own port 5432 at a time. If you're running another local Postgres (including a Docker container), stop it before starting Postgres.app.

## Getting Started

### Backend

The backend reads its database settings from environment variables, not from `.env` directly. Start the database (see [Database Setup](#database-setup)) and load the variables into your shell from the project root before running any backend command:

```bash
set -a; source .env; set +a
```

On Windows (PowerShell), set `POSTGRES_USER` and `POSTGRES_PASSWORD` yourself, for example with `$env:POSTGRES_USER = "..."`.

**Running from an IDE instead of the terminal:** the IDE's run/debug configuration launches the JVM directly, so it never reads `.env` or your shell's environment. You must add `POSTGRES_USER` and `POSTGRES_PASSWORD` as VM options on that configuration yourself, matching the values in your `.env`:

```
-DPOSTGRES_USER=your_postgres_role -DPOSTGRES_PASSWORD=your_postgres_password
```

In IntelliJ: Run → Edit Configurations → select the Spring Boot configuration → paste the above into "VM options". Without this, the backend will fail to authenticate against Postgres when launched from the IDE's Run button.

Run the application using the Maven Wrapper:

```bash
cd backend
./mvnw spring-boot:run
```

Run the test suite:

```bash
./mvnw test
```

Check the database connection only (requires the database to be running):

```bash
./mvnw test -Dtest=DatabaseConnectionTest
```

A passing run logs `HikariPool-1 - Start completed` and `BUILD SUCCESS`. A failure usually means the database isn't running or the `POSTGRES_*` variables aren't loaded.

Build a JAR:

```bash
./mvnw clean package
```

### Frontend

Install dependencies:

```bash
cd frontend
npm install
```

Run the dev server (serves at `http://localhost:4200`):

```bash
npm start
```

Run the test suite:

```bash
npm test
```

Build for production:

```bash
npm run build
```

## License

This project is licensed under the [MIT License](LICENSE).
