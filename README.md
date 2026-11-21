# JoharHaat API

## Neon development setup

Use Node 22 (`nvm use`). Copy `.env.example` to `.env`, then add the Neon pooled `DATABASE_URL`, direct `DIRECT_URL` and strong local secrets.

```bash
pnpm install
pnpm prisma:generate
pnpm prisma:validate
pnpm prisma:migrate:deploy
pnpm prisma:seed
pnpm dev
```

The API runs at `http://localhost:4000`, readiness is available at `/api/v1/health/ready`, and Swagger UI is at `/api/docs`.

Production integrations (Razorpay UPI, S3/CloudFront and Resend) and the
separate `pnpm start:worker` process are documented in
`docs/production-integrations.md`. SMS and courier remain unavailable.

## Admin access

The seed creates a demo admin (`admin@example.test` / `JoharHaat123`) for local
development only; its password is public. Give a real person SUPER_ADMIN access
with:

```bash
ADMIN_EMAIL=you@example.com ADMIN_MOBILE=9876543210 pnpm admin:create
```

An existing account with that email is promoted; otherwise one is created.
Without `ADMIN_PASSWORD` a strong password is generated and printed once on
your terminal. Sign in at `/account`, then open `/admin`.

## Quality checks

```bash
pnpm prisma:validate
pnpm test
pnpm typecheck
pnpm build
```

Use `prisma migrate deploy` for shared/production databases. `migrate dev` is only for an isolated Neon development branch.
