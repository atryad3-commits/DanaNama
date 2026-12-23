# DanaNama Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default-Deny Root:** Any path outside the explicitly modeled user subtrees and read-only `/test/connection` health probe is denied.
2. **Owner & Verified-Email Gate:** Every write requires `request.auth != null && request.auth.token.email_verified == true` and `ownerId == request.auth.uid`.
3. **Normalized Subcollections (No Unbounded Arrays):** Answer history (`/answers/{answerId}`) and edit revisions (`/revisions/{revisionId}`) live in dedicated subcollections; `options` is strictly 4 strings and `legacyCodes` is capped at 20 entries.
4. **PII Split Isolation:** Email lives strictly in `/users/{userId}/private/profile`, readable only by the owner or a verified admin document in `/admins/{uid}`.
5. **Immutable Audit Logs & Timestamps:** `createdAt` and `answeredAt` must equal `request.time` on creation and can never change. Answers and revisions are strictly append-only (no client updates/deletes).
6. **Parent Integrity:** Every answer event and revision requires its parent question document to exist (`existsAfter` / `exists`).
7. **Strict Query Enforcement:** Every `allow list` validates `resource.data.ownerId == request.auth.uid || isAdmin()`.
8. **ID & Boundary Hardening:** Every single-document target path variable passes `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `<= 128` chars), and every string/list checks `.size()`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read:** User B tries `get /users/userA/questions/q_1` -> `PERMISSION_DENIED`.
2. **Cross-Tenant List:** User B tries `list /users/userA/questions` without matching `ownerId` -> `PERMISSION_DENIED`.
3. **Unverified Admin Spoof:** Attacker with matching email string and `email_verified: false` tries admin read/write -> `PERMISSION_DENIED`.
4. **Shadow Field Injection on Create:** Client adds `"isAdmin": true` or `"ghost": 1` to `CloudQuestion` -> rejected by `hasOnly(...)`.
5. **Shadow Field Update:** Client updates `correctIndex` + `"ownerId": "otherUser"` -> rejected by `affectedKeys().hasOnly(...)` and immutability gate.
6. **ID Poisoning:** Client creates `/users/{uid}/questions/bad..id$with/chars` -> rejected by `isValidId()`.
7. **Value Poisoning on Options:** Client creates question with `options: ["a","b","c"]` (3 items) or `options: ["a", 42, "c", "d"]` -> rejected by exact 4-string validator.
8. **Unbounded Array / DoS:** Client sets `legacyCodes` with 25 elements or `questionText` with 50,000 chars -> rejected by `.size()` guards.
9. **Timestamp Forgery:** Client creates `AnswerEvent` with backdated `answeredAt` instead of `serverTimestamp()` -> rejected by `answeredAt == request.time`.
10. **Audit Tampering:** Client tries `update` or `delete` on `/answers/{answerId}` or `/revisions/{revisionId}` -> `PERMISSION_DENIED`.
11. **Orphan Answer Creation:** Client writes `/users/{uid}/questions/missing_q/answers/a_1` -> rejected by `existsAfter(parentQuestion)`.
12. **PII Leak Attempt:** User B tries `get /users/userA/private/profile` -> `PERMISSION_DENIED`.
