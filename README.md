# Cosmic Developer Portfolio

Immersive 3D portfolio (Three.js) with a secure admin dashboard. All public content comes from the database; you edit it in the admin, never in code.
**Stack:** HTML, CSS, vanilla JS, Three.js · FastAPI, SQLAlchemy, Pydantic, bcrypt + JWT · SQLite locally, PostgreSQL (Supabase) when hosted.

## 1. Run locally (Windows PowerShell)
Requires Python 3.11+.
```powershell
cd C:\path\to\CIA1_Portfolio\backend
python -m venv .venv
         # if blocked: Set-ExecutionPolicy -Scope Process Bypass
pip install -r requirements.txt
Copy-Item .env.example .env           # optional for local use
python -m app.scripts.create_admin    # username + password (min 12 characters)
uvicorn app.main:app --reload
```
Public site `http://localhost:8000/` · Admin `http://localhost:8000/admin` · API docs `/docs`.
Reset a forgotten password: run `python -m app.scripts.create_admin` again with the same username.
Offline 3D (optional): `.\scripts\get-three.ps1` saves Three.js locally; otherwise it loads from jsDelivr.

**Tests:** `cd backend; pytest -q` (throw-away database and upload folder; your data is never touched).

Local data lives in `backend\data\portfolio.db` and `backend\data\uploads\`. On start the app only **adds** missing columns/tables, and copies the SQLite file to `backend\data\backups\` first when it has to. The original project is in `_backup\`.

## 2. Hosting architecture
```
Visitor ──> GitHub Pages (frontend/, static)  ──HTTPS+CORS──>  Render (FastAPI)  ──> Supabase PostgreSQL (data)
                                                                      └──────────> Supabase Storage  (uploaded images/documents)
```
Secrets (database password, Supabase secret key, SECRET_KEY, admin password) exist **only** as Render environment variables. The frontend contains just the public API address.

### Free-tier limits (checked November 2026; re-check before relying on them)
| Service | What the free plan means for this site |
|---|---|
| **Render** web service | 750 free instance hours per month. **Sleeps after 15 minutes without traffic; waking takes about a minute** (the site shows a "waking the server" notice and retries). Local files are **lost on every restart or redeploy**, which is why data and uploads go to Supabase. Render may restart a free service at any time. |
| **Supabase** | 500 MB database, 1 GB file storage, 50 MB max file size, 5 GB egress, 2 active projects. **Projects are paused after 1 week of inactivity**; you restore them from the dashboard (normal visits to the site count as activity). Free projects have no automatic backups: export now and then. |
| **GitHub Pages** | Needs a **public** repository on the Free plan. Site up to 1 GB, soft limit 100 GB bandwidth per month. |

Optional: a free uptime pinger (for example cron-job.org) calling `https://<your-api>.onrender.com/api/health` every 10 to 14 minutes keeps the API awake, but it uses your 750 hours (one always-on service fits: about 744 h in a 31-day month).

## 3. Deploy step by step
### A. GitHub repository
1. Create a **public** repository and push the whole `CIA1_Portfolio` folder (so `render.yaml`, `.github/` and `frontend/` are at the repo root). `.gitignore` already excludes `.env` and local data. Never commit secrets.

### B. Supabase (database + storage)
1. supabase.com → New project. Choose a region near your Render region and **save the database password**.
2. Click **Connect** → **Session pooler** → copy the URI (`postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`). Use the *session pooler*: Render's free plan cannot use the direct connection, which is IPv6-only on the free plan.
3. Project Settings → API: note the **Project URL** (`https://<ref>.supabase.co`) and the **secret / service_role key** (server-side only).
4. Storage: nothing required; the API creates the public bucket `portfolio-uploads` on the first upload. (Or create it yourself and mark it Public.)

