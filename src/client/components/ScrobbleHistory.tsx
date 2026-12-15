import { useEffect, useState, useCallback } from 'react';
import { RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from 'cn';
import type { ScrobbleHistoryItem } from '../../types/scrobble_schema';
import { fetchHistory } from '../services/api';

export interface ScrobbleHistoryProps {
  className?: string;
}

export default function ScrobbleHistory({ className }: ScrobbleHistoryProps) {
  const [history, setHistory] = useState<ScrobbleHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const list = await fetchHistory();
      setHistory(list);
    } catch (err) {
      console.error('Failed to load scrobble history:', err);
    }
  }, []);

  const handleManualRefresh = async () => {
    setLoading(true);
    await loadData();
    setLoading(false);
  };

  useEffect(() => {
    loadData();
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

        <Button
          variant="ghost"
          size="icon-sm"
          onClick={handleManualRefresh}
          disabled={loading}
          aria-label="Refresh recent scrobbles"
          title="Refresh"
          className="text-muted-foreground hover:bg-card hover:text-foreground"
        >
          <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
        </Button>
      </div>

      {history.length > 0 ? (
        <ul className="divide-y divide-border">
          {history.map((item, idx) => (
            <li
              key={item.id}
              className="-mx-2 flex items-center gap-4 rounded-md px-2 py-4 transition-colors hover:bg-card"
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
