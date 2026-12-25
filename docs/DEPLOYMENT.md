# Deploying MedFinder

## Hosting: Supabase (database) + Render (API) + GitHub Pages (web apps)

All data (accounts, pharmacies, stock, orders, photos) lives in **Supabase Postgres**, so nothing is lost when Render restarts or redeploys the API. The API itself runs on Render; the web apps on GitHub Pages.

**1. Supabase database** (project `medfinder`, region US West; the tables are created by the API on first start and are locked so Supabase's public web API cannot read them)
1. Open https://supabase.com/dashboard → project **medfinder**.
2. **Project Settings → Database → Reset database password**. Choose a strong password and keep it safe.
3. Click **Connect** (top of the page) → **Session pooler** → copy the connection string. It looks like
   `postgresql://postgres.bydqyiclcyxerllwqvqv:[YOUR-PASSWORD]@aws-0-us-west-1.pooler.supabase.com:5432/postgres`
   Replace `[YOUR-PASSWORD]` with the password from step 2. Use the **Session pooler** one (it works from Render; the "Direct connection" doesn't).

**2. API on Render**
1. Sign in at https://render.com with GitHub. If the `medfinder-api` service already exists, open it; otherwise **New → Blueprint**, pick the `MEDFINDER` repository and **Apply**.
2. Service → **Environment**: set
   - `DATABASE_URL` = the Supabase connection string from step 1
   - `ADMIN_PASSWORD` = the password you want for the admin console
   - `SEED_DEMO` = `false` (no demo data)
   - Health Assistant (optional; without a key it is hidden in the app). Set one:
     - `GEMINI_API_KEY`: a free Google Gemini key (https://aistudio.google.com → Get API key), good for testing. Google may use free-tier prompts to improve its products, so test with made-up details. Optional `GEMINI_MODEL` (default `gemini-3.5-flash`).
     - `ANTHROPIC_API_KEY`: a Claude key (https://console.anthropic.com → API keys) for production. Optional `ASSISTANT_MODEL` (default `claude-opus-5-6`; `claude-haiku-5-5` is the cheapest).
     If both are set Claude is used; `ASSISTANT_PROVIDER=gemini` or `claude` forces one.
3. **Save, rebuild and deploy**. In **Logs** you should see `Database: PostgreSQL (DATABASE_URL)` and `Created admin account …`.
4. Open `https://<your-service>.onrender.com/api/health`. It must say `"database":"postgres"`. If it says `"embedded"`, `DATABASE_URL` is missing: accounts would be kept in a temporary database and lost whenever the server sleeps or restarts.

The admin account is created once, the first time the API starts on an empty database. Changing `ADMIN_PASSWORD` later does not change it: use *Admin → Settings → Change your password*.

Render's free plan still sleeps after 15 minutes without traffic (the first request then takes up to a minute), but no data is lost.

**2. Publish the web apps on GitHub Pages**
1. Repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. **Settings → Secrets and variables → Actions → Variables → New repository variable**: name `MEDFINDER_API_URL`, value `https://<your-service>.onrender.com/api`.
3. **Actions → Deploy web apps to GitHub Pages → Run workflow** (it also runs on every push to `main`).

Then open:
- `https://christosdaniel.github.io/MEDFINDER/`: landing page
- `https://christosdaniel.github.io/MEDFINDER/pharmacy/`: pharmacy portal
- `https://christosdaniel.github.io/MEDFINDER/admin/`: admin console
- `https://christosdaniel.github.io/MEDFINDER/app/`: patient app (web version, works on laptops and phone browsers)

If the API URL changes, update the variable and re-run the workflow. If your Pages address is different, update `CORS_ORIGINS` in Render.

**3. Point the mobile app at the hosted API (optional)**: set `EXPO_PUBLIC_API_URL=https://<your-service>.onrender.com/api` in `mobile/.env`.

---

## 1. API (`backend/`)

Any host that runs Node.js 22.13+ with a persistent disk works (a VPS, Render, Railway, Fly.io...).

```bash
npm install --omit=dev
```

```bash
NODE_ENV=production JWT_SECRET=<long random string> ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=<strong> \
CORS_ORIGINS=https://pharmacy.example.com,https://admin.example.com DATABASE_URL=postgresql://... \
npm start -w backend
```

- Put it behind HTTPS (Caddy / Nginx / the platform's TLS).
- Backups: Supabase takes daily backups of the database (Project → Database → Backups).
- In production sign-up and reset codes are **never** returned in responses; they are emailed (see "Email codes and encryption" below). SMS codes can be added later as an adapter in `backend/src/adapters/sms/`.
- Subscription payments are recorded by `POST /api/pharmacy/subscription/pay`. For real payments, call your provider (e.g. Paystack, Hubtel MoMo) and record the payment from its verified webhook.

### Email codes and encryption (required before launch)

Sign-up, sign-in and password-reset codes are emailed. Private documents (prescriptions,
insurance cards) are encrypted with your own key. Set these in Render → your service →
**Environment** *before* switching off on-screen codes, so sign-up never breaks.

1. **Brevo account** (free plan: 300 emails a day): sign up at brevo.com.
   - *Senders, domains, IPs* → **Senders** → add and verify the address codes come from
     (for example `no-reply@yourdomain.com`). Verifying your domain (SPF/DKIM) keeps
     codes out of spam.
   - *SMTP & API* → **API keys** → *Generate a new API key*. Copy it once; don't paste it
     anywhere else.
2. In Render add:

   | Key | Value |
   |---|---|
   | `EMAIL_PROVIDER` | `brevo` |
   | `BREVO_API_KEY` | the key from step 1 |
   | `EMAIL_FROM` | `MedFinder <no-reply@yourdomain.com>` (the verified sender) |
   | `DATA_ENCRYPTION_KEY` | 32 random bytes, base64. Generate on your computer: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |

   Keep a copy of `DATA_ENCRYPTION_KEY` in a password manager: if it is lost, stored
   documents can't be opened. Never change it once documents exist.
3. Save and let Render redeploy. `https://<your-api>/api/health` shows `"codes":"email"`.
4. Set `EXPOSE_DEV_OTP` to `false` (production ignores it anyway; this keeps the setting honest).
5. Sign up once with a real email address to check the code arrives, then delete that test account.

Optional:
- **SMTP instead of Brevo's API**: `EMAIL_PROVIDER=smtp`, `SMTP_HOST`, `SMTP_PORT`,
  `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`.
- **`AI_NO_TRAINING=true`**: set only after moving the Health Assistant to a paid AI plan
  whose terms say prompts aren't used for training. It removes the app's "test version"
  notice.
- **`SITE_URL`**: where the privacy policy and terms are published (defaults to the
  GitHub Pages site).

Before launch also: change the admin password from the seeded one, turn on two-step
login for every admin, and remove or change the public demo accounts.

## 2. Web apps

```bash
VITE_API_URL=https://api.example.com/api npm run build
```

Upload `pharmacy-web/dist` and `admin-web/dist` to any static host (Netlify, Vercel, S3, Nginx). Configure SPA fallback to `index.html`. Keep the admin console on a separate domain and consider IP-restricting it.

## 3. Mobile app

### Android APK (built automatically)
The workflow `.github/workflows/android-apk.yml` builds the patient app as an APK on GitHub's servers whenever `mobile/` changes, and publishes it at
https://github.com/christosdaniel/MEDFINDER/releases/tag/android-latest

Download **MedFinder.apk** on an Android phone, open it, and allow installing apps from your browser when asked. New builds install over old ones. To build by hand: **Actions → Build Android APK → Run workflow**.

- It connects to the `MEDFINDER_API_URL` repository variable (default: the Render API).
- Optional repository secret `GOOGLE_MAPS_ANDROID_KEY` turns on the built-in map. Without it the app shows an "Open in Google Maps" button instead.
- The APK is for direct installs. For Google Play you need your own signing key and an app bundle (`eas build -p android`).

### Store builds (EAS)
Set `EXPO_PUBLIC_API_URL=https://api.example.com/api` (in `mobile/.env` or EAS environment variables), then:

```bash
npm install -g eas-cli
```

```bash
cd mobile && eas build --platform all
```

For Google Maps on Android release builds, add an API key under `android.config.googleMaps.apiKey` in `app.json`. Submit with `eas submit`.

## 4. Stock Sync agent

Give pharmacies the `tools/stock-sync-agent` folder (or package it with `pkg`/`nexe` into a single .exe). They run it with their sync key and file path; see its README.
