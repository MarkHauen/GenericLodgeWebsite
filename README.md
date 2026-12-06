# Generic Lodge

A reusable Firebase website for a Masonic lodge: public information and events,
an approved-member portal, and an administrator console. Built with HTML, CSS,
plain JavaScript, Firebase Authentication, Firestore, Storage, and Node.js Cloud
Functions. No frontend framework or bundler is required.

The starter contains fictional contact information and original SVG placeholders.
It includes no production project alias, Firebase web credentials, service-account
keys, SMTP credentials, member records, or photographs from an existing lodge.

## Start here

Follow the **[onboarding guide](docs/ONBOARDING.md)** for local development, a new
Firebase project, first-admin setup, branding, email alerts, and deployment.
See the **[administrator and member guide](docs/OPERATIONS.md)** for daily use.

```sh
npm ci
npm --prefix functions ci
npm run build
npm test
npm run check
```

Requires Node.js 22. For the local Firebase emulators, also install Java 21+,
copy `functions/.secret.local.example` to `functions/.secret.local`, and run
`npm start`. Visit `http://127.0.0.1:5000` and the emulator UI at
`http://127.0.0.1:4000`. This uses the fictional project `demo-lodge`.

## Included features

- Responsive homepage, history, news, gallery, community links, and event calendar.
- Email/password registration, administrator approval, login, password reset,
  member profiles, directory, and private bulletin posts.
- Member calendar subscriptions with private tokens and access revocation.
- Administrator tools for content, events, memberships, roles, and rental inquiries.
- Validated rental requests with IP/network rate limits and SMTP notifications.
- Firestore and Storage access rules, backend tests, emulator tests, and a release check.

## Customize

Copy `site.config.json` to `site.local.json` and change the lodge name, number,
contact details, links, meeting schedule, timezone, and colors. Local overrides
are ignored by Git. Use `site.config.json` itself for values you intend to publish
in your own fork. All site configuration is public; never put secrets in it.

Edit source pages in `public/`. The build replaces `{{tokens}}`, escapes text for
HTML and JavaScript, and generates the deployable `dist/` directory plus the
backend's `functions/site-config.json`. Firebase Hosting supplies its own web
configuration at runtime. Edit the source, not the generated output.

| Location | Purpose |
| --- | --- |
| `public/` | Page templates, browser scripts, styles, and placeholder assets |
| `site.config.json` | Shared, generic branding defaults |
| `functions/` | Membership, roles, calendar feed, and rental backend |
| `firestore.rules`, `storage.rules` | Database and upload authorization |
| `scripts/` | Build and release checks |
| `tests/`, `functions/*.test.js` | Template, calendar, backend, and emulator tests |
| `docs/` | Setup, daily use, and security model |

## Checks

`npm test` runs unit tests; emulator-dependent cases explicitly skip when the
emulators are absent. `npm run test:rules` runs the real Auth, Firestore, and
Storage checks with a demo project. `npm run check` checks generated links,
JavaScript/JSON syntax, unresolved tokens, and common credential patterns; it is
not a comprehensive secret scanner or security audit.

## License

[MIT](LICENSE). The included SVG artwork is part of this template. Third-party
libraries retain their own licenses. Add only lodge text, logos, and photographs
you have permission to publish. Google Fonts and Firebase SDKs load from their
respective CDNs; analytics is disabled by default.
