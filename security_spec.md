# Security Specification: XAVYP Live Streaming Platform

## 1. Data Invariants
1. **Sole Broadcaster Invariant**: Only an authenticated user with `request.auth.token.email == 'onexavyp@gmail.com'` and `request.auth.token.email_verified == true` may create, update, or delete `/streams/{streamId}`, `/streams/{streamId}/keyGrants/{followerUid}`, or `/premiumFollowers/{followerUid}`.
2. **Self-Service Privilege Escalation Prohibition**: Non-broadcaster users cannot write to `/premiumFollowers/{uid}` or set `status: 'approved'` on `/premiumRequests/{uid}` or `senderRole: 'broadcaster'` / `'premium'` on chat messages unless verified against `/premiumFollowers/{uid}`.
3. **Private Key Envelope Isolation**: `/streams/{streamId}/keyGrants/{followerUid}` can only be read (`get`) by the sole broadcaster or the target `followerUid` who currently has `status == 'active'` in `/premiumFollowers/{followerUid}`.
4. **Master Gate Consistency**: Subcollections `/streams/{streamId}/keyGrants/{followerUid}` and `/streams/{streamId}/messages/{messageId}` require the parent `/streams/{streamId}` document to exist.
5. **Temporal Integrity**: All `createdAt`, `updatedAt`, and `grantedAt` fields must strictly equal `request.time`.
6. **PII Isolation**: `/premiumFollowers/{uid}` and `/premiumRequests/{uid}` contain user email addresses and are strictly restricted from blanket reads (`get` only by owner or broadcaster; `list` on `/premiumFollowers` only by broadcaster).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Non-Broadcaster Stream Creation**: Viewer (`viewer@example.com`) attempts `create` on `/streams/main-stage` -> `PERMISSION_DENIED`.
2. **Unverified Broadcaster Email Spoof**: User with `email: 'onexavyp@gmail.com'` and `email_verified: false` attempts `create` on `/streams/main-stage` -> `PERMISSION_DENIED`.
3. **Ghost Field Injection on Stream**: Broadcaster sends `{ ..., isAdminOverride: true }` on `/streams/main-stage` -> `PERMISSION_DENIED`.
4. **Oversized Stream Title (Denial of Wallet)**: Broadcaster sends `title` of 500 characters -> `PERMISSION_DENIED`.
5. **Self-Approved Premium Request**: Viewer creates `/premiumRequests/{uid}` with `status: 'approved'` -> `PERMISSION_DENIED`.
6. **Self-Granted Premium Follower**: Viewer attempts `create` on `/premiumFollowers/{uid}` -> `PERMISSION_DENIED`.
7. **Other User's KeyGrant Read**: Viewer A attempts `get` on `/streams/main-stage/keyGrants/viewerB` -> `PERMISSION_DENIED`.
8. **Revoked Premium Follower KeyGrant Read**: Revoked follower (`status: 'revoked'`) attempts `get` on `/streams/main-stage/keyGrants/{uid}` -> `PERMISSION_DENIED`.
9. **Broadcaster Role Spoof in Chat**: Standard viewer creates chat message with `senderRole: 'broadcaster'` -> `PERMISSION_DENIED`.
10. **Forged Timestamp in Chat**: Viewer creates chat message with backdated `createdAt` (`!= request.time`) -> `PERMISSION_DENIED`.
11. **PII Enumeration via List**: Standard viewer attempts `list` on `/premiumFollowers` -> `PERMISSION_DENIED`.
12. **Invalid Path Variable ID**: Broadcaster attempts `create` on `/streams/invalid$id!` -> `PERMISSION_DENIED`.
