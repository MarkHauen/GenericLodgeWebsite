# Onboarding a new lodge

This guide starts with an empty Firebase project. No existing lodge environment
or database export is required. Commands run from the repository root unless
specified otherwise. Replace `YOUR_PROJECT_ID` with the new project's actual ID.

## 1. Install and try locally

Install Node.js 22 and Java 21+ (needed for Firestore and Storage emulators).
Check `node --version`, `npm --version`, and `java -version` in a new terminal.
The Firebase CLI is a project development dependency.

```sh
npm ci
npm --prefix functions ci
```

On PowerShell:

```powershell
Copy-Item site.config.json site.local.json
Copy-Item functions/.secret.local.example functions/.secret.local
npm start
```

On macOS/Linux, use `cp` for those two copy commands. Open
`http://127.0.0.1:5000`. The emulator UI is `http://127.0.0.1:4000`.
Internet access is needed for the first emulator downloads, web fonts, and browser
SDKs. The local build explicitly connects to Auth 9099, Firestore 8080, Storage
9199, and Functions 5001 on localhost under `demo-lodge`. All services must be
running; do not point a local build at a real project. Local email uses an in-memory
JSON transport and never sends mail.

In the emulator UI, create an Email/Password user. Copy its UID, then use the
Firestore tab to create `admins/THAT_UID` with `displayName` and `email` string
fields. Sign in at `/login.html`, then open `/admin.html`. This is the local
equivalent of step 4. Emulator data resets on shutdown unless you explicitly use
Firebase's import/export options; keep any exports out of the public repository.

`npm test` rebuilds production files. If running emulators while testing, restart
`npm start` afterward to restore the local build. Rules tests use separate ports
9095/8085/9195 via `firebase.test.json`.

## 2. Customize the site

Edit `site.local.json` (or the committed defaults in your own fork). It controls:

| Fields | What to enter |
| --- | --- |
| `name`, `number` | Lodge name without a number, and number without `#` |
| `address`, `locality`, `jurisdiction` | Street, town/region/postcode, and jurisdiction |
| `grandLodge`, `grandLodgeUrl` | Correct affiliation and HTTPS website |
| `communityUrl`, `mapUrl` | Your community partner and directions links |
| `phone`, `phoneLink` | Display number and dialable number with country code |
| `meetingSchedule`, `meetingTime` | Public meeting information |
| `eventTime` | Default event time in the admin form, e.g. `7:00 PM` |
| `timeZone` | An IANA zone such as `America/Chicago` or `Europe/London`; default is UTC |
| `primaryColor`, `accentColor` | Six-digit hex colors |

Run `npm run build` after edits. Branding is generated into all pages and server
notifications. The functions region is `us-central1`; changing it requires
updating the backend constant, frontend callable clients, and local build script
together. It is independent of your calendar timezone.

Replace `public/assets/emblem.svg` and `placeholder.svg` with artwork you own,
or update page image paths. Edit homepage text, affiliation wording, rental-space
choices, and jurisdiction-specific membership language in `public/`. Remove or
replace every card labeled **Example**. Gallery labels and rental spaces are
starter examples, not promises about a particular building. Rental validation
currently expects ten-digit North American telephone numbers and up to 500 guests;
adapt both `public/rental.html` and `functions/index.js` if your requirements differ.

The admin panel manages news, photos, history, community entries, announcements,
events, and About text. Active records override homepage fallback sections; if a
section has no active records the static example cards remain. About defaults
can be loaded in the admin form and then saved. Importing example news/gallery
records is optional and explicitly confirmed. Replace their content before launch.

## 3. Create your Firebase environment

