import { useEffect, useState, useCallback } from 'react';
import { Music, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from 'cn';
import type { NowPlayingTrack } from '../../types/scrobble_schema';
import { fetchNowPlaying } from '../services/api';

export interface NowPlayingProps {
  className?: string;
}

export default function NowPlaying({ className }: NowPlayingProps) {
  const [nowPlaying, setNowPlaying] = useState<NowPlayingTrack | null>(null);
  const [loading, setLoading] = useState(false);
  const [pollingActive, setPollingActive] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const track = await fetchNowPlaying();
      setNowPlaying(track);
    } catch (err) {
      console.error('Failed to load now playing track:', err);
    }
  }, []);

  const handleManualRefresh = async () => {
    setLoading(true);
    await loadData();
    setLoading(false);
  };

  useEffect(() => {
    loadData();
    if (!pollingActive) return;

    const timer = setInterval(() => {
      fetchNowPlaying().then((track) => {
        setNowPlaying(track);
      });
    }, 4000);

    return () => clearInterval(timer);
  }, [pollingActive, loadData]);

  return (
    <section
      aria-labelledby="now-playing-heading"
      className={cn('flex flex-col gap-4 border-b border-border pb-6', className)}
    >
      <div className="flex items-center justify-between gap-4">
        <h2
          id="now-playing-heading"
          className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground"
        >
          Now Playing
        </h2>

        <div className="flex items-center gap-4">
          <label className="inline-flex cursor-pointer items-center gap-2">
            <span className="text-xs text-muted-foreground">Polling</span>
            <button
              type="button"
              role="switch"
              aria-checked={pollingActive}
              aria-label="Toggle 4s polling"
              onClick={() => setPollingActive((prev) => !prev)}
              className={cn(
                'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                pollingActive
                  ? 'bg-primary'
                  : 'border border-input bg-secondary'
              )}
            >
              <span
                className={cn(
                  'inline-block size-3.5 rounded-full transition-transform',
                  pollingActive
                    ? 'translate-x-4 bg-primary-foreground'
                    : 'translate-x-1 bg-muted-foreground'
                )}
              />
            </button>
          </label>

          <Button
            variant="ghost"
            size="icon-sm"
            onClick={handleManualRefresh}
            disabled={loading}
            aria-label="Refresh now playing status"
            title="Refresh"
            className="text-muted-foreground hover:bg-card hover:text-foreground"
          >
            <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-4">
        <div className="flex size-16 shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground/70">
          <Music className="size-7" aria-hidden="true" />
        </div>

        {nowPlaying && nowPlaying.trackName ? (
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="truncate text-xl font-semibold tracking-tight text-foreground">
              {nowPlaying.trackName}
            </p>
            <p className="truncate text-sm text-muted-foreground">
              {nowPlaying.artistName || 'Unknown Artist'}
              {nowPlaying.releaseName ? ` · ${nowPlaying.releaseName}` : ''}
            </p>
            {(nowPlaying.submissionClient || nowPlaying.mediaPlayer) && (
              <p className="truncate font-mono text-xs text-muted-foreground/70">
                {nowPlaying.submissionClient || nowPlaying.mediaPlayer}
              </p>
            )}
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="text-base font-medium text-muted-foreground">
              No track is currently playing
            </p>
            <p className="text-xs text-muted-foreground/70">
              Waiting for incoming ListenBrainz playing_now events
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
