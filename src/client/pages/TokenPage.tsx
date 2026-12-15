import React, { useEffect, useRef, useState } from 'react';
import { AudioLines, RadioTower, RotateCcw } from 'lucide-react';
import { fetchApiToken, generateApiToken, updateApiToken } from '../services/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from 'cn';

export default function TokenPage() {
  const [token, setToken] = useState('');
  const [draftToken, setDraftToken] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    fetchApiToken().then((loaded) => {
      setToken(loaded);
      setDraftToken(loaded);
    });

    return () => {
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const showError = (msg: string) => {
    setErrorMessage(msg);
    setTimeout(() => setErrorMessage(null), 3000);
  };

  const clearCopiedState = () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    setIsCopied(false);
  };

  const handleCopyToken = async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      clearCopiedState();
      setIsCopied(true);
      copyTimerRef.current = setTimeout(() => {
        setIsCopied(false);
      }, 1600);
    } catch {
      showError('Failed to copy token to clipboard');
    }
  };

  const handleInputClick = () => {
    if (isEditing) return;
    if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
    clickTimerRef.current = setTimeout(() => {
      if (!isEditing) {
        void handleCopyToken();
      }
    }, 200);
  };

  const enterEditMode = () => {
    if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
    clearCopiedState();
    setDraftToken(token);
    setIsEditing(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const exitEditMode = async (commit: boolean) => {
    if (!isEditing) return;
    setIsEditing(false);

    const trimmed = draftToken.trim();
    if (!commit || !trimmed || trimmed === token) {
      setDraftToken(token);
      return;
    }

    setLoading(true);
    try {
      const saved = await updateApiToken(trimmed);
      setToken(saved);
      setDraftToken(saved);
    } catch {
      setDraftToken(token);
      showError('Failed to save custom token');
    } finally {
      setLoading(false);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isEditing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      void exitEditMode(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      void exitEditMode(false);
    }
  };

  const handleResetToken = async () => {
    clearCopiedState();
    setIsEditing(false);
    setLoading(true);
    try {
      const newToken = await generateApiToken();
      setToken(newToken);
      setDraftToken(newToken);
    } catch {
      showError('Failed to reset token');
    } finally {
      setLoading(false);
    }
  };

  const endpointUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/listenbrainz/1/submit-listens`
      : '/api/listenbrainz/1/submit-listens';

  return (
    <div className="flex flex-col gap-8">
      {errorMessage && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
        >
          {errorMessage}
        </div>
      )}

      {/* Ingestion API Token Section */}
      <section
        aria-labelledby="ingestion-token-heading"
        className="flex flex-col gap-6 border-b border-border pb-8"
      >
        <h2
          id="ingestion-token-heading"
          className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground"
        >
          Ingestion API Token
        </h2>

        {/* Interactive Token Input + Reset */}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="api-token-input"
            className="text-sm font-medium text-foreground"
          >
            Authentication Token
          </label>
          <div className="flex items-center gap-2">
            <Input
              ref={inputRef}
              id="api-token-input"
              type="text"
              readOnly={!isEditing}
              disabled={loading}
              value={isCopied ? '✓ Copied' : isEditing ? draftToken : token}
              onChange={(e) => setDraftToken(e.target.value)}
              onClick={handleInputClick}
              onDoubleClick={enterEditMode}
              onKeyDown={handleInputKeyDown}
              onBlur={() => void exitEditMode(true)}
              title="Click to copy, double-click to edit"
              className={cn(
                'h-9 flex-1 font-mono text-[13px] transition-colors',
                isCopied
                  ? 'border-emerald-400 bg-emerald-400 font-semibold text-emerald-950 dark:bg-emerald-400'
                  : isEditing
                    ? 'cursor-text border-ring bg-card text-foreground'
                    : 'cursor-pointer select-all bg-card text-foreground'
              )}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleResetToken()}
              disabled={loading}
              className="h-9 shrink-0 gap-2 bg-card px-4 hover:bg-secondary"
            >
              <RotateCcw className={cn('size-4', loading && 'animate-spin')} aria-hidden="true" />
              <span>Reset</span>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Click to copy, double-click to edit custom token.
          </p>
        </div>

        {/* ListenBrainz API Endpoint Code Block */}
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-foreground">
            ListenBrainz Compatible Endpoint
          </span>
          <div className="flex flex-col gap-1 overflow-x-auto rounded-md border border-border bg-card p-4">
            <code className="font-mono text-[13px] text-foreground">
              POST {endpointUrl}
            </code>
            <code className="font-mono text-xs text-muted-foreground">
              Authorization: Token {token || '<your-token>'}
            </code>
          </div>
        </div>
      </section>

      {/* Upstream Forwarding Services Section */}
      <section aria-labelledby="upstream-services-heading" className="flex flex-col gap-4">
        <h2
          id="upstream-services-heading"
          className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground"
        >
          Forward to upstream
        </h2>

        <ul className="divide-y divide-border">
          {/* Last.fm Row */}
          <li className="flex items-center justify-between gap-4 py-4">
            <div className="flex items-center gap-4">
              <AudioLines className="size-4 text-muted-foreground" aria-hidden="true" />
              <span className="text-sm font-semibold text-foreground">Last.fm</span>
              <span className="inline-flex h-5 items-center rounded-sm border border-border bg-secondary px-2 font-mono text-[11px] text-muted-foreground">
                Not linked
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => alert('Last.fm OAuth flow integration is ready to be linked.')}
              className="h-8 px-4"
            >
              Connect
            </Button>
          </li>

          {/* ListenBrainz Row */}
          <li className="flex items-center justify-between gap-4 py-4">
            <div className="flex items-center gap-4">
              <RadioTower className="size-4 text-muted-foreground" aria-hidden="true" />
              <span className="text-sm font-semibold text-foreground">ListenBrainz</span>
              <span className="inline-flex h-5 items-center rounded-sm border border-border bg-secondary px-2 font-mono text-[11px] text-muted-foreground">
                Not linked
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => alert('ListenBrainz User Token configuration dialog ready.')}
              className="h-8 px-4"
            >
              Connect
            </Button>
          </li>
        </ul>
      </section>
    </div>
  );
}
