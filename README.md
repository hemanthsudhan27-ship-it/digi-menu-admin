# DigiMenu Super Admin & Developer Control Plane (`superadmin/`)

Headless backend & CLI control plane for **developers / super admins** (distinct from restaurant owners who use `admin`). Connects directly to the shared Neon PostgreSQL database via Prisma and monitors the main backend (`:5000`) and frontend (`:3000`).

## Essentials Included
- **Database & Schema**: [prisma/schema.prisma](prisma/schema.prisma) + [src/config/db.js](src/config/db.js) connected to Neon PostgreSQL (`DATABASE_URL`).
- **SuperAdmin Auth & Developer Key**: [src/middlewares/superAdminAuth.js](src/middlewares/superAdminAuth.js) supports either:
  - `x-dev-key: <SUPERADMIN_DEV_KEY>` header for developer automation
  - `Authorization: Bearer <token>` JWT issued only to accounts with `role === 'superadmin'`
- **Restaurant Owner Management**: Create, list, update, reset passwords, and delete restaurant owner (`admin`) / `staff` accounts.
- **Database Controls**: DB health/latency check, analytics overview, full JSON dump, default seeder, test-order reset, and read-only `SELECT` SQL inspector.
- **Global Controls**: Cross-service health probe (`superadmin`, `database`, `backend`, `frontend`), bulk menu stock toggle, table status reset, and order overrides.
- **Developer CLI**: `src/cli.js` for terminal administration without any UI.

## Setup & Run

```powershell
cd superadmin
npm install
npx prisma generate
npm run dev       # Starts control plane API on port 5001
npm run db:health # Quick CLI check against Neon PostgreSQL
```

## API Endpoints (Base: `http://localhost:5001`)

### Auth
- `POST /api/superadmin/auth/setup` — Bootstrap initial superadmin account
- `POST /api/superadmin/auth/login` — Login (`role: "superadmin"` only)
- `GET /api/superadmin/auth/me` — Verify superadmin identity

### Restaurant Owners (`/api/superadmin/owners`)
- `GET /` — List all accounts
- `POST /` — Create restaurant owner / staff / superadmin
- `PUT /:id` — Update profile, role, or password
- `DELETE /:id` — Delete account

### Database Controls (`/api/superadmin/db`)
- `GET /health` — PostgreSQL latency & table counts
- `GET /overview` — Revenue, stock, tables, and order analytics
- `GET /dump` — Full JSON DB export (without password hashes)
- `POST /seed-defaults` — Seed missing default categories & tables
- `POST /reset-orders` — Clear all orders & reset tables (requires `{ "confirm": "RESET_ALL_ORDERS" }`)
- `POST /query` — Read-only SQL `SELECT` inspector

### Global System Controls (`/api/superadmin/controls`)
- `GET /services` — Live health of DB, main backend (`:5000`), and frontend (`:3000`)
- `PATCH /menu/bulk-stock` — Bulk toggle `inStock` across items/categories
- `PATCH /tables/reset` — Reset one or all tables to `available`
- `PATCH /orders/:id` — Force-update order status or payment status
- `DELETE /orders/:id` — Delete an order permanently
