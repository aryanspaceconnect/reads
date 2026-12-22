import { useEffect, useState, type FormEvent } from 'react';
import { BookOpen, KeyRound, Lock, RotateCcw, Trash2, Unlock, X } from 'lucide-react';
import type { BookRecord } from '../types';
import { computeProgressPercent } from '../utils/readerMath';
import { Squircle } from './Squircle';

interface ArchiveDialogProps {
  isSignedIn: boolean;
  configured: boolean;
  unlocked: boolean;
  archiveCount: number;
  archivedBooks: BookRecord[];
  isLoading: boolean;
  pendingArchiveBookTitle?: string | null;
  errorMessage: string | null;
  onSignIn: () => void;
  onSetupPassword: (password: string) => Promise<void>;
  onUnlock: (password: string) => Promise<void>;
  onLock: () => Promise<void>;
  onChangePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  onOpenBook: (book: BookRecord) => void;
  onRestoreBook: (bookId: string) => Promise<void>;
  onDeleteBook: (bookId: string) => Promise<void>;
  onClose: () => void;
}

export function ArchiveDialog({
  isSignedIn,
  configured,
  unlocked,
  archiveCount,
  archivedBooks,
  isLoading,
  pendingArchiveBookTitle,
  errorMessage,
  onSignIn,
  onSetupPassword,
  onUnlock,
  onLock,
  onChangePassword,
  onOpenBook,
  onRestoreBook,
  onDeleteBook,
  onClose,
}: ArchiveDialogProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [changingPw, setChangingPw] = useState(false);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    setLocalError(null);
  }, [errorMessage, unlocked, configured]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const displayedError = localError || errorMessage;

  const handleSetup = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (password.length < 6) {
      setLocalError('Use at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setLocalError('Passwords do not match.');
      return;
    }
    setIsSubmitting(true);
    try {
      await onSetupPassword(password);
      setPassword('');
      setConfirmPassword('');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!password) {
      setLocalError('Enter your password.');
      return;
    }
    setIsSubmitting(true);
    try {
      await onUnlock(password);
      setPassword('');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleChangePw = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (newPw.length < 6) {
      setLocalError('New password needs at least 6 characters.');
      return;
    }
    setIsSubmitting(true);
    try {
      await onChangePassword(currentPw, newPw);
      setCurrentPw('');
      setNewPw('');
      setChangingPw(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        aria-label="Close archive"
        onClick={onClose}
        className="morph-backdrop fixed inset-0 z-40 cursor-default bg-black/45 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-label="Archive"
        className="morph-sheet fixed z-50 bottom-2.5 left-2.5 right-2.5 md:bottom-auto md:left-1/2 md:right-auto md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:w-[420px] origin-bottom md:origin-center"
      >
        <Squircle
          radius={24}
          smoothing={0.68}
          strokeColor="var(--border-hairline)"
          strokeWidth={1}
          innerClassName="bg-[var(--bg-surface)] text-[var(--ink-primary)] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] max-h-[82vh] flex flex-col gap-4 overflow-y-auto"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {unlocked ? (
                <Unlock className="w-4 h-4 text-[var(--accent)] shrink-0" />
              ) : (
                <Lock className="w-4 h-4 text-[var(--ink-secondary)] shrink-0" />
              )}
              <h2 className="text-sm font-medium text-[var(--ink-primary)] truncate">
                Archive
                {configured && !unlocked && archiveCount > 0 && (
                  <span className="ml-2 text-xs text-[var(--ink-muted)] tabular-nums font-normal">
                    {archiveCount}
                  </span>
                )}
              </h2>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {unlocked && (
                <>
                  <button
                    type="button"
                    onClick={() => setChangingPw((v) => !v)}
                    aria-label="Change password"
                    title="Change password"
                    className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void onLock()}
                    className="min-h-[32px] px-2.5 flex items-center gap-1.5 rounded-lg text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
                  >
                    <Lock className="w-3 h-3" />
                    <span>Lock</span>
                  </button>
                </>
              )}
              <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="min-w-[32px] min-h-[32px] -mr-1 flex items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {pendingArchiveBookTitle && !unlocked && (
            <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
              {configured
                ? `Unlock Archive to lock "${pendingArchiveBookTitle}".`
                : `Set a password to lock "${pendingArchiveBookTitle}" on the server.`}
            </p>
          )}

          {displayedError && (
            <div role="alert" className="text-xs text-[var(--danger)] px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--danger)]/40">
              {displayedError}
            </div>
          )}

          {!isSignedIn ? (
            <div className="space-y-4 py-2">
              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                Archive locks PDFs on the server behind a password. Sign in to enable it across your devices.
              </p>
              <button
                type="button"
                onClick={onSignIn}
                className="w-full min-h-[42px] rounded-xl bg-[var(--ink-primary)] text-[var(--ink-inverse)] text-xs font-medium hover:opacity-90 active:scale-[0.99] transition-all"
              >
                Sign in
              </button>
            </div>
          ) : isLoading ? (
            <p className="text-xs text-[var(--ink-secondary)] py-6 text-center">Checking archive…</p>
          ) : !configured ? (
            <form onSubmit={handleSetup} className="space-y-3">
              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                Choose a password for your locked server archive. There is no recovery backdoor.
              </p>
              <input
                type="password"
                autoFocus
                autoComplete="new-password"
                placeholder="New password (6+ chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full min-h-[42px] px-3.5 text-sm rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent)]"
              />
              <input
                type="password"
                autoComplete="new-password"
                placeholder="Confirm password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full min-h-[42px] px-3.5 text-sm rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[42px] rounded-xl bg-[var(--ink-primary)] text-[var(--ink-inverse)] text-xs font-medium hover:opacity-90 disabled:opacity-50 transition-all"
              >
                {isSubmitting ? 'Saving…' : 'Set password & unlock'}
              </button>
            </form>
          ) : !unlocked ? (
            <form onSubmit={handleUnlock} className="space-y-3">
              <input
                type="password"
                autoFocus
                autoComplete="current-password"
                placeholder="Archive password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full min-h-[42px] px-3.5 text-sm rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[42px] rounded-xl bg-[var(--ink-primary)] text-[var(--ink-inverse)] text-xs font-medium hover:opacity-90 disabled:opacity-50 transition-all"
              >
                {isSubmitting ? 'Checking…' : 'Unlock'}
              </button>
            </form>
          ) : changingPw ? (
            <form onSubmit={handleChangePw} className="space-y-3">
              <div className="text-xs font-medium text-[var(--ink-secondary)]">Change password</div>
              <input
                type="password"
                autoFocus
                autoComplete="current-password"
                placeholder="Current password"
                value={currentPw}
                onChange={(e) => setCurrentPw(e.target.value)}
                className="w-full min-h-[40px] px-3.5 text-sm rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent)]"
              />
              <input
                type="password"
                autoComplete="new-password"
                placeholder="New password (6+ chars)"
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                className="w-full min-h-[40px] px-3.5 text-sm rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent)]"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setChangingPw(false)}
                  className="flex-1 min-h-[40px] rounded-xl border border-[var(--border-strong)] text-xs text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 min-h-[40px] rounded-xl bg-[var(--ink-primary)] text-[var(--ink-inverse)] text-xs font-medium hover:opacity-90 disabled:opacity-50 transition-all"
                >
                  Update
                </button>
              </div>
            </form>
          ) : archivedBooks.length === 0 ? (
            <div className="py-8 text-center space-y-1.5">
              <p className="text-sm text-[var(--ink-primary)]">Archive is empty</p>
              <p className="text-xs text-[var(--ink-muted)]">
                Long-press any book in your library to move it here.
              </p>
            </div>
          ) : (
            <ul className="space-y-2 max-h-[50vh] overflow-y-auto pr-0.5">
              {archivedBooks.map((book) => {
                const pct = computeProgressPercent(book.currentPage, book.pageCount);
                const confirming = confirmDeleteId === book.id;
                return (
                  <li
                    key={book.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onOpenBook(book);
                        onClose();
                      }}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left focus-visible:outline-1 focus-visible:outline-[var(--accent)] rounded-lg"
                    >
                      <BookOpen className="w-4 h-4 text-[var(--ink-secondary)] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[var(--ink-primary)] truncate">
                          {book.title}
                        </div>
                        <div className="text-[11px] text-[var(--ink-muted)] tabular-nums">
                          {book.currentPage}/{book.pageCount} · {pct}%
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Restore ${book.title}`}
                        title="Restore to library"
                        onClick={() => void onRestoreBook(book.id)}
                        className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                      {confirming ? (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            void onDeleteBook(book.id);
                          }}
                          className="min-h-[32px] px-2 rounded-lg bg-[var(--danger)]/15 text-[var(--danger)] text-[11px] font-medium"
                        >
                          Delete
                        </button>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Delete ${book.title}`}
                          title="Delete permanently"
                          onClick={() => setConfirmDeleteId(book.id)}
                          className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-elevated)] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Squircle>
      </div>
    </>
  );
}
