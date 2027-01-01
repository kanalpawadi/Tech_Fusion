# Student accounts, admin panel and Cloudflare Pages — setup

What was added:

| Page | Who | What it does |
|---|---|---|
| `login.html` | Students | Log in, create account (email + password), forgot password, continue with Google |
| `reset-password.html` | Students | Opened from the "reset password" email to choose a new password |
| `dashboard.html` | Students | "My Projects": register a project, follow each step, see the quotation, payments and balance, add photos and video links, leave a review |
| `admin.html` | Tech Fusion | All requests: one "next step" box per project (approve, quote, finalize, start, complete), chat, payments, files; superadmin also gets Summary and Team |
| `invoice.html` | Both | The document for a project (logo + seal): Booking confirmation → Quotation → Payment receipt → Final bill |

The home page now has a **Student Login** link in the menu (it says **My Projects** once a student is logged in).
**Registering needs an account.** The home page "Register your project" section asks students to log in or
create an account first, then takes them to the register form in My Projects.

### The project journey

1. **Student registers** → status *Waiting for approval*. The booking confirmation downloads, is emailed
   (to Tech Fusion, with a copy to the student) and a one-tap **Send on WhatsApp** button opens WhatsApp with it.
2. **Admin approves** (or rejects with a reason) → the student sees it in My Projects and gets an email.
3. Student adds **photos** (up to 10, resized automatically) and **video links** (YouTube, Drive…).
4. **Admin sends the quotation** (price, delivery date, what they get) → student sees it; the document becomes a *Quotation*.
5. **Admin finalizes** once the student agrees, then **Start work**.
6. **Payments**: only admins record them (amount, date, method, reference). Students see every payment and the
   balance, and cannot change anything. Each payment can email a *Payment receipt*.
7. **Admin marks completed** → the document becomes the *Final bill* (PAID stamp when fully paid).
8. **Student leaves a review** (1–5 stars + feedback, optional permission to show it on the website).

**Chat:** each project has its own chat between the student (**💬 Message us** in My Projects) and Tech Fusion
(**💬 Chat** in the admin panel). New messages appear live, unread ones show a red badge, and the admin panel
has a **🔔** button at the top with the count — tap it to see who wrote and jump straight to that chat. The student's first unread message emails Tech Fusion; admin replies can also
email the student ("Also email the student"). Messages cannot be edited; "Seen" shows when the other side has read them.

**Project files:** in a request's **📦 Project files** section, admins upload the report, PPT or code ZIP (up to 50 MB each).
The student sees the list right away, with a 🔒 until the project is **paid in full**; then each file downloads
through a link that works for 2 minutes. Files are private (bucket `project-files`).

**Pay by UPI:** set your UPI ID in `supabase-config.js` (`window.TF_PAYMENT = { upiId: 'yourname@okicici', … }`).
Students with a balance then see **Pay ₹… by UPI** with a QR code for the exact amount. Payments still appear only
after an admin records them.

**Reviews on the home page:** reviews with 4–5 stars, where the student allowed it, appear under "What our students say"
(first name and college only). The section stays hidden until there is at least one.

**Admin extras:** **⏰ Due soon** lists projects whose deadline is within 7 days or overdue. The superadmin also gets
**⬇ Excel** (requests or payments as a CSV file) and a **Summary** tab (money collected, new and completed projects,
ratings — this month and the last 12 months).

Every step can email the student, and the admin gets a **Send on WhatsApp** button with the message ready.
WhatsApp is one tap, not automatic (automatic WhatsApp needs the paid WhatsApp Business API).
Every change is kept in the request's **History** (admins only).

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

### Team roles (superadmin, admin)

| Role | Can do |
|---|---|
| **Superadmin** (owner) | Everything: all admin work, Summary, Excel, Team, delete requests |
| **Admin** (only techfusionteamwork@gmail.com) | Manage project requests (quote, finalize, payments, chat, files). Never sees the superadmin's email — actions by the superadmin show as "Tech Fusion" |
| Student | Their own requests only |

`schema.sql` sets up **kanalpawadi@gmail.com** as superadmin and **techfusionteamwork@gmail.com** as admin.
Log in with that email (Google, or email + password once the email is confirmed) and open `/admin.html` → **Team**
(superadmin only). There is one admin; the Add admin form appears only if that admin is removed.

If you ever get locked out, run this in the Supabase SQL Editor:
```sql
insert into public.admins (email, role) values ('kanalpawadi@gmail.com', 'superadmin')
  on conflict (email) do update set role = 'superadmin';
```

**Already ran an older `schema.sql`?** Run the new one again — it is safe to re-run. It adds the roles, payments,
photos and video links, reviews, history and chat, and moves old statuses to the new ones
(*under review* → *approved*, *delivered* → *completed*). It also creates the private storage bucket
`project-media` for photos and PPT / PDF files (check it under **Storage**; they are only visible to that student and admins).

### Phone notifications

Students turn them on in **My Projects**; admins send from **Admin panel → Notify**. Two parts must be in Supabase:
1. Section 18 of `schema.sql`.
2. The function `push`. From the project folder, after `npx supabase login`:
   ```
   npx supabase functions deploy push --remote=vlnirzswxstxujqaaksr --use-api --no-verify-jwt
   ```
No keys to copy: the function makes its own on first use and keeps them in `push_config`. Never delete that row —
every phone would have to turn notifications on again. Test the function with `node tests/push_function_test.mjs`.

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
- **Site URL**: `https://tech-fusion.kanalpawadi.workers.dev` (change it if you add your own domain later).
- **Redirect URLs** — add all of these (replace with your real addresses):
  ```
  https://tech-fusion.kanalpawadi.workers.dev/**
  https://techfusion-ichalkaranji.netlify.app/**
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

**On your computer first:** in this folder run `python -m http.server 5173`, open <http://localhost:5173>
(needs `http://localhost:5173/**` in the Redirect URLs, step 3).

1. Home page → **Register your project** → **Create account** → confirm the email → you land on the register form.
2. Register → booking confirmation downloads, the email arrives, **Send on WhatsApp** opens WhatsApp.
3. In My Projects open **📷 Project photos & video links** → add a photo and a YouTube link.
4. Log in as an admin → `/admin.html` → open the request → **Approve**.
5. Enter a price → **Send quotation** → **Finalize** → **Start work**.
6. **Record payment** (e.g. ₹2,000 UPI) → the student sees it and the balance.
7. Record the rest → **Mark completed** → the student sees **Final bill** and the review form → leave a review.
8. As the student press **💬 Message us** and send a message → as admin the **🔔** shows it → tap it → reply.
9. **Forgot password** and **Continue with Google** work.

## How it fits together

- Hosting: Cloudflare Pages serves the same plain HTML files (no server code).
- Accounts and data: Supabase (Auth + Postgres). Tables: `profiles`, `project_requests`, `payments`, `project_media`, `reviews`, `request_events`, `chat_messages`, `admins`;
  photos and students' PPT / PDF files in the private storage bucket `project-media`.
- Security: Row Level Security in `schema.sql` — a student sees only their own requests and can only create
  requests or cancel them while waiting; prices, payments, status and messages can be changed only by admins.
  Only a superadmin can delete a request.
- Emails about requests go through FormSubmit (backup Web3Forms), like the existing booking form.
