# Firestore Security Rules Specification

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`settings`, `candidates`, `findings`, `wporg`, `sources`) is strictly isolated to `request.auth.uid == userId` with `request.auth.token.email_verified == true`.
2. Every `list` rule explicitly validates `resource.data.ownerId == request.auth.uid` (no blanket signed-in reads or client-only filtering).
3. Every `create` and `update` call passes an entity validation helper (`isValidUserProfile`, `isValidSettings`, `isValidCandidate`, `isValidFinding`, `isValidWpOrg`, `isValidSourceManifest`) enforcing strict types, string lengths, enum allowlists, bounded arrays, and exact key allowlists (`keys().hasAll(...)` / `keys().hasOnly(...)`).
4. Immutable fields (`uid`, `ownerId`, `id`, `createdAt`) cannot change after creation, and `updatedAt` must equal `request.time`.
5. All document ID path variables are validated with `isValidId()` (`^[a-zA-Z0-9_-]+$`, max length 128).

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Cross-Tenant Read**: Signed-in user `alice` attempts `get` on `/users/bob/candidates/cand-1` -> `PERMISSION_DENIED`.
2. **Blanket Collection Scrape**: Signed-in user `alice` issues `list` on `/users/bob/findings` without `ownerId == uid` -> `PERMISSION_DENIED`.
3. **PII Exposure**: Signed-in user `alice` reads `/users/bob` -> `PERMISSION_DENIED`.
4. **Unverified Email Write**: Authenticated token with `email_verified: false` creates `/users/alice/candidates/cand-1` -> `PERMISSION_DENIED`.
5. **Identity Spoofing**: `alice` creates `/users/alice/findings/f1` with `ownerId: "bob"` -> `PERMISSION_DENIED`.
6. **Shadow Field Injection**: `alice` creates `/users/alice/candidates/cand-1` with extra key `"isAdmin": true` -> `PERMISSION_DENIED`.
7. **ID Poisoning**: `alice` writes `/users/alice/candidates/../../bad` or a 500-char ID -> `PERMISSION_DENIED`.
8. **Type Poisoning**: `alice` updates `finding.notes` with a map or 50KB string -> `PERMISSION_DENIED`.
9. **Enum Bypass**: `alice` sets `triage_status: "AutoApproved"` or `tool: "unknown"` -> `PERMISSION_DENIED`.
10. **Immutable Owner Tamper**: `alice` updates `candidate` changing `ownerId` or `id` -> `PERMISSION_DENIED`.
11. **Backdated Timestamp Spoofing**: `alice` writes `updatedAt` as a client timestamp instead of `request.time` -> `PERMISSION_DENIED`.
12. **Unbounded Array Exhaustion**: `alice` writes `sources.files` with 600 items or non-string first element -> `PERMISSION_DENIED`.
