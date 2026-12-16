import { useEffect, useState, useCallback, useRef } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from 'cn';
import type { ScrobbleHistoryItem } from '../../types/scrobble_schema';
import { clearHistory, deleteHistoryItem, fetchHistory } from '../services/api';

export interface ScrobbleHistoryProps {
  className?: string;
}

export default function ScrobbleHistory({ className }: ScrobbleHistoryProps) {
  const [history, setHistory] = useState<ScrobbleHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetClearConfirm = useCallback(() => {
    if (confirmTimerRef.current) {
      clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setConfirmClear(false);
  }, []);

  const loadData = useCallback(async () => {
    try {
      const list = await fetchHistory();
      setHistory(list);
    } catch (err) {
      console.error('Failed to load scrobble history:', err);
    }
  }, []);

  const handleManualRefresh = async () => {
    resetClearConfirm();
    setLoading(true);
    await loadData();
    setLoading(false);
  };

  const handleDeleteItem = async (id: string) => {
    if (deletingId || clearing) return;
    resetClearConfirm();
    setDeletingId(id);
    try {
      await deleteHistoryItem(id);
      setHistory((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      console.error('Failed to delete scrobble history item:', err);
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearAll = async () => {
    if (clearing || history.length === 0) return;
    if (!confirmClear) {
      setConfirmClear(true);
      confirmTimerRef.current = setTimeout(() => {
        confirmTimerRef.current = null;
        setConfirmClear(false);
      }, 3000);
      return;
    }

    resetClearConfirm();
    setClearing(true);
    try {
      await clearHistory();
      setHistory([]);
    } catch (err) {
      console.error('Failed to clear scrobble history:', err);
    } finally {
      setClearing(false);
    }
  };

  useEffect(() => {
    loadData();
    return () => {
      if (confirmTimerRef.current) {
        clearTimeout(confirmTimerRef.current);
      }
    };
  }, [loadData]);

  return (
    <section
      aria-labelledby="recent-scrobbles-heading"
      className={cn('flex flex-col gap-4', className)}
    >
      <div className="flex items-center justify-between">
        <h2
          id="recent-scrobbles-heading"
          className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground"
        >
          Recent Scrobbles
        </h2>

        <div className="flex items-center gap-1">
          {history.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void handleClearAll()}
              disabled={clearing || loading}
              className={cn(
                'h-7 px-2 text-xs',
                confirmClear
                  ? 'text-destructive hover:bg-destructive/10 hover:text-destructive'
                  : 'text-muted-foreground hover:bg-card hover:text-foreground'
              )}
            >
              {confirmClear ? 'Confirm clear?' : 'Clear'}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={handleManualRefresh}
            disabled={loading || clearing}
            aria-label="Refresh recent scrobbles"
            title="Refresh"
            className="text-muted-foreground hover:bg-card hover:text-foreground"
          >
            <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
          </Button>
        </div>
      </div>

      {history.length > 0 ? (
        <ul className="divide-y divide-border">
          {history.map((item, idx) => (
            <li
              key={item.id}
              className="group -mx-2 flex items-center gap-4 rounded-md px-2 py-4 transition-colors hover:bg-card"
            >
              <span className="w-6 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                {String(idx + 1).padStart(2, '0')}
              </span>

              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate text-sm font-semibold text-foreground">
                  {item.trackName}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {item.artistName}
                  {item.releaseName ? ` · ${item.releaseName}` : ''}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-3">
                {item.status !== 'forwarded' && (
                  <Badge
                    variant={item.status === 'dropped' ? 'destructive' : 'secondary'}
                    className="h-5 rounded-sm px-2 font-mono text-[11px]"
                  >
                    {item.status}
                  </Badge>
                )}
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {new Date(item.timestamp).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => void handleDeleteItem(item.id)}
                  disabled={deletingId === item.id || clearing}
                  aria-label={`Delete ${item.trackName}`}
                  title="Delete"
                  className={cn(
                    'text-muted-foreground transition-opacity hover:bg-destructive/10 hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100',
                    deletingId === item.id && 'opacity-100'
                  )}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="border-t border-border py-10 text-center text-sm text-muted-foreground">
          No recent scrobbles recorded yet
        </div>
      )}
    </section>
  );
}
