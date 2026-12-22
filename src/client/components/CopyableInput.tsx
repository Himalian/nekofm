import React, { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from 'cn';

export const COPIED_INPUT_CLASS =
  'border-emerald-400 bg-emerald-400 text-transparent caret-transparent select-none selection:bg-transparent selection:text-transparent dark:bg-emerald-400';

export function CopiedOverlay({ visible }: { visible: boolean }) {
  return (
    <div
      aria-hidden={!visible}
      className={cn(
        'pointer-events-none absolute inset-0 flex items-center gap-1.5 px-2.5 font-mono text-[13px] font-semibold text-emerald-950 transition-opacity',
        visible ? 'opacity-100' : 'opacity-0'
      )}
    >
      <Check className="size-3.5 shrink-0" aria-hidden="true" />
      <span>Copied</span>
    </div>
  );
}

export function clearInputSelection(input: HTMLInputElement | null) {
  if (!input) return;
  input.setSelectionRange(0, 0);
  input.blur();
  if (typeof window !== 'undefined') {
    window.getSelection()?.removeAllRanges();
  }
}

export interface CopyableInputProps
  extends Omit<
    React.ComponentProps<'input'>,
    'value' | 'readOnly' | 'type' | 'onClick' | 'onDoubleClick'
  > {
  value: string;
  containerClassName?: string;
  copiedDurationMs?: number;
  onCopyError?: (message: string) => void;
}

/**
 * Read-only text input that selects all on single click and copies its value on double click.
 */
export default function CopyableInput({
  value,
  className,
  containerClassName,
  title = 'Double-click to copy',
  copiedDurationMs = 1600,
  onCopyError,
  ...props
}: CopyableInputProps) {
  const [isCopied, setIsCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectRafRef = useRef<number | null>(null);

  const clearCopiedState = () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setIsCopied(false);
  };

  useEffect(() => {
    clearCopiedState();
  }, [value]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (selectRafRef.current !== null) cancelAnimationFrame(selectRafRef.current);
    };
  }, []);

  const handleCopy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      clearCopiedState();
      setIsCopied(true);
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setIsCopied(false);
      }, copiedDurationMs);
    } catch {
      onCopyError?.('Failed to copy text to clipboard');
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLInputElement>) => {
    if (e.detail > 1) return;
    clearCopiedState();
    if (!value) return;
    if (selectRafRef.current !== null) {
      cancelAnimationFrame(selectRafRef.current);
    }
    selectRafRef.current = requestAnimationFrame(() => {
      selectRafRef.current = null;
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const handleDoubleClick = () => {
    if (selectRafRef.current !== null) {
      cancelAnimationFrame(selectRafRef.current);
      selectRafRef.current = null;
    }
    clearInputSelection(inputRef.current);
    void handleCopy();
  };

  return (
    <div className={cn('relative w-full', containerClassName)}>
      <Input
        ref={inputRef}
        type="text"
        readOnly
        value={value}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        title={title}
        className={cn(
          'h-9 w-full font-mono text-[13px] transition-colors',
          isCopied ? COPIED_INPUT_CLASS : 'cursor-text bg-card text-foreground',
          className
        )}
        {...props}
      />
      <CopiedOverlay visible={isCopied} />
    </div>
  );
}
