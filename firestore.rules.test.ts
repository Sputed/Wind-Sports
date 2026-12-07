/**
 * Payload-First Security TDD Spec Verification for XAVYP Live Firestore Rules
 * Run with @firebase/rules-unit-testing when Firestore emulator is active.
 */

export const DIRTY_DOZEN_PAYLOADS = [
  {
    name: '1. Non-Broadcaster Stream Creation',
    auth: { uid: 'viewer-1', email: 'viewer@example.com', email_verified: true },
    path: 'streams/main-stage',
    op: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Unverified Broadcaster Email Spoof',
    auth: { uid: 'spoof-1', email: 'onexavyp@gmail.com', email_verified: false },
    path: 'streams/main-stage',
    op: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Ghost Field Injection on Stream',
    auth: { uid: 'broadcaster-1', email: 'onexavyp@gmail.com', email_verified: true },
    path: 'streams/main-stage',
    op: 'create',
    payload: { isAdminOverride: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Oversized Stream Title (Denial of Wallet)',
    auth: { uid: 'broadcaster-1', email: 'onexavyp@gmail.com', email_verified: true },
    path: 'streams/main-stage',
    op: 'create',
    payload: { title: 'x'.repeat(500) },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Self-Approved Premium Request',
    auth: { uid: 'viewer-1', email: 'viewer@example.com', email_verified: true },
    path: 'premiumRequests/viewer-1',
    op: 'create',
    payload: { status: 'approved' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Self-Granted Premium Follower',
    auth: { uid: 'viewer-1', email: 'viewer@example.com', email_verified: true },
    path: 'premiumFollowers/viewer-1',
    op: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Other User KeyGrant Read',
    auth: { uid: 'viewer-a', email: 'a@example.com', email_verified: true },
    path: 'streams/main-stage/keyGrants/viewer-b',
    op: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Revoked Premium Follower KeyGrant Read',
    auth: { uid: 'revoked-1', email: 'revoked@example.com', email_verified: true },
    path: 'streams/main-stage/keyGrants/revoked-1',
    op: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Broadcaster Role Spoof in Chat',
    auth: { uid: 'viewer-1', email: 'viewer@example.com', email_verified: true },
    path: 'streams/main-stage/messages/msg-1',
    op: 'create',
    payload: { senderRole: 'broadcaster' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Forged Timestamp in Chat',
    auth: { uid: 'viewer-1', email: 'viewer@example.com', email_verified: true },
    path: 'streams/main-stage/messages/msg-1',
    op: 'create',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. PII Enumeration via List on premiumFollowers',
    auth: { uid: 'viewer-1', email: 'viewer@example.com', email_verified: true },
    path: 'premiumFollowers',
    op: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Invalid Path Variable ID',
    auth: { uid: 'broadcaster-1', email: 'onexavyp@gmail.com', email_verified: true },
    path: 'streams/invalid$id!',
    op: 'create',
    expected: 'PERMISSION_DENIED',
  },
];
