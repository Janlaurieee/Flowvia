# Flowvia — University Digital Letter Management System

Paperless official letters between university offices (e.g. ISUFST): write a letter on a Word-style page, get it approved, send it to other offices, and track read / unread like Gmail. Includes a dashboard with campus announcements.

```
flowvia-supabase/
  schema.sql                 database, roles, security rules, workflow functions
  first-super-admin.sql      makes your first account the Super Administrator
  reset.sql                  wipes Flowvia tables (only if you need to re-run schema.sql)
  functions/admin-users/     Edge Function: creates accounts with temporary passwords
flowvia-web/                 website (deploy to Vercel)
flowvia-android/             Android Studio project — opens the same website inside the app
```

## Who can do what

| Role | What they can do |
|---|---|
| **Super Administrator** | Adds campuses and offices. Registers the **email of each office** and creates accounts (campus admin, deans, office heads). Can reset passwords and deactivate anyone. |
| **Campus Administrator** | Sends letters for their office. **Approves or returns announcements** — nothing from deans or office heads is published until they approve it. Their own announcements publish immediately. |
| **Dean / Head of Office** | Sends letters directly. **Approves letters written by their secretary or bookkeeper.** Adds and manages their own secretary / bookkeeper. Posts announcements (also from a sent letter), which wait for the Campus Administrator. |
| **Secretary / Bookkeeper** | Writes letters for their office and submits them to their dean / head for approval. Reads the office inbox. |

## How a letter moves

1. Anyone in an office writes a letter in the editor (A4 page, letterhead, fonts, sizes, alignment, lists, tables, images, templates). Drafts save automatically.
2. **Secretary / bookkeeper** → *Submit for approval* → their head sees it under **For approval** → *Approve and send* or *Return with note*.
   **Dean / head / campus admin** → *Send letter* directly.
3. Each receiving office gets it in **Inbox** as **unread** (bold, blue dot). New letters pop up live, without refreshing.
4. Opening it marks it read. Users can mark it unread again, star it, search, filter (All / Unread / Starred / Important), reply, forward, print or save as PDF.
5. The sender sees **Delivered / Seen** for each office in **Sent**.

## Login

One login page for everybody. After sign-in Flowvia reads the user's role and shows the right menu.
Only emails registered by the Super Administrator (or by a head, for staff) can sign in. New accounts get a **temporary password** and are forced to set their own password at first sign-in.

---

## Setup

### 1. Supabase
1. Create a project at supabase.com.
2. **SQL Editor** → paste and run `flowvia-supabase/schema.sql`.
3. **Authentication → Sign In / Providers → Email**: turn **off** “Allow new users to sign up” (only admins create accounts).
4. **Authentication → Users → Add user → Create new user**: your email + a password, tick *Auto Confirm User*.
5. Edit the email in `first-super-admin.sql`, then run it in the SQL Editor.

### 2. Edge Function (account creation)
Either with the Supabase CLI:
```
supabase login
supabase link --project-ref YOUR-PROJECT-ID
supabase functions deploy admin-users
```
or in the dashboard: **Edge Functions → Deploy a new function → Via editor**, name it `admin-users`, paste `functions/admin-users/index.ts`, deploy. Keep “Verify JWT” on.

### 3. Website
1. Open `flowvia-web/config.js` and paste your **Project URL** and **anon public key** (Project Settings → API).
2. Test locally: in `flowvia-web`, run `npx serve .` (or VS Code Live Server) and open the page.
3. Deploy to Vercel: push the repo to GitHub → Vercel → *Add New Project* → set **Root Directory** to `flowvia-web` → Framework *Other* → Deploy.
4. In Supabase **Authentication → URL Configuration**, set the Site URL to your Vercel address.

### 4. First run
Sign in as Super Administrator → **Campuses & offices** → add offices → **User accounts** → add the campus administrator, deans and office heads (give each person the temporary password shown). Deans and heads can then add their own secretary / bookkeeper under **My staff**.

## Android app
`flowvia-android/` is an Android Studio project (Kotlin). It opens the Flowvia website inside the app, so the app and the website always behave the same and share one login and one database. Update the website once and the app updates too, without a Play Store release.

What the app adds on top of the website:
- Stays signed in between launches
- **Print / Save as PDF** uses Android printing (A4)
- The image button in the letter editor opens the phone's file and photo picker
- The phone's back button goes back inside Flowvia (letter → inbox)
- A "Can't reach Flowvia / Try again" screen when offline
- Links to other sites open in the phone's browser
- Flowvia icon and navy theme

### Build it
1. Deploy the website to Vercel first (step 3 above) and copy its address.
2. Android Studio → **File → Open** → choose the `flowvia-android` folder → let Gradle sync finish (it downloads what it needs the first time).
3. In `app/build.gradle.kts`, replace `https://flowvia.vercel.app` in `FLOWVIA_URL` with your Vercel address → **Sync Now**.
4. Press **Run ▶** on a phone or emulator (Android 8.0 or newer).
5. To share the app: **Build → Generate Signed App Bundle / APK → APK**.

Not included yet: phone push notifications for new letters while the app is closed. Adding those needs Firebase Cloud Messaging and a Supabase trigger. While the app is open, new letters already pop up live.
