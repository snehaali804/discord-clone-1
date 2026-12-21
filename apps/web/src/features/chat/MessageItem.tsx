import React, { useState, useRef, useEffect } from 'react';
import { Message, SUPPORTED_LANGUAGES } from '@discord-clone/shared';
import { useAuthStore } from '../../stores/authStore';
import { useUIStore } from '../../stores/uiStore';
import { useChatStore } from '../../stores/chatStore';
import { PollCard } from '../polls/PollCard';
import {
  Smile,
  Reply,
  Languages,
  FileText,
  Download,
  X,
  Globe,
  ExternalLink,
  Pencil,
  Trash2,
  AlertTriangle,
  ChevronDown,
  Check,
} from 'lucide-react';

interface MessageItemProps {
  message: Message;
  isGrouped?: boolean;
  dateDivider?: string | null;
  unreadDivider?: boolean;
  highlighted?: boolean;
  onJumpToMessage?: (messageId: string) => void;
}

const QUICK_EMOJIS = ['👍', '❤️', '🔥', '😂', '🎉', '🚀', '👀', '💯', '🙏', '😭', '☕', '💀'];

export const MessageItem: React.FC<MessageItemProps> = ({
  message,
  isGrouped = false,
  dateDivider = null,
  unreadDivider = false,
  highlighted = false,
  onJumpToMessage,
}) => {
  const { user } = useAuthStore();
  const { setReplyingTo, preferredLanguage, setProfilePopover } = useUIStore();
  const {
    toggleReaction,
    translateMessage,
    setActiveTranslationLang,
    translations,
    activeTranslationLang,
    lastTranslationLang,
    translationErrors,
    editMessage,
    deleteMessage,
  } = useChatStore();

  const [isTranslating, setIsTranslating] = useState(false);
  const [sourceLangOverride, setSourceLangOverride] = useState<string>('auto');
  const [showLangMenu, setShowLangMenu] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editContent, setEditContent] = useState(message.content);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);

  const langMenuRef = useRef<HTMLDivElement>(null);
  const emojiPickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setShowLangMenu(false);
      }
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(e.target as Node)) {
        setShowEmojiPicker(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const isAuthor = user?.id === message.senderId;
  const activeLang = activeTranslationLang[message.id] || null;
  const activeTranslation = activeLang ? translations[message.id]?.[activeLang] : null;
  const savedLangKeys = Object.keys(translations[message.id] || {});
  const restoreLang =
    lastTranslationLang[message.id] || savedLangKeys[savedLangKeys.length - 1];
  const translationError = translationErrors[message.id] || null;

  const handleTranslate = async (lang: string, manualSource?: string) => {
    setShowLangMenu(false);
    setIsTranslating(true);
    const chosenSource = manualSource ?? sourceLangOverride;
    try {
      await translateMessage(message.id, lang, chosenSource);
    } catch (_) {
      // Error stored in translationErrors[message.id]
    } finally {
      setIsTranslating(false);
    }
  };

  const handleSaveEdit = async () => {
    const trimmed = editContent.trim();
    if (!trimmed || trimmed === message.content) {
      setIsEditing(false);
      setEditContent(message.content);
      return;
    }
    try {
      await editMessage(message.id, trimmed);
      setIsEditing(false);
    } catch (err) {
      console.error('Failed to edit message:', err);
    }
  };

  const handleDelete = async () => {
    try {
      await deleteMessage(message.id);
    } catch (err) {
      console.error('Failed to delete message:', err);
    }
  };

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const msgDate = new Date(message.createdAt);
  const formattedTime = msgDate.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  const compactTime = msgDate.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  const fullTimestamp = msgDate.toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const isRtlTarget =
    activeTranslation?.targetLanguage === 'ur' || activeTranslation?.targetLanguage === 'ar';

  return (
    <>
      {dateDivider && (
        <div className="flex items-center my-4 px-4 select-none">
          <div className="flex-1 h-[1px] bg-[#3f4147]" />
          <span className="px-2.5 text-[11px] font-semibold text-[#949ba4]">{dateDivider}</span>
          <div className="flex-1 h-[1px] bg-[#3f4147]" />
        </div>
      )}

      {unreadDivider && (
        <div className="flex items-center my-2 px-4 select-none">
          <div className="flex-1 h-[1px] bg-[#f23f43]" />
          <span className="px-2 py-0.5 ml-2 rounded bg-[#f23f43] text-white text-[10px] font-bold uppercase tracking-wider leading-none">
            NEW
          </span>
        </div>
      )}

      <div
        id={`msg-${message.id}`}
        className={`relative group flex flex-col px-4 ${isGrouped && !message.replyTo ? 'py-[2px]' : 'pt-2.5 pb-1 mt-1'
          } hover:bg-[#2e3035] transition-colors ${highlighted ? 'bg-[#5865f2]/15 ring-1 ring-[#5865f2]/40' : ''
          }`}
      >
        {/* Lightbox Image Modal */}
        {lightboxImageUrl && (
          <div
            className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
            onClick={() => setLightboxImageUrl(null)}
          >
            <div
              className="relative max-w-4xl max-h-[90vh] flex flex-col items-center"
              onClick={e => e.stopPropagation()}
            >
              <button
                onClick={() => setLightboxImageUrl(null)}
                className="absolute -top-10 right-0 p-1.5 text-white/70 hover:text-white"
              >
                <X className="w-6 h-6" />
              </button>
              <img
                src={lightboxImageUrl}
                alt="Enlarged attachment"
                className="max-h-[85vh] max-w-full rounded object-contain shadow-2xl"
              />
              <a
                href={lightboxImageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 flex items-center gap-1.5 text-xs text-[#00a8fc] hover:underline"
              >
                <span>Open original in new tab</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        )}

        {/* Discord-style Reply Spine Reference Preview */}
        {message.replyTo && (
          <button
            type="button"
            onClick={() => onJumpToMessage?.(message.replyTo!.id)}
            title="Jump to original message"
            className="flex items-center gap-1.5 text-xs text-[#b5bac1] mb-1 ml-5 text-left hover:text-white transition-colors cursor-pointer"
          >
            <div className="w-7 h-2.5 border-l-2 border-t-2 border-[#4e5058] rounded-tl-md mt-1 shrink-0" />
            <span className="font-semibold text-[#f2f3f5] hover:underline shrink-0">
              @{message.replyTo.sender.displayName}
            </span>
            <span className="truncate max-w-md text-[#b5bac1]">{message.replyTo.content}</span>
          </button>
        )}

        <div className="flex items-start gap-4">
          {/* Avatar OR Compact Hover Gutter Timestamp */}
          {isGrouped && !message.replyTo ? (
            <div
              title={fullTimestamp}
              className="w-10 shrink-0 text-[10px] text-[#949ba4] opacity-0 group-hover:opacity-100 text-right pr-0.5 leading-6 select-none"
            >
              {compactTime.replace(' AM', '').replace(' PM', '')}
            </div>
          ) : (
            <button
              onClick={() => setProfilePopover({ user: message.sender })}
              className="w-10 h-10 rounded-full overflow-hidden shrink-0 mt-0.5 cursor-pointer hover:opacity-90 transition-opacity"
            >
              <img
                src={message.sender.avatar || 'https://api.dicebear.com/7.x/bottts/svg?seed=user'}
                alt={message.sender.displayName}
                className="w-full h-full object-cover"
              />
            </button>
          )}

          {/* Message Content Area */}
          <div className="flex-1 min-w-0">
            {(!isGrouped || message.replyTo) && (
              <div className="flex items-baseline gap-2">
                <button
                  onClick={() => setProfilePopover({ user: message.sender })}
                  className="font-medium text-[15px] text-[#f2f3f5] hover:underline cursor-pointer leading-snug"
                >
                  {message.sender.displayName || message.sender.username}
                </button>
                <span title={fullTimestamp} className="text-[11px] text-[#949ba4] font-normal">
                  {formattedTime}
                </span>
                {message.isEdited && (
                  <span className="text-[10px] text-[#949ba4]">(edited)</span>
                )}
              </div>
            )}

            {/* Inline Edit Mode */}
            {isEditing ? (
              <div className="mt-1">
                <input
                  type="text"
                  autoFocus
                  value={editContent}
                  onChange={e => setEditContent(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') handleSaveEdit();
                    if (e.key === 'Escape') {
                      setIsEditing(false);
                      setEditContent(message.content);
                    }
                  }}
                  className="w-full bg-[#383a40] text-[#f2f3f5] text-sm px-3 py-2 rounded-md outline-none border border-[#5865f2]"
                />
                <div className="text-[11px] text-[#949ba4] mt-1">
                  escape to{' '}
                  <button
                    onClick={() => {
                      setIsEditing(false);
                      setEditContent(message.content);
                    }}
                    className="text-[#00a8fc] hover:underline"
                  >
                    cancel
                  </button>{' '}
                  • enter to{' '}
                  <button onClick={handleSaveEdit} className="text-[#00a8fc] hover:underline">
                    save
                  </button>
                </div>
              </div>
            ) : (
              message.content && (
                <div className="text-[15px] text-[#dbdee1] leading-[1.375rem] break-words whitespace-pre-wrap select-text">
                  <div>
                    {message.content}
                    {isGrouped && !message.replyTo && message.isEdited && (
                      <span className="text-[10px] text-[#949ba4] ml-1.5">(edited)</span>
                    )}
                    {!activeTranslation && restoreLang && (
                      <button
                        onClick={() => setActiveTranslationLang(message.id, restoreLang)}
                        className="ml-2 text-xs text-[#00a8fc] hover:underline"
                      >
                        (View Translation)
                      </button>
                    )}
                  </div>

                  {/* Translation Error Banner */}
                  {translationError && (
                    <div className="mt-1.5 bg-[#f23f43]/10 border border-[#f23f43]/30 rounded-md px-3 py-2 text-xs text-[#f23f43] flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{translationError}</span>
                      </span>
                      <button
                        onClick={() => setActiveTranslationLang(message.id, null)}
                        className="text-[#b5bac1] hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Active Translation Result Card */}
                  {activeTranslation && (
                    <div className="mt-1.5 bg-[#2b2d31] p-2.5 rounded-md border border-[#35373c] max-w-2xl">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#949ba4] mb-1.5 pb-1.5 border-b border-[#35373c]">
                        <span className="flex items-center gap-1.5 text-[#5865f2] font-semibold">
                          <Globe className="w-3.5 h-3.5" />
                          <span>
                            {activeTranslation.unsupported
                              ? `Translation Unavailable (${activeTranslation.targetLanguage.toUpperCase()})`
                              : activeTranslation.isSameLanguage
                                ? `Already in ${activeTranslation.targetLanguage.toUpperCase()}`
                                : `Translated (${activeTranslation.sourceLanguage.toUpperCase()} → ${activeTranslation.targetLanguage.toUpperCase()})`}
                          </span>
                          {!activeTranslation.unsupported && (
                            <span className="text-[#80848e] font-normal">
                              • {activeTranslation.provider}
                              {activeTranslation.fromCache ? ' • cached' : ''}
                            </span>
                          )}
                        </span>

                        <div className="flex flex-wrap items-center gap-2">
                          <label className="flex items-center gap-1 text-[10px] text-[#949ba4]">
                            <span>From:</span>
                            <select
                              value={sourceLangOverride}
                              onChange={e => {
                                const nextSrc = e.target.value;
                                setSourceLangOverride(nextSrc);
                                handleTranslate(activeTranslation.targetLanguage, nextSrc);
                              }}
                              className="bg-[#1e1f22] text-[#dbdee1] rounded px-1 py-0.5 text-[10px] outline-none border border-[#35373c] cursor-pointer"
                            >
                              <option value="auto">Auto</option>
                              {SUPPORTED_LANGUAGES.map(s => (
                                <option key={s.code} value={s.code}>
                                  {s.code.toUpperCase()}
                                </option>
                              ))}
                            </select>
                          </label>
                          <div className="flex items-center gap-1">
                            {SUPPORTED_LANGUAGES.map(l => (
                              <button
                                key={l.code}
                                onClick={() => handleTranslate(l.code)}
                                disabled={isTranslating}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase transition-colors cursor-pointer ${activeTranslation.targetLanguage === l.code
                                  ? 'bg-[#5865f2] text-white'
                                  : 'bg-[#1e1f22] text-[#949ba4] hover:text-white'
                                  }`}
                              >
                                {l.code}
                              </button>
                            ))}
                          </div>
                          <button
                            onClick={() => setActiveTranslationLang(message.id, null)}
                            className="hover:underline text-[11px] text-[#b5bac1] hover:text-white cursor-pointer"
                          >
                            Show Original
                          </button>
                        </div>
                      </div>

                      {activeTranslation.unsupported || activeTranslation.providerUnavailable ? (
                        <div className="flex items-start gap-2 text-xs text-[#f0b232]">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>
                            {activeTranslation.error ||
                              'No external translation result available for this text. Configure GOOGLE_TRANSLATION_API_KEY in apps/api/.env for dedicated cloud translation.'}
                          </span>
                        </div>
                      ) : (
                        <p
                          dir={isRtlTarget ? 'rtl' : 'ltr'}
                          lang={activeTranslation.targetLanguage}
                          className={`text-[#f2f3f5] ${isRtlTarget ? 'rtl-translation text-base' : 'text-sm leading-relaxed'
                            }`}
                        >
                          {activeTranslation.translatedText}
                        </p>
                      )}
                      <div className="mt-1.5 pt-1 border-t border-[#35373c]/60 text-[10px] text-[#80848e]">
                        Privacy: Messages translated externally may be transmitted to the configured translation provider.
                      </div>
                    </div>
                  )}
                </div>
              )
            )}

            {/* File and Image Attachments */}
            {message.attachments && message.attachments.length > 0 && (
              <div className="flex flex-col gap-2 mt-2">
                {message.attachments.map(att => {
                  const isImage = (att.mimeType || '').startsWith('image/');
                  const downloadUrl =
                    att.url && att.url.startsWith('/')
                      ? att.url
                      : `/api/attachments/${att.id}/download`;

                  if (isImage) {
                    return (
                      <div
                        key={att.id}
                        className="relative group/att max-w-sm rounded-lg overflow-hidden border border-[#202225] bg-[#2b2d31]"
                      >
                        <img
                          src={downloadUrl}
                          alt={att.originalName}
                          onClick={() => setLightboxImageUrl(downloadUrl)}
                          className="max-h-72 w-auto object-contain cursor-pointer hover:opacity-95 transition-opacity"
                          loading="lazy"
                        />
                      </div>
                    );
                  }

                  return (
                    <div
                      key={att.id}
                      className="flex items-center justify-between p-3 rounded-lg bg-[#2b2d31] border border-[#202225] max-w-md"
                    >
                      <div className="flex items-center gap-3 truncate">
                        <div className="p-2 rounded bg-[#1e1f22] text-[#5865f2] shrink-0">
                          <FileText className="w-6 h-6" />
                        </div>
                        <div className="flex flex-col truncate">
                          <a
                            href={downloadUrl}
                            download={att.originalName}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sm font-medium text-[#00a8fc] hover:underline truncate"
                          >
                            {att.originalName}
                          </a>
                          <span className="text-[11px] text-[#949ba4]">
                            {formatFileSize(att.sizeBytes)}
                          </span>
                        </div>
                      </div>
                      <a
                        href={downloadUrl}
                        download={att.originalName}
                        title="Download file"
                        className="p-2 rounded hover:bg-[#35373c] text-[#b5bac1] hover:text-white transition-colors shrink-0 ml-2"
                      >
                        <Download className="w-5 h-5" />
                      </a>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Attached Poll */}
            {message.poll && <PollCard poll={message.poll} />}

            {/* Reaction Pills */}
            {message.reactions && message.reactions.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1.5">
                {Object.entries(
                  message.reactions.reduce<Record<string, { count: number; users: string[] }>>(
                    (acc, r) => {
                      if (!acc[r.emoji]) acc[r.emoji] = { count: 0, users: [] };
                      acc[r.emoji].count += 1;
                      acc[r.emoji].users.push(r.userId);
                      return acc;
                    },
                    {}
                  )
                ).map(([emoji, data]) => {
                  const hasReacted = user && data.users.includes(user.id);
                  return (
                    <button
                      key={emoji}
                      onClick={() => toggleReaction(message.id, emoji)}
                      className={`flex items-center gap-1.5 px-1.5 py-0.5 rounded-md text-xs border transition-colors cursor-pointer ${hasReacted
                        ? 'bg-[#3c4270] border-[#5865f2] text-white'
                        : 'bg-[#2b2d31] border-transparent hover:border-[#4e5058] text-[#b5bac1]'
                        }`}
                    >
                      <span>{emoji}</span>
                      <span className="font-semibold text-[11px]">{data.count}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Discord-style Floating Message Hover Action Toolbar */}
        <div className="absolute right-4 -top-4 hidden group-hover:flex items-center bg-[#313338] border border-[#202225] rounded-md shadow-md z-20">
          {/* Quick Reactions */}
          {QUICK_EMOJIS.slice(0, 3).map(emoji => (
            <button
              key={emoji}
              onClick={() => toggleReaction(message.id, emoji)}
              title={`React with ${emoji}`}
              className="p-1.5 hover:bg-[#35373c] text-sm transition-colors cursor-pointer"
            >
              {emoji}
            </button>
          ))}

          {/* More Emoji Picker */}
          <div className="relative" ref={emojiPickerRef}>
            <button
              onClick={() => setShowEmojiPicker(v => !v)}
              title="Add Reaction"
              className="p-1.5 hover:bg-[#35373c] text-[#b5bac1] hover:text-white transition-colors cursor-pointer"
            >
              <Smile className="w-4 h-4" />
            </button>
            {showEmojiPicker && (
              <div className="absolute right-0 top-8 bg-[#111214] border border-[#202225] rounded-lg p-2 shadow-2xl grid grid-cols-6 gap-1 w-48 z-50">
                {QUICK_EMOJIS.map(em => (
                  <button
                    key={em}
                    onClick={() => {
                      toggleReaction(message.id, em);
                      setShowEmojiPicker(false);
                    }}
                    className="p-1.5 rounded hover:bg-[#35373c] text-base transition-colors cursor-pointer"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="w-[1px] h-5 bg-[#202225]" />

          {/* Translate + Target Language Selector */}
          <div className="relative flex items-center" ref={langMenuRef}>
            <button
              onClick={() => handleTranslate(preferredLanguage)}
              title={`Translate to ${preferredLanguage.toUpperCase()}`}
              disabled={isTranslating}
              className="p-1.5 hover:bg-[#35373c] text-[#b5bac1] hover:text-[#5865f2] transition-colors cursor-pointer disabled:opacity-50"
            >
              <Languages className="w-4 h-4" />
            </button>
            <button
              onClick={() => setShowLangMenu(v => !v)}
              title="Choose target language"
              className="py-1.5 px-1 hover:bg-[#35373c] text-[#949ba4] hover:text-white transition-colors cursor-pointer"
            >
              <ChevronDown className="w-3 h-3" />
            </button>

            {showLangMenu && (
              <div className="absolute right-0 top-8 bg-[#111214] border border-[#202225] rounded-md p-1 shadow-2xl w-44 z-50">
                <div className="px-2 py-1 text-[10px] font-bold uppercase text-[#949ba4]">
                  Translate Message
                </div>
                {SUPPORTED_LANGUAGES.map(lang => (
                  <button
                    key={lang.code}
                    onClick={() => handleTranslate(lang.code)}
                    className="w-full flex items-center justify-between px-2 py-1.5 rounded text-xs text-[#dbdee1] hover:bg-[#5865f2] hover:text-white transition-colors cursor-pointer"
                  >
                    <span>
                      {lang.name} <span className="opacity-75">({lang.nativeName})</span>
                    </span>
                    {preferredLanguage === lang.code && <Check className="w-3 h-3" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Reply Button */}
          <button
            onClick={() =>
              setReplyingTo({
                id: message.id,
                senderName: message.sender.displayName || message.sender.username,
                content: message.content,
              })
            }
            title="Reply"
            className="p-1.5 hover:bg-[#35373c] text-[#b5bac1] hover:text-white transition-colors cursor-pointer"
          >
            <Reply className="w-4 h-4" />
          </button>

          {/* Edit & Delete for Author */}
          {isAuthor && (
            <>
              <button
                onClick={() => {
                  setEditContent(message.content);
                  setIsEditing(true);
                }}
                title="Edit"
                className="p-1.5 hover:bg-[#35373c] text-[#b5bac1] hover:text-white transition-colors cursor-pointer"
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                onClick={handleDelete}
                title="Delete"
                className="p-1.5 hover:bg-[#35373c] text-[#b5bac1] hover:text-[#f23f43] transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
};