### C. Move your existing local data (optional)
```powershell
cd backend; .\.venv\Scripts\Activate.ps1
$env:DATABASE_URL = "<session pooler URI from B2>"
python -m app.scripts.copy_sqlite_to_postgres        # add --replace if the target already has data
```
Copies profile, projects, skills, messages and your admin account. Uploaded files are not copied: re-upload them in the admin (they will then be stored in Supabase). If you skip this step you simply start with placeholder content.

### D. Render (API)
1. render.com → New → **Blueprint** → select the repository (it reads `render.yaml`).
2. Fill in the prompted variables: `DATABASE_URL` (B2), `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` (B3), `CORS_ORIGINS` (leave a placeholder such as `https://yourname.github.io`; correct it in step F), and, **only if you skipped step C**, `ADMIN_USERNAME` + `ADMIN_PASSWORD` (12+ characters) to create your admin on first start.
3. Wait for the deploy, then open `https://<service>.onrender.com/api/health`. Expected: `{"status":"ok"}`.
4. After the first successful admin login, delete `ADMIN_PASSWORD` from Render's environment. To reset a lost password later: set `ADMIN_PASSWORD` plus `ADMIN_FORCE_RESET=true`, redeploy once, then remove both.

### E. GitHub Pages (frontend)
1. Repository → Settings → Pages → **Build and deployment → Source: GitHub Actions**.
2. Settings → Secrets and variables → Actions → **Variables** → New repository variable: `API_BASE_URL` = `https://<service>.onrender.com` (https, no trailing slash, no path). It is a public address, so a variable (not a secret) is correct.
3. Push to `main` (or Actions → *Deploy frontend to GitHub Pages* → Run workflow). The site appears at `https://<user>.github.io/<repo>/` and the admin at `.../admin.html`.

### F. Allow the site to call the API (CORS)
In Render set `CORS_ORIGINS=https://<user>.github.io` (origin only: no `/<repo>` path, no trailing slash) and let it redeploy. Add `,http://localhost:8000` if you also develop locally against the hosted API.

### G. Check it works
Open the site (first load may need up to a minute) → sign in at `/admin.html` → edit your profile → upload an image and a PDF → reload the public site → the changes appear. In Render use *Manual Deploy → Restart*: content and uploads must still be there (they live in Supabase).

## 4. Troubleshooting
| Symptom | Fix |
|---|---|
| Browser console: *blocked by CORS policy* | `CORS_ORIGINS` must equal the exact origin `https://<user>.github.io` (no path, no slash). Redeploy. |
| "Waking the server" for a long time | Normal for ~1 minute on the free plan. If it never ends, check Render logs and `/api/health`. |
| Render logs: *Network is unreachable* / connection to `db.<ref>.supabase.co` fails | You used the direct string. Use the **Session pooler** string. |
| Login says invalid credentials after deploy | Admin was not created: set `ADMIN_USERNAME`/`ADMIN_PASSWORD` (12+ chars) and redeploy, or run step C. |
| Upload fails with 502 | Check `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` (use the secret key, not the public/anon one). |
| Everything stopped after a quiet week | Supabase paused the project: Restore it in the Supabase dashboard. |
| Workflow error about `API_BASE_URL` | Create the repository variable (step E2). |

## 5. Project layout
```
render.yaml                 Render blueprint (API)
.github/workflows/pages.yml GitHub Pages deployment (writes frontend/js/config.js from API_BASE_URL)
backend/app                 main.py, config.py, database.py, models, schemas, routers (public, auth, admin, uploads), services, scripts
backend/tests               pytest suite
frontend                    index.html, admin.html, css/, js/ (cosmos.js scene + loop, planets.js, widgets.js, portfolio.js, admin.js, api.js)
scripts/get-three.ps1       optional local copy of Three.js
```
`frontend/js/config.js` ships empty (same-origin, for local use); the Pages workflow overwrites it at deploy time.

## 6. Known limitations
Contact messages are stored in the admin inbox (no email notification). Deleting a record does not delete its uploaded file. Experience and education nodes follow your manual order, not dates. Cross-origin file links open in the browser instead of force-downloading (browsers ignore the `download` hint across origins).
