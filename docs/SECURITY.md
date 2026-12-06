# Security and data model

## Authority

`admins/{uid}` grants administrator access. The initial role is set by a trusted
Firebase project operator. Clients cannot create the first role. Existing admins
can manage roles, content, and rental inquiries; they are trusted operators.

`memberApprovals/{uid}` is server-owned. Non-admin users need `status: approved`
for private posts, directory access, profile writes, and profile uploads. Pending,
rejected, deleting, deleted, or missing approval cannot unlock these features.
Account creation dates confer no access. The browser guard improves navigation;
Firestore and Storage rules enforce authorization independently.

## Visibility

| Data | Read access | Write access |
| --- | --- | --- |
| Announcements, events, news, photos, community, history, siteContent | Public | Admin |
| `posts` | Approved member/admin | Approved author; posts cannot be edited |
| `members` | Approved member/admin, or anyone if `isPublic` is true | Owner/admin with approved access |
| `memberApprovals` | Own record or admin | Functions only |
| `admins` | Own record or admin | Existing admin/project operator |
| `rentalInquiries` | Admin | Validated callable creates; admin manages |
| `adminSettings` | Admin | Admin |
| `calendarFeeds`, `rentalRateLimits` | Server only | Server only |
| Shared uploaded content | Public | Admin |
| Profile photos | Public | Approved owner |

Firestore permissions apply to whole documents, not selected fields. Marking a
profile public exposes every field in it, including contact details, even if a
page does not display them. Do not store confidential information in public
collections or public profiles. Image download URLs are not private storage.

## Secrets and environments

SMTP credentials use Firebase Secret Manager. Authentication stores passwords;
the application does not persist them in Firestore. Runtime project identifiers
come from Firebase's environment. Frontend Firebase web configuration comes
from the Hosting site. Public web config is not an authorization mechanism.

The emulator uses a demo project and dummy SMTP values; email delivery is
disabled there. No production databases or service accounts are included.
Keep local credentials, exports, logs, and generated deployment files untracked.

## Limits

Rental submission allows three requests per 15 minutes and ten per 24 hours per
IPv4 address or IPv6 /64. Rate-limit keys are hashed. This can also limit people
on a shared network. The public signup function relies on platform quotas;
App Check/CAPTCHA and a dedicated signup rate limit are not included. Consider
those controls for a public deployment with heavy traffic. Review billing and
retention settings for your own project.

Member deletion does not delete historic posts or uploaded media. Firebase ID
tokens can remain valid briefly after Auth changes; removal of the approval
record/status blocks member-only rules, while admin role removal must be handled
separately. Database records explicitly marked public remain public.

Tests cover the documented membership and rental boundaries and selected upload
rules. They do not constitute an audit of every content field, external link,
Firebase IAM setting, dependency, or production configuration.
