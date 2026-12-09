# Officeworker Automation

AI office-automation SaaS: describe an office task in plain language, get an editable browser-automation workflow graph, and run it durably with live status, logs, file previews, and approval gates.

## Stack

- Next.js (App Router) + React + Tailwind + shadcn/ui
- Convex (app data + realtime + durable workflows)
- Better Auth (Google OAuth) bridged into Convex
- Browser Use Cloud (browser automation, v1+)

## Local setup

```bash
pnpm install
npx convex dev          # creates .env.local with CONVEX_DEPLOYMENT / NEXT_PUBLIC_CONVEX_URL
```

Add the Convex HTTP actions URL to `.env.local` (same deployment, `.site`):

```bash
NEXT_PUBLIC_CONVEX_SITE_URL=https://<deployment>.convex.site
```

Set Convex environment variables:

```bash
npx convex env set SITE_URL http://localhost:3000
npx convex env set BETTER_AUTH_SECRET "$(openssl rand -base64 32)"
npx convex env set GOOGLE_CLIENT_ID "<google-client-id>"
npx convex env set GOOGLE_CLIENT_SECRET "<google-client-secret>"
```

### Google OAuth

1. Create an OAuth 2.0 **Web application** client in [Google Cloud Console](https://console.cloud.google.com/apis/credentials).
2. Authorized redirect URI: `http://localhost:3000/api/auth/callback/google` (local) and `https://<your-vercel-domain>/api/auth/callback/google` (production).
3. Copy the client ID/secret into the `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` Convex env vars.

### Run

```bash
npx convex dev   # terminal 1 — Convex functions
pnpm dev         # terminal 2 — Next.js
```

Open http://localhost:3000 and sign in with Google. A per-user workspace is created on first sign-in.

## Verify

```bash
pnpm typecheck
pnpm test
pnpm build
```

## Deploy (Vercel)

- Import the repo in Vercel (framework: Next.js).
- Set env vars: `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL`, and your Convex deploy key per Convex's Vercel guide.
- Set Convex production env vars (`SITE_URL=https://<your-domain>`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).
- Add the production redirect URI in Google Cloud Console.

## Notes

- Sign-in is **Google-only** in v1. Auth is enforced by `src/proxy.ts` (optimistic redirect) and by Convex functions (JWT identity on every request).
- Per-user data is scoped by authenticated identity (`users` + `workspaces` tables, `by_owner` index); no cross-account access.
