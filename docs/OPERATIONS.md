# Administrator and member guide

## Joining the portal

Choose **Member Login > Request Access**, enter your name, email, and password,
and submit. This requests website access; it does not confer lodge membership.
An administrator reviews the request. Sign in and use **Check Status** while
waiting. Approval does not automatically send an email. Use password reset if
you forget your password; administrators should never ask you to share it.

Once approved, open the member portal to read or post bulletins, browse the
directory, and subscribe to the event calendar. In **My Profile**, update your
biography and optional contact information. Leave public visibility off unless
you intend the entire profile record to be public. Profile photo URLs are public
even when the profile itself is private. Do not upload sensitive photographs.

Treat a calendar subscription URL like a password: it contains a private token.
If exposed, ask the Firebase project owner to delete your `calendarFeeds/{uid}`
document. Reopen the subscription dialog to create a new token, then replace
the old URL in your calendar app. Revoked or deleted memberships stop the feed
from being served.

## Reviewing members and administrators

Use **Admin > Member Requests** to approve requests after checking membership.
**Reject & Delete** and **Delete Account** permanently remove the Authentication
account, profile document, and calendar subscription after confirmation. They
do not remove old bulletin posts or uploaded files. A minimal deletion marker
remains to block stale access; **Deletion Incomplete** can be retried.

Adding an administrator grants access to private member data, rentals, and all
site content. Use the exact Authentication UID. Admins are exempt from member
approval, so revoking approval alone cannot remove admin access. Remove the admin
role separately. The UI prevents removing your own role; a project owner can
recover initial access in the Firebase console as described in onboarding.

## Maintaining content

Use the About, Announcements, News, Community, History, Photos, and Events tabs.
Draft/inactive items are not displayed publicly. Upload only approved images
(JPEG, PNG, GIF, or WebP under 5 MiB). Static fallback text and cards live in
`public/index.html`; branding is in the site configuration, so those changes
require a rebuild and Hosting deployment. Backend branding changes require a
Functions deployment too.

The bulk event tool creates multiple records. Review its date range, weekdays,
time, and location before saving. Rental availability reflects event records;
submitting an inquiry does not reserve a date or collect a payment.

## Rental follow-up

Configure alert recipients in the rental tab. Review inquiries, update their
status, and add internal notes. If an email fails, the inquiry is still stored
unless the error explicitly says SMTP was not configured. Never resubmit a
customer's inquiry just to retry email. Follow up using your usual contact process.

## Routine maintenance

Check Authentication users, billing, function errors, and rental alerts regularly.
Keep dependencies current and run both test commands before deploying updates.
Back up your own Firestore data using Google Cloud tooling and keep backups out
of this repository. Decide a retention period for inquiry details, uploaded
photos, and old posts. Optionally configure Firestore TTL on
`rentalRateLimits.expiresAt` to clean up expired rate-limit records.
