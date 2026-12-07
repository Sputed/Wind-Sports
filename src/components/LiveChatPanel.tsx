import { useEffect, useRef, useState } from 'react';
import { Lock, Pin, Send, Trash2 } from 'lucide-react';
import type { ChatMessageItem } from '../types/stream';

interface LiveChatPanelProps {
  messages: ChatMessageItem[];
  viewerCount: number;
  isPrivate: boolean;
  hasUnlockedKey: boolean;
  isBroadcaster: boolean;
  isPremiumFollower: boolean;
  currentUid: string | null;
  wsConnected: boolean;
  onSendMessage: (text: string) => Promise<void>;
  onPinMessage: (messageId: string, pinned: boolean) => void;
  onDeleteMessage: (messageId: string) => void;
  onSignIn: () => void;
}

export function LiveChatPanel({
  messages,
  viewerCount,
  isPrivate,
  hasUnlockedKey,
  isBroadcaster,
  isPremiumFollower,
  currentUid,
  wsConnected,
  onSendMessage,
  onPinMessage,
  onDeleteMessage,
  onSignIn,
}: LiveChatPanelProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  const pinnedMessage = messages.find((m) => m.pinned);
  const canDecryptPrivate = !isPrivate || isBroadcaster || (isPremiumFollower && hasUnlockedKey);

  useEffect(() => {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      await onSendMessage(trimmed);
      setDraft('');
    } finally {
      setSending(false);
    }
  };

  return (
    <aside className="bg-[#13161D] border border-white/8 rounded-xl flex flex-col h-[560px] lg:h-[calc(100vh-140px)] lg:min-h-[580px] lg:max-h-[780px]">
      {/* Chat Header */}
      <div className="px-5 py-4 border-b border-white/8 flex items-center justify-between gap-4 shrink-0">
        <div>
          <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
            Live Chat
          </h2>
          <p className="text-xs text-[#9BA1AE] mt-0.5">
            {isPrivate ? 'AES-256-GCM Encrypted' : 'Real-Time Channel'} ·{' '}
            <span className="font-mono tabular-nums">{viewerCount} online</span>
          </p>
        </div>
        <span className="text-xs font-medium text-[#9BA1AE]">
          {wsConnected ? 'Connected' : 'Reconnecting'}
        </span>
      </div>

      {/* Pinned Broadcast Message */}
      {pinnedMessage && canDecryptPrivate && (
        <div className="px-5 py-3 bg-[#1A1E28] border-b border-white/8 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-amber-400 mb-0.5">
              Pinned by {pinnedMessage.senderName}
            </p>
            <p className="text-xs text-[#F4F5F7] break-words">
              {pinnedMessage.isEncrypted
                ? pinnedMessage.decryptedText || '[Encrypted Message]'
                : pinnedMessage.text}
            </p>
          </div>
          {isBroadcaster && (
            <button
              type="button"
              onClick={() => onPinMessage(pinnedMessage.id, false)}
              aria-label="Unpin message"
              className="text-[#9BA1AE] hover:text-[#F4F5F7] p-1 cursor-pointer shrink-0"
            >
              <Pin className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Message List */}
      <div
        ref={listRef}
        className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-3.5"
      >
        {!canDecryptPrivate ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-4">
            <Lock className="w-6 h-6 text-amber-400 mb-3" />
            <p className="text-sm font-medium text-[#F4F5F7] mb-1">
              Encrypted Private Chat
            </p>
            <p className="text-xs text-[#9BA1AE] leading-relaxed">
              Messages in private broadcasts are encrypted with the stream session key. Request premium access to participate.
            </p>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-4">
            <p className="text-sm font-medium text-[#F4F5F7] mb-1">
              No messages yet
            </p>
            <p className="text-xs text-[#9BA1AE]">
              Say hello to the stage. Messages sync in real time.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const displayText = msg.isEncrypted
              ? msg.decryptionFailed
                ? 'Unable to decrypt with current key'
                : msg.decryptedText || msg.text
              : msg.text;
            const timeLabel = new Date(msg.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });
            const canDelete = isBroadcaster || (currentUid && msg.senderUid === currentUid);

            return (
              <div
                key={msg.id}
                className="group flex items-start justify-between gap-2 text-sm leading-snug"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2 mb-0.5">
                    <span
                      className={`text-xs font-semibold truncate ${
                        msg.senderRole === 'broadcaster'
                          ? 'text-rose-400'
                          : msg.senderRole === 'premium'
                          ? 'text-emerald-400'
                          : 'text-[#C4C9D4]'
                      }`}
                    >
                      {msg.senderName}
                    </span>
                    {msg.senderRole !== 'viewer' && (
                      <span className="text-[11px] text-[#9BA1AE]">
                        {msg.senderRole === 'broadcaster' ? 'Broadcaster' : 'Premium'}
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-[#6B7280] tabular-nums ml-auto shrink-0">
                      {timeLabel}
                    </span>
                  </div>
                  <p className="text-[13px] text-[#E5E7EB] break-words leading-relaxed">
                    {displayText}
                  </p>
                </div>

                {(isBroadcaster || canDelete) && (
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                    {isBroadcaster && (
                      <button
                        type="button"
                        onClick={() => onPinMessage(msg.id, !msg.pinned)}
                        aria-label={msg.pinned ? 'Unpin message' : 'Pin message'}
                        className="p-1 text-[#9BA1AE] hover:text-amber-400 cursor-pointer"
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => onDeleteMessage(msg.id)}
                        aria-label="Remove message"
                        className="p-1 text-[#9BA1AE] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Message Composer */}
      <div className="p-4 border-t border-white/8 shrink-0">
        {!currentUid ? (
          <button
            type="button"
            onClick={onSignIn}
            className="w-full py-2.5 px-4 text-xs font-semibold bg-[#1A1E28] hover:bg-[#232836] border border-white/10 text-[#F4F5F7] rounded-lg transition-colors cursor-pointer"
          >
            Sign In with Google to Chat
          </button>
        ) : !canDecryptPrivate ? (
          <div className="text-center text-xs text-[#9BA1AE] py-2">
            Premium key grant required to send messages
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={draft}
                maxLength={500}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  isPrivate
                    ? 'Send encrypted message...'
                    : 'Send message to stage...'
                }
                className="flex-1 min-w-0 bg-[#0B0D11] border border-white/12 focus:border-rose-500 rounded-lg px-3.5 py-2.5 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                aria-label="Send message"
                className="px-4 py-2.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </div>
            <div className="flex items-center justify-between text-[11px] text-[#6B7280] px-1">
              <span>{isPrivate ? 'End-to-end encrypted' : 'Public live chat'}</span>
              <span className="font-mono tabular-nums">{draft.length}/500</span>
            </div>
          </form>
        )}
      </div>
    </aside>
  );
}
