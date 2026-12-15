import React, { useEffect, useRef, useState } from 'react';
import { AudioLines, RadioTower, RotateCcw } from 'lucide-react';
import {
  disconnectLastFm,
  fetchApiToken,
  fetchLastFmAuthUrl,
  fetchLastFmStatus,
  generateApiToken,
  updateApiToken,
  type LastFmStatus,
} from '../services/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from 'cn';

function getInitialLastFmCallbackError(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const params = new URLSearchParams(window.location.search);
  if (params.get('lastfm') !== 'error') {
    return null;
  }
  const reason = params.get('reason');
  return reason === 'invalid_callback'
    ? 'Last.fm authorization callback was invalid. Please try again.'
    : 'Failed to connect Last.fm account. Please try again.';
}

export default function TokenPage() {
  const [token, setToken] = useState('');
  const [draftToken, setDraftToken] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(getInitialLastFmCallbackError);
  const [lastFmStatus, setLastFmStatus] = useState<LastFmStatus | null>(null);
  const [lastFmBusy, setLastFmBusy] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const enteredEditAtRef = useRef<number>(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    fetchApiToken().then((loaded) => {
      setToken(loaded);
      setDraftToken(loaded);
    });

    fetchLastFmStatus()
      .then((status) => {
        setLastFmStatus(status);
      })
      .catch(() => {
        setLastFmStatus({ configured: false, connected: false });
      });

    // Clean OAuth callback query params after mount without losing StrictMode initial error state
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('lastfm') || url.searchParams.has('reason')) {
        url.searchParams.delete('lastfm');
        url.searchParams.delete('reason');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    }

    return () => {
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

  const enterEditMode = () => {
    clearCopiedState();
    setDraftToken(token);
    setIsEditing(true);
    enteredEditAtRef.current = Date.now();
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const handleInputClick = () => {
    if (isEditing) return;
    enterEditMode();
  };

  const handleInputDoubleClick = () => {
    // Allow normal word selection if the user is already actively editing modified text
    const isFreshDoubleClick =
      !isEditing ||
      draftToken === token ||
      Date.now() - enteredEditAtRef.current < 400;

    if (!isFreshDoubleClick) return;

    setIsEditing(false);
    setDraftToken(token);
    inputRef.current?.blur();
    void handleCopyToken();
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

  const handleConnectLastFm = async () => {
    setLastFmBusy(true);
    try {
      const authUrl = await fetchLastFmAuthUrl();
      window.location.assign(authUrl);
    } catch (error) {
      showError(error instanceof Error ? error.message : 'Failed to start Last.fm authorization');
      setLastFmBusy(false);
    }
  };

  const handleDisconnectLastFm = async () => {
    setLastFmBusy(true);
    try {
      await disconnectLastFm();
      const updated = await fetchLastFmStatus();
      setLastFmStatus(updated);
    } catch {
      showError('Failed to disconnect Last.fm account');
    } finally {
      setLastFmBusy(false);
    }
  };

  const lastFmStatusLabel = !lastFmStatus
    ? 'Checking...'
    : !lastFmStatus.configured
      ? 'Not configured'
      : lastFmStatus.connected && lastFmStatus.invalid
        ? lastFmStatus.username
          ? `Reconnect · ${lastFmStatus.username}`
          : 'Reconnect required'
        : lastFmStatus.connected
          ? `Connected · ${lastFmStatus.username}`
          : 'Not linked';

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
              onDoubleClick={handleInputDoubleClick}
              onKeyDown={handleInputKeyDown}
              onBlur={() => void exitEditMode(true)}
              title="Click to edit, double-click to copy"
              className={cn(
                'h-9 flex-1 font-mono text-[13px] transition-colors',
                isCopied
                  ? 'border-emerald-400 bg-emerald-400 font-semibold text-emerald-950 dark:bg-emerald-400'
                  : isEditing
                    ? 'cursor-text border-ring bg-card text-foreground'
                    : 'cursor-text bg-card text-foreground'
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
        </div>

        {/* ListenBrainz API Endpoint Code Block */}
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-foreground">
            ListenBrainz Compatible Endpoint
          </span>
          <div className="flex flex-col overflow-x-auto rounded-md border border-border bg-card p-2">
            <code className="h-9 flex-1 font-mono text-[13px] transition-colors">
              {endpointUrl}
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
              <span
                className={cn(
                  'inline-flex h-5 items-center rounded-sm border px-2 font-mono text-[11px]',
                  lastFmStatus?.connected && !lastFmStatus.invalid
                    ? 'border-emerald-400/50 bg-emerald-400/15 text-emerald-700 dark:text-emerald-300'
                    : lastFmStatus?.invalid
                      ? 'border-destructive/40 bg-destructive/10 text-destructive'
                      : 'border-border bg-secondary text-muted-foreground'
                )}
              >
                {lastFmStatusLabel}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {lastFmStatus?.connected && !lastFmStatus.invalid ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={lastFmBusy}
                  onClick={() => void handleDisconnectLastFm()}
                  className="h-8 px-4"
                >
                  Disconnect
                </Button>
              ) : (
                <>
                  {lastFmStatus?.connected && lastFmStatus.invalid && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={lastFmBusy}
                      onClick={() => void handleDisconnectLastFm()}
                      className="h-8 px-4"
                    >
                      Disconnect
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    disabled={lastFmBusy || !lastFmStatus?.configured}
                    title={
                      lastFmStatus && !lastFmStatus.configured
                        ? 'Configure LASTFM_API_KEY and LASTFM_API_SECRET in Cloudflare Workers Secrets'
                        : undefined
                    }
                    onClick={() => void handleConnectLastFm()}
                    className="h-8 px-4"
                  >
                    {lastFmStatus?.invalid ? 'Reconnect' : 'Connect'}
                  </Button>
                </>
              )}
            </div>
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
