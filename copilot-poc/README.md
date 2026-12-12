# Replica · Copilot proof of concept

Copilot as a prototyping advisor in the browser. Each person signs in with GitHub and Copilot answers on **their own Copilot seat**. Nothing here can read or change repositories.

## How it works

- **Worker** (`src/index.ts`): GitHub sign-in, a signed session cookie, an invite list, and same-origin checks on every write.
- **CopilotSeat** Durable Object, one per person. It holds that person's GitHub token, encrypted with AES-GCM, and a 20-asks-an-hour cap. It also owns one container.
- **Container** (`container/server.mjs`): the Copilot SDK. The token arrives only as an environment variable. Each session has no tools. Replies stream to the browser as Server-Sent Events.
- **Page** (`public/`): the start page (brief check, then the Delegation hand-off), demo memory cards, and a streaming chat.

## Run locally (needs Docker)

```sh
cp .dev.vars.example .dev.vars   # fill SESSION_SECRET and TOKEN_KEY with `openssl rand -base64 32`, ALLOWED_LOGINS with your login
printf 'DEV_GITHUB_TOKEN=%s\n' "$(gh auth token)" > /tmp/devtoken.env && chmod 600 /tmp/devtoken.env
npx wrangler dev --port 8799 --env-file .dev.vars --env-file /tmp/devtoken.env
rm /tmp/devtoken.env             # after the server is up
```

Open http://127.0.0.1:8799 and choose **Local sign-in (dev)**. That route only works on localhost, and only when `DEV_LOGIN=true`.

## Deploy

1. Create a GitHub OAuth app. The callback URL is `https://<worker-url>/auth/callback`.
2. Set `GITHUB_CLIENT_ID` and `ALLOWED_LOGINS` in `wrangler.jsonc` under `vars`.
3. Store the client secret: `pbpaste | npx wrangler secret put GITHUB_CLIENT_SECRET`.
4. Store the two generated keys:
   ```sh
   openssl rand -base64 32 | npx wrangler secret put SESSION_SECRET
   openssl rand -base64 32 | npx wrangler secret put TOKEN_KEY
   ```
5. Run `npx wrangler deploy`. Containers need the Workers Paid plan.

Removing someone from `ALLOWED_LOGINS` signs them out on their next request. **Sign out** deletes that person's stored token and stops their container.
