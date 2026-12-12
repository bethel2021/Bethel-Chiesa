# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 3

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Delegated Admin Email Binding | `functions/api/_auth.ts` | 122 | Delegated admin lookup in `resolveAdminAccess` matched `uid` in the `admins` table without confirming the stored email matched the verified Firebase token email. | Medium | Fixed | Added `email` to the query and required an exact case-insensitive match with the verified Firebase user email before granting delegated access. |
| Admin Record Uniqueness & Validation | `functions/api/_core.ts` | 1326 | `handleUpsertAdmin` allowed inserting the main admin email or duplicate emails across UIDs into `admins`, and `handleUpdateAdminStatsPerm` / `handleDeleteAdmin` did not enforce UID format or return `404` when no row changed. | Medium | Fixed | Blocked duplicate emails and main-admin duplication in `handleUpsertAdmin` and `handleImportLegacyData`, added strict UID regex checks, protected the main admin from accidental deletion queries, and returned `404` when target rows do not exist. |
| Firestore Backup Admin List Sync | `src/context/ChurchDataContext.tsx` | 892 | `backupToFirestore` read `usersRes.users` instead of `usersRes.admins` when fetching `/api/admin/users`, potentially omitting delegated admin records during backup if the permission tab had not been opened yet. | Low | Fixed | Aligned the response property with `{ admins?: AdminUserItem[] }` from `/api/admin/users`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Unique Main Admin Identity | `src/data/cacheConfig.ts`, `functions/api/_visitorNotify.ts`, `firestore.rules` | Only `chinarenzhian@gmail.com` (verified email required) is configured as the bootstrapped main administrator (`isMainAdmin` / `isBootstrappedAdmin`). Local preview SQLite `admins` table contains zero delegated accounts. |
| Server-Side Token & Role Enforcement | `functions/api/_auth.ts`, `functions/api/_cfContext.ts`, `server.ts` | All `/api/admin/*` and `/api/media/upload` routes require a valid Firebase ID token verified server-side via Google Identity Toolkit (`emailVerified === true`, `disabled !== true`), enforce same-origin on mutations, and restrict `/api/admin/users*` strictly to `isMainAdmin`. |
| Firestore RBAC & Rules | `firestore.rules` | Default-deny catch-all at root; `/admins/{adminUid}` list, create, update, and delete are restricted exclusively to `isBootstrappedAdmin()` with `adminUid != request.auth.uid` and strict email/type validation. |
| Anti-Crawler & Rate Limiting | `functions/api/_botGuard.ts`, `functions/api/_middleware.ts`, `public/robots.txt` | Blocks automated scraper user-agents, enforces strict same-origin and sliding-window rate limits on `/api/admin/*` and public forms, and prevents search indexing of `/admin` and `/api/*`. |
| Dependency Audit | `package.json`, `bun.lock` | Ran `bun audit`; flagged advisories (`@grpc/grpc-js`, `websocket-driver`, `cross-spawn`, `minimatch`) belong to Firebase compat sub-dependencies or build-time ESLint tooling and are not executed by the Cloudflare D1 / React client runtime. |

## PoC Verification

### Delegated Admin UID/Email Mismatch & Duplicate Admin Record Prevention

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Email Binding on Delegated Admin Lookup & Missing Uniqueness Guards on Admin CRUD |
| Impact | Medium |
| Affected File | `functions/api/_auth.ts:122-137`, `functions/api/_core.ts:1325-1400` |
| Test Scenario | 1) An `admins` row exists with a mismatched email (`other@example.com`) for a given `uid`, and that Firebase user calls `resolveAdminAccess`; 2) Main admin calls `handleUpsertAdmin` attempting to add `chinarenzhian@gmail.com` or reuse an email already bound to another UID. |

#### How It Was Fixed
`resolveAdminAccess` now fetches `uid, email, can_view_visitor_stats` and requires `row.email.trim().toLowerCase() === email.trim().toLowerCase()`. `handleUpsertAdmin` rejects `DEFAULT_ADMIN_EMAIL` (`400`) and duplicate emails across distinct UIDs (`409`), while `handleUpdateAdminStatsPerm` and `handleDeleteAdmin` validate the UID format (`400`) and return `404` when no row is modified.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Caller presents a verified Firebase ID token for `uid = "u-1", email = "new@example.com"` while DB row has `email = "old@example.com"` | `resolveAdminAccess` (`_auth.ts:127`) detects `row.email !== email` and returns `isAdmin: false` |
| 2 | Subsequent admin route calls `requireAdminAccess` (`_auth.ts:168`) | Returns HTTP `403` (`当前账号无后台管理员权限`) |
| 3 | Caller posts `chinarenzhian@gmail.com` or duplicate email to `handleUpsertAdmin` (`_core.ts:1333-1348`) | Rejected cleanly with HTTP `400` / `409` before database write |

#### Conclusion
**Fix Verified** - Delegated admin access requires an exact verified UID + email match, and no duplicate or conflicting admin records can be inserted through the management API.
