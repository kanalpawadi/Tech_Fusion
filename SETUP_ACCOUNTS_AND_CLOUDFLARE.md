# Student accounts, admin panel and Cloudflare Pages — setup

What was added:

| Page | Who | What it does |
|---|---|---|
| `login.html` | Students | Log in, create account (email + password), forgot password, continue with Google |
| `reset-password.html` | Students | Opened from the "reset password" email to choose a new password |
| `dashboard.html` | Students | "My Projects": request a project, see status, quote, final price and delivery date, cancel early |
| `admin.html` | Tech Fusion | All requests, search and filters, send quote, **Finalize project**, start work, mark delivered |

The home page now has a **Student Login** link in the menu (it says **My Projects** once a student is logged in).
The old "Register your project" form and invoice still work as before for people without an account.

The pages work only after the 4 steps below. Until then they show "Student login is almost ready".

---

## 1. Create the Supabase project (free)

1. Go to <https://supabase.com> → **Start your project** → sign in (GitHub or Google is fine).
2. **New project** → name `tech-fusion`, choose a strong database password (save it somewhere safe),
   region **South Asia (Mumbai)** → **Create**. Wait ~2 minutes.
3. Left menu → **SQL Editor** → **New query**. Open `supabase/schema.sql` from this folder, copy everything,
   paste, click **Run**. It should say "Success. No rows returned".
4. Left menu → **Project Settings → API** (or **API Keys**). Copy:
   - **Project URL** (looks like `https://abcdxyz.supabase.co`)
   - **anon / publishable** key (long text). *Not* the `service_role` / secret key.
5. Open `supabase-config.js` and paste them:
   ```js
   window.TF_SUPABASE = {
     url: 'https://abcdxyz.supabase.co',
     anonKey: 'eyJhbGciOi...',
   };
   ```
   The anon key is meant to be public. The database rules in `schema.sql` stop students from seeing
   each other's requests or changing prices and status.

### Emails (confirm account, reset password)
- Supabase → **Authentication → Sign In / Providers → Email**: leave **Confirm email** ON.
- Supabase's built-in email sender only allows a few emails per hour. That is fine to test with, but before real
  students use it, set up your own sender: **Authentication → Emails → SMTP Settings**. Free option:
  [Brevo](https://www.brevo.com) (300 emails/day) or [Resend](https://resend.com). Use sender name `Tech Fusion`.
- Optional: **Authentication → Emails → Templates** to change the wording of the emails.

### Admin access
`schema.sql` already makes **techfusionteamwork@gmail.com** an admin. Log in once with that email (Google or
email + password, the email must be confirmed) and open `/admin.html`.
To add another admin, run in the SQL Editor:
```sql
insert into public.admins (email) values ('another.person@gmail.com');
```

## 2. Turn on "Continue with Google"

1. Go to <https://console.cloud.google.com> → create a project `Tech Fusion`.
2. **APIs & Services → OAuth consent screen**: User type **External**, app name `Tech Fusion`,
   support email `techfusionteamwork@gmail.com`, add your logo if you like → Save. Then **Publish app**
   (otherwise only test users can log in).
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** → type **Web application**.
   - **Authorized redirect URIs**: the callback URL shown in Supabase under
     **Authentication → Sign In / Providers → Google** (looks like `https://abcdxyz.supabase.co/auth/v1/callback`).
4. Copy the **Client ID** and **Client secret** into Supabase → **Authentication → Sign In / Providers → Google**
   → enable → Save.

## 3. Tell Supabase your website address

Supabase → **Authentication → URL Configuration**:
- **Site URL**: your live address, e.g. `https://tech-fusion.pages.dev` (or your own domain later).
- **Redirect URLs** — add all of these (replace with your real addresses):
  ```
  https://tech-fusion.pages.dev/**
  https://*.tech-fusion.pages.dev/**
  http://localhost:5173/**
  ```
  Keep your Netlify address here too while both sites are live.

Without this, Google login and the email links send people to the wrong place.

## 4. Deploy on Cloudflare Pages

**Recommended: connect GitHub (deploys automatically on every push to `main`).**

1. Commit and push this project to GitHub (`kanalpawadi/Tech_Fusion`).
2. <https://dash.cloudflare.com> → **Workers & Pages → Create → Pages → Connect to Git** → pick the repository.
3. Build settings:
   - Framework preset: **None**
   - Build command: `bash build.sh`
   - Build output directory: `dist`
4. **Save and Deploy**. You get `https://tech-fusion.pages.dev` (the name may differ if taken).
5. Put that address into Supabase (step 3) if it is different from what you entered.
6. Own domain (optional): Pages project → **Custom domains → Set up a domain**. Then add it in Supabase (step 3)
   and in Google (it is not needed in Google, only the Supabase callback is).

**Or deploy from this computer:** `bash deploy-cloudflare.sh` (first run asks you to log in to Cloudflare).

`_headers` gives Cloudflare the same security and caching headers as `netlify.toml`.
Once the Cloudflare site works, you can delete the Netlify site (Netlify dashboard → Site configuration → Delete).

## 5. Test it

1. Open `/login.html` → **Create account** → confirm the email → log in → you land on **My Projects**.
2. **Request a project** → it appears with status *Submitted*; an email arrives at techfusionteamwork@gmail.com.
3. Log out, log in as the admin → `/admin.html` → open the request → enter a quoted price → **Send quote**.
4. Back as the student: the quote shows with a **Confirm on WhatsApp** button.
5. As admin: enter final price, advance, delivery date, what they get → **Finalize project**.
6. As the student: the request shows **🎉 Project finalized** with all the details.
7. **Forgot password** on the login page → email → new password works.
8. **Continue with Google** works.

## How it fits together

- Hosting: Cloudflare Pages serves the same plain HTML files (no server code).
- Accounts and data: Supabase (Auth + Postgres). Tables: `profiles`, `project_requests`, `admins`.
- Security: Row Level Security in `schema.sql` — a student sees only their own requests and can only create
  requests or cancel them while waiting; prices, status and messages can be changed only by admins.
- Emails about requests go through FormSubmit (backup Web3Forms), like the existing booking form.
