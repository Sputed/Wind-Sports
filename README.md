# Wind Sports

High-definition, ultra-low-latency Over-the-Air (OTA) live broadcasting platform with source-encrypted private channels, real-time chat, and sole-broadcaster ingestion restricted exclusively to `onexavyp@gmail.com`.

## Channels

- **CH 14.1 — Wind Sports HD** (`wind-sports-main`): Public 720p60 / 1080p60 / 1440p60 ultra-low-latency WebRTC broadcast.
- **CH 14.2 — Wind Sports Vault** (`wind-sports-vault`): Source-encrypted private channel (`AES-256-GCM`) unlocked only with temporary decryption keys granted to verified `premium` followers.
- **CH 14.3 — Wind Sports Sideline** (`wind-sports-sideline`): Secondary public OTA subchannel for alternate camera feeds and telemetry.

## Architecture & Security

- **Sole Broadcaster Ingestion**: Both the Express/WebSocket server (`/api/auth/validate-ingest`, `auth:verify`) and `firestore.rules` enforce verified Google Authentication (`email_verified == true`) matching `onexavyp@gmail.com` before allowing stream ingestion, channel updates, or key distribution.
- **WebRTC Ultra-Low Latency**: Direct peer-to-peer WebRTC signaling over `/ws` with low-latency playback buffer tuning (`playoutDelayHint`, `jitterBufferTarget`) and live `getStats()` telemetry (bitrate, FPS, RTT, jitter, codec).
- **Source-Encrypted Private Streams**: Private broadcasts encrypt encoded media frames at the source using WebRTC Insertable Streams (`AES-256-GCM` with per-frame random 96-bit IVs), with an encrypted binary relay fallback for browsers without encoded stream support.
- **Temporary Premium Decryption Keys**: Viewers generate a non-extractable `ECDH P-256` keypair stored in IndexedDB and submit an access request. Approved `premium` followers receive time-bounded (`ttlMinutes` / `expiresAt`) wrapped keys that automatically expire and rotate on revocation.
- **Real-Time Chat**: WebSocket-synchronized chat supporting plaintext on public channels and `AES-256-GCM` end-to-end encrypted messages on private channels, with broadcaster pinning and moderation.

## Local Development

```bash
npm install
npm run dev
```

The Express + Vite + WebSocket server runs on `http://0.0.0.0:3000`.

### Scripts

- `npm run dev` — Run full-stack development server (`tsx server.ts`)
- `npm run build` — Build production static bundle into `dist/`
- `npm start` — Start production server (`node server.ts`)
- `npm run lint` — Run TypeScript type checks (`tsc --noEmit`)

### Environment Variables

See `.env.example`:

- `APP_URL` — Hosted origin of the backend service
- `VITE_BACKEND_URL` — Optional backend origin used when serving the static frontend separately (e.g. GitHub Pages / `windsports.thedev.id`)

## Deploying to `windsports.thedev.id` (`windsports.github.io`)

1. Push this repository to `windsports/windsports.github.io` and set **Settings → Pages → Source** to **GitHub Actions** (configured in `.github/workflows/deploy.yml` with `public/CNAME` set to `windsports.thedev.id`).
2. Fork `thedev-id/thedev.id` and add the following entry to `subdomains.json` via Pull Request:

```json
"windsports": "windsports.github.io"
```

3. In Firebase Console (**Authentication → Settings → Authorized domains**), add both `windsports.thedev.id` and `windsports.github.io` so Google Sign-In works on the custom domain.
4. Ensure the hosted backend service (`server.ts`) is running at the origin configured in `VITE_BACKEND_URL` so `/ws` signaling and `/api/auth/validate-ingest` remain reachable.
