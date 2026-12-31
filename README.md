# Auctra — Live video auction marketplace

## Why this project?

Auctra lets sellers list products and run live video auctions. Buyers can watch, chat, bid, set a private maximum or buy a lot outright. Winning buyers can simulate a payment and track their order. The backend also handles inventory, notifications, reviews and disputes.

## How to run

You need Linux, Node.js 22.13 or later, npm, MongoDB 8 running as a replica set, and Redis 7 or later. Auctra connects directly to MongoDB and Redis using the URLs in `backend/.env`. You can use services already running on your machine or connections you have configured elsewhere.

From the project root, install the backend dependencies and create `.env` if it is missing.

```bash
cd backend
npm ci
cp -n .env.example .env
```

For the default local URLs, start MongoDB with `npm run db:local` and Redis with `npm run redis:local` in separate terminals from `backend`. The scripts use the installed binaries. If you already have MongoDB and Redis running, set `MONGODB_URI` and `REDIS_URL` to those services in `backend/.env`.

In another terminal, from `backend`, check the configured connections and start the API.

```bash
npm run db
npm run redis
npm start
```

Open the [API health endpoint](http://127.0.0.1:4000/api/v1/health). Use the port in `.env` if you changed it.

[Backend guide and API examples](docs/BACKEND.md) · [Database guide](docs/DATABASE.md) · [Tests and benchmark results](TESTING.md) · [Frontend guide](docs/FRONTEND.md)

## What to share on GitHub

Include the backend source and tests, `backend/.env.example` with blank credentials, the npm lockfile, the documentation, and the monitoring configuration. Include the [Postman folder](postman/) with `postman/run.js`, the phase collections, and sample files. A teammate can run the collections from `backend` with `npm run postman`.

Keep local environment files, credentials and private keys, installed dependencies, build output, database files and backups, mail tokens, local uploads, logs, coverage, test reports, and personal tool settings private. Postman environment and global exports can carry tokens or credentials. Use variables in shared collections and keep the real values in your local environment. The runner creates a temporary Postman environment with test credentials when it runs.

Use [`.gitignore`](.gitignore) as the default filter. Git applies ignore rules to untracked files. Before your first push, review the staged file list for anything sensitive that was added earlier.
