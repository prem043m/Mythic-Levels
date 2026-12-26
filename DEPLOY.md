# Split Deployment Guide (Vercel Frontend + Render/Railway Backend)

## 1. Backend (Render or Railway with Persistent Disk)
1. Create a **Web Service** rooted at `My/`.
2. **Build command:** `npm ci`
3. **Start command:** `npm run server`
4. **Persistent Disk / Volume:** Mount a disk (e.g. `/var/data`) so SQLite survives deploys.
5. **Environment Variables:**
   - `NODE_ENV=production`
   - `PORT=8787` (or platform-assigned `PORT`)
   - `DB_PATH=/var/data/mythic.db`
   - `OTP_VERIFIER_SECRET=<random-32+-byte-secret>`
   - `GEMINI_API_KEY=<your-gemini-api-key>`
   - `SERVER_PROGRESSION=1`
   - `SEMANTIC_REWARDS=1`
   - `FRONTEND_URL=https://<your-app>.vercel.app`
   - `CORS_ORIGIN=https://<your-app>.vercel.app`
   - `PUBLIC_API_URL=https://<your-backend>.onrender.com`
   - Email delivery (`EMAIL_PROVIDER=resend` + `RESEND_API_KEY=...`, or `EMAIL_PROVIDER=smtp` + `SMTP_*` vars, and `EMAIL_FROM=...`).

## 2. Frontend (Vercel)
1. Import the repo in Vercel and set **Root Directory** to `My`.
2. **Framework Preset:** Vite (`npm run build` → `dist`).
3. Choose **one** API routing method:
   - **Direct CORS (`VITE_API_BASE`):** Set `VITE_API_BASE=https://<your-backend>.onrender.com` in Vercel Environment Variables (no trailing slash).
   - **Same-origin rewrite (`vercel.json`):** Leave `VITE_API_BASE` unset and replace `YOUR-BACKEND-HOST.onrender.com` in `My/vercel.json` with your backend hostname.
