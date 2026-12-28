# Backend

The backend of SINC is Supabase. Its source is in `supabase/`:

- `supabase/migrations/` is the only place where the database schema, access rules (RLS), triggers and functions change.
- `supabase/functions/` holds the Edge Functions `delete-account` and `send-web-push`.

See `docs/ARCHITECTURE.md` and `docs/DATABASE.md`.

`backend/api/` is an earlier NestJS service. Neither the website nor the app calls it and it is not deployed. Prisma must never
migrate the database (`tests/unit/test_prisma_schema_owner_disabled.cjs` checks this).

```bash
cd backend/api
npm ci
npx prisma generate
npm run build
npm test
```
