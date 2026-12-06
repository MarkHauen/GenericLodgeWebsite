# Template validation

Validated locally on 2026-12-06 with Node.js 22 and Java 22.

- `npm test`: 24 passed, 0 failed; two integration cases explicitly skipped
  outside the emulator suite.
- `npm run test:rules`: 23 passed, 0 failed, 0 skipped, including real Auth,
  Firestore, and Storage emulator tests. These include the backend unit cases
  as well as the two integration cases.
- `npm run check`: passed syntax, generated-link, placeholder, and common
  credential/environment checks.
- Browser smoke test against the complete local demo stack: homepage rendering,
  signup, pending-member sign-in, blocked member access, and password-reset
  request confirmation. No production email was sent.
- Original lodge names, personal names, addresses, phone numbers, photo hosts,
  and project references were checked in the template. Extracted Firebase
  configuration values from the source environments had no matches in the
  template files.

No production project was created or deployed. Production IAM, billing, SMTP
delivery, custom domains, and password-reset email delivery must be checked by
each adopting lodge. Local test data was confined to disposable emulators.