1. Create a **new project** in the [Firebase console](https://console.firebase.google.com/).
2. Enable billing with the Blaze plan for Cloud Functions and Cloud Storage.
   Set a budget alert in Google Cloud and choose resource locations deliberately.
3. Add a Web app in Project settings. Analytics is optional; this template does
   not enable it or include a measurement ID.
4. In Authentication, enable **Email/Password**. Configure your published domain
   under Authorized domains and customize password-reset emails/sender branding.
5. Create the default **Cloud Firestore** database in production mode.
6. Provision the default **Cloud Storage** bucket in production mode.
7. Enable **Hosting**. Keep the repository's existing `firebase.json`; there is
   no need to regenerate it with `firebase init`.

```sh
npx firebase login
npx firebase projects:list
```

Always check the ID of the new project before deployment. Commands below pass
`--project` explicitly. If you prefer a local alias, copy `.firebaserc.example` to
`.firebaserc`, enter your new project ID, and keep that file untracked.

The browser uses Firebase Hosting's `/__/firebase/init.js` to initialize the
project that serves the site. You do **not** paste a Firebase API key or project
ID into page source. A generic static file server cannot supply that reserved
endpoint; use Firebase Hosting or the provided local emulator workflow.
[Firebase documents this project-independent initialization](https://firebase.google.com/docs/hosting/reserved-urls).

## 4. Establish the first administrator

Use the Firebase console as a trusted project owner:

1. Under Authentication, add an Email/Password user for the first administrator.
2. Copy the exact Authentication UID.
3. In Firestore, create collection `admins`, document ID equal to that UID.
4. Add `displayName` and `email` string fields. Optional metadata: `addedBy`
   = `project-owner`, `addedAt` = a timestamp.
5. After deploying, sign in using that account and open `/admin.html`.

The UID is the authority; a display name or matching email alone does not grant
access. No public callable can claim the first admin role. All non-admin accounts,
including accounts created directly in Authentication, need explicit member
approval. There is no historical cutoff or automatic migration approval.

Add further administrators from the admin panel using their Authentication UID.
Keep at least one recoverable project-owner account. Admin removal and member
approval are separate: removing a role does not delete that person's account.

## 5. Configure rental email

Use an SMTP provider and a verified sender you control. Store the six values in
**Secret Manager**, using interactive CLI prompts:

```sh
npx firebase functions:secrets:set SMTP_HOST --project YOUR_PROJECT_ID
npx firebase functions:secrets:set SMTP_PORT --project YOUR_PROJECT_ID
npx firebase functions:secrets:set SMTP_USER --project YOUR_PROJECT_ID
npx firebase functions:secrets:set SMTP_PASS --project YOUR_PROJECT_ID
npx firebase functions:secrets:set SMTP_FROM --project YOUR_PROJECT_ID
npx firebase functions:secrets:set SMTP_SECURE --project YOUR_PROJECT_ID
```

Typical settings are port `587` with `SMTP_SECURE=false` (STARTTLS), or port `465`
with `SMTP_SECURE=true` (TLS). Follow your provider's settings. `SMTP_FROM` is the
sender email address; passwords belong only in Secret Manager. Never put SMTP
credentials in public configuration or Firestore. Redeploy the function after
changing secrets. See [Firebase secret configuration](https://firebase.google.com/docs/functions/config-env).

In **Admin > Rental Inquiries**, add at least one alert recipient and save the
list. Recipient settings live at `adminSettings/rentalAlerts`, field `emails`
(array of strings). Requests are stored before delivery; if recipients are missing
or delivery fails, the UI says the inquiry was saved and asks the visitor not to
resubmit. Missing SMTP credentials fail before saving. Review inquiries in the
admin panel even when an email was not received.

If you do not offer rentals, remove rental links and the rental page from your
fork, and omit `notifyRentalInquiry` from deployment. Otherwise configure email
before launching that feature. Deploying all functions prompts for missing secrets.

## 6. Verify and deploy

```sh
npm test
npm run test:rules
npm run check
npx firebase deploy --only "firestore,storage" --project YOUR_PROJECT_ID
npx firebase deploy --only functions --project YOUR_PROJECT_ID
npx firebase deploy --only hosting --project YOUR_PROJECT_ID
```

The rules deploy comes first. Approve the CLI's cross-service permission setup
when Storage rules need Firestore role lookups. Hosting and Functions predeploy
hooks rebuild production output, including the backend branding file.
The local-only `.secret.local` file is ignored by Git, deployment, and the release
check. Do not add it to an archive you publish or upload it with Functions.

On the new hosted site, verify:

- Public pages show the correct lodge and no example content remains.
- A new signup stays pending and cannot read private posts or member profiles.
- An admin can approve it, and the approved member can sign in and edit a profile.
- A private profile stays private; a public profile's entire record is public.
- About/gallery uploads work; a normal member cannot change shared images.
- An event appears correctly and a member calendar subscription loads.
- A rental inquiry appears in the admin panel and reaches your test recipient.
- Password reset works on your actual domain.

Events are authored using the administrator browser's local dates. Use a browser
in the lodge timezone when entering event dates; calendars display dates locally.
Timed subscription events convert from `timeZone` to UTC, including daylight
saving offsets. Avoid events in the skipped hour at spring-forward transitions.

Add your custom domain through Hosting and add it to Authentication's authorized
domains. Rental notification links use this project's default Hosting domain;
no original domain is retained. Test the custom domain separately before sharing.

## 7. Publish your source

The MIT license is included. Review `git status` and the files you will publish;
do not copy another project's `.git`, `.firebase`, exports, `firebaseVars`, `.env`,
service accounts, logs, or dependencies. Commit source, docs, and both lockfiles.
Generated `dist/`, `functions/site-config.json`, local branding, local secrets,
and `.firebaserc` are ignored. The release check is a useful guard, not a guarantee
that arbitrary added files contain no secrets.
