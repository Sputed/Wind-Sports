import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Clock, KeyRound, Lock, Search, ShieldCheck, X } from 'lucide-react';
import {
  SOLE_BROADCASTER_EMAIL,
  type PremiumFollowerDoc,
  type PremiumRequestDoc,
} from '../types/stream';

interface PremiumAccessPanelProps {
  user: User | null;
  isBroadcaster: boolean;
  isPremiumFollower: boolean;
  premiumFollowerDoc: PremiumFollowerDoc | null;
  premiumRequestDoc: PremiumRequestDoc | null;
  ecdhPublicKeyJson: string | null;
  unlockedFingerprint: string | null;
  keyExpiresAtMs: number | null;
  keyTtlMinutes: number;
  allRequests: PremiumRequestDoc[];
  allFollowers: PremiumFollowerDoc[];
  onSignIn: () => void;
  onSubmitRequest: (note: string) => Promise<void>;
  onApproveRequest: (req: PremiumRequestDoc) => Promise<void>;
  onDeclineRequest: (uid: string) => Promise<void>;
  onToggleFollowerStatus: (follower: PremiumFollowerDoc) => Promise<void>;
}

function formatRemaining(msRemaining: number): string {
  if (msRemaining <= 0) return 'Expired';
  const totalSec = Math.floor(msRemaining / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function PremiumAccessPanel({
  user,
  isBroadcaster,
  isPremiumFollower,
  premiumFollowerDoc,
  premiumRequestDoc,
  ecdhPublicKeyJson,
  unlockedFingerprint,
  keyExpiresAtMs,
  keyTtlMinutes,
  allRequests,
  allFollowers,
  onSignIn,
  onSubmitRequest,
  onApproveRequest,
  onDeclineRequest,
  onToggleFollowerStatus,
}: PremiumAccessPanelProps) {
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!keyExpiresAtMs) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [keyExpiresAtMs]);

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatusMessage(null);
    try {
      await onSubmitRequest(note.trim() || 'Requesting premium Wind Sports Vault access.');
      setNote('');
      setStatusMessage('Request submitted with your device ECDH P-256 public key.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) {
    return (
      <section className="max-w-3xl mx-auto px-4 py-12">
        <div className="bg-[#13161D] border border-white/10 rounded-xl p-8 sm:p-10">
          <Lock className="w-6 h-6 text-amber-400 mb-4" />
          <h1 className="font-display text-2xl font-semibold text-[#F4F5F7] mb-2">
            Wind Sports Premium Key Access
          </h1>
          <p className="text-sm text-[#9BA1AE] leading-relaxed mb-6">
            Private broadcasts on Wind Sports Vault (CH 14.2) are encrypted at the source with AES-256-GCM. Sign in with Google to validate your credentials and receive temporary decryption keys when granted &apos;premium&apos; status by {SOLE_BROADCASTER_EMAIL}.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="px-5 py-2.5 text-sm font-semibold bg-rose-600 hover:bg-rose-500 text-white rounded-lg transition-colors cursor-pointer"
          >
            Sign In with Google
          </button>
        </div>
      </section>
    );
  }

  // Broadcaster Management View
  if (isBroadcaster) {
    const pendingRequests = allRequests.filter((r) => r.status === 'pending');
    const filteredFollowers = allFollowers.filter(
      (f) =>
        f.displayName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        f.email.toLowerCase().includes(searchTerm.toLowerCase())
    );

    return (
      <section className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 flex flex-col gap-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#9BA1AE] mb-1">
              Temporary Key Authority · {SOLE_BROADCASTER_EMAIL}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F5F7]">
              Premium Status &amp; Temporary Keys
            </h1>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono text-[#9BA1AE]">
            <Clock className="w-3.5 h-3.5 text-emerald-400" />
            Default Key TTL: {keyTtlMinutes} min
          </div>
        </div>

        {/* Pending Requests Queue */}
        <div className="bg-[#13161D] border border-white/8 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-white/8 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
              Pending Access Requests
            </h2>
            <span className="font-mono text-xs text-[#9BA1AE] tabular-nums">
              {pendingRequests.length} waiting
            </span>
          </div>

          {pendingRequests.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-[#9BA1AE]">
              No pending premium access requests right now.
            </div>
          ) : (
            <div className="divide-y divide-white/8">
              {pendingRequests.map((req) => (
                <div
                  key={req.uid}
                  className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-semibold text-[#F4F5F7]">
                        {req.displayName}
                      </span>
                      <span className="text-xs text-[#9BA1AE]">{req.email}</span>
                    </div>
                    {req.note && (
                      <p className="text-xs text-[#C4C9D4] mt-1">{req.note}</p>
                    )}
                    <p className="font-mono text-[11px] text-[#6B7280] mt-1 truncate max-w-xl">
                      ECDH P-256 Key · {req.ecdhPublicKey.slice(0, 48)}...
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onApproveRequest(req)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Grant Premium &amp; Issue Key
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeclineRequest(req.uid)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1A1E28] hover:bg-[#232836] border border-white/10 text-[#C4C9D4] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Approved Followers Table */}
        <div className="bg-[#13161D] border border-white/8 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-white/8 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
                Verified Premium Accounts
              </h2>
              <p className="text-xs text-[#9BA1AE] mt-0.5">
                Revoking a user deletes their temporary decryption key and rotates the active session key.
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filter premium users..."
                className="w-full bg-[#0B0D11] border border-white/10 rounded-lg pl-9 pr-3 py-2 text-xs text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-rose-500"
              />
            </div>
          </div>

          {filteredFollowers.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-[#9BA1AE]">
              {allFollowers.length === 0
                ? 'No active premium users yet. Approve incoming requests above to issue temporary decryption keys.'
                : 'No users match your filter.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/8 text-[11px] font-medium text-[#9BA1AE]">
                    <th className="py-3 px-6">User</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Key State</th>
                    <th className="py-3 px-6 text-right">Access Control</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/6 text-xs">
                  {filteredFollowers.map((follower) => (
                    <tr
                      key={follower.uid}
                      className="hover:bg-white/[0.02] transition-colors"
                    >
                      <td className="py-3 px-6 font-medium text-[#F4F5F7]">
                        {follower.displayName}
                      </td>
                      <td className="py-3 px-4 text-[#9BA1AE]">{follower.email}</td>
                      <td className="py-3 px-4 font-mono text-[#C4C9D4]">
                        {follower.tier.toUpperCase()}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={
                            follower.status === 'active'
                              ? 'text-emerald-400 font-medium'
                              : 'text-rose-400 font-medium'
                          }
                        >
                          {follower.status === 'active' ? 'Active Grant' : 'Revoked'}
                        </span>
                      </td>
                      <td className="py-3 px-6 text-right">
                        <button
                          type="button"
                          onClick={() => void onToggleFollowerStatus(follower)}
                          className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                            follower.status === 'active'
                              ? 'bg-[#1A1E28] hover:bg-rose-950/60 border-white/10 text-rose-300'
                              : 'bg-emerald-950/50 hover:bg-emerald-900/60 border-emerald-500/30 text-emerald-300'
                          }`}
                        >
                          {follower.status === 'active' ? 'Revoke Key' : 'Restore Premium'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    );
  }

  // Viewer / Follower View
  return (
    <section className="max-w-4xl mx-auto px-4 sm:px-6 py-8 flex flex-col gap-6">
      <div>
        <p className="text-xs font-medium text-[#9BA1AE] mb-1">
          Authenticated Identity · {user.email}
        </p>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F5F7]">
          Premium Status &amp; Temporary Decryption Key
        </h1>
      </div>

      <div className="bg-[#13161D] border border-white/8 rounded-xl p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
        <div>
          <p className="text-xs text-[#9BA1AE] mb-1">Account Entitlement</p>
          <p className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
            {isPremiumFollower ? (
              <>
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                Verified Premium Status
              </>
            ) : premiumRequestDoc?.status === 'pending' ? (
              'Pending Broadcaster Review'
            ) : premiumRequestDoc?.status === 'declined' ? (
              'Request Declined'
            ) : (
              'Standard OTA Viewer'
            )}
          </p>
        </div>

        <div>
          <p className="text-xs text-[#9BA1AE] mb-1">Temporary Decryption Key</p>
          <p className="font-mono text-xs text-[#F4F5F7]">
            {unlockedFingerprint
              ? `Active · ${unlockedFingerprint}`
              : premiumFollowerDoc?.status === 'active'
              ? 'Ready for Private Channel'
              : 'Not Granted'}
          </p>
        </div>

        <div>
          <p className="text-xs text-[#9BA1AE] mb-1">Key Expiration Countdown</p>
          <p className="font-mono text-xs text-emerald-300 tabular-nums">
            {keyExpiresAtMs
              ? formatRemaining(keyExpiresAtMs - nowMs)
              : ecdhPublicKeyJson
              ? 'Device ECDH P-256 Ready'
              : 'Initializing...'}
          </p>
        </div>
      </div>

      {!isPremiumFollower && (
        <form
          onSubmit={handleRequestSubmit}
          className="bg-[#13161D] border border-white/8 rounded-xl p-6 flex flex-col gap-4"
        >
          <div className="flex items-start gap-3">
            <KeyRound className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
                Request Premium Decryption Access
              </h2>
              <p className="text-xs text-[#9BA1AE] mt-1 leading-relaxed">
                Submitting attaches your browser&apos;s ECDH P-256 public key so {SOLE_BROADCASTER_EMAIL} can grant &apos;premium&apos; status and issue time-limited AES-256-GCM decryption keys for Wind Sports Vault (CH 14.2).
              </p>
            </div>
          </div>

          <div>
            <label
              htmlFor="premium-note"
              className="block text-xs font-medium text-[#9BA1AE] mb-1.5"
            >
              Request Note (Optional)
            </label>
            <input
              id="premium-note"
              type="text"
              maxLength={240}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g., Requesting temporary decryption key for Wind Sports Vault"
              className="w-full bg-[#0B0D11] border border-white/12 focus:border-rose-500 rounded-lg px-3.5 py-2.5 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none"
            />
          </div>

          {statusMessage && (
            <p className="text-xs text-emerald-400">{statusMessage}</p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || !ecdhPublicKeyJson}
              className="px-5 py-2.5 text-xs font-semibold bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-lg transition-colors cursor-pointer"
            >
              {premiumRequestDoc?.status === 'pending'
                ? 'Update Pending Request'
                : 'Request Premium Status'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
