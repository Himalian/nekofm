import React, { useEffect, useRef, useState } from 'react';
import { GripVertical, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { ScrobbleRule } from '../../types/scrobble_schema';
import { fetchRules, saveRules } from '../services/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from 'cn';

type RuleScope = ScrobbleRule['field'];
type RuleAction = 'replace' | 'drop';

/**
 * Formats a rule's pattern and optional replacement for inline display.
 */
function formatRulePattern(rule: ScrobbleRule): string {
  if (rule.action === 'drop') {
    return rule.pattern;
  }
  const replacement = rule.replaceValue ?? '';
  return `${rule.pattern} → "${replacement}"`;
}

/**
 * Parses an inline rule expression of the form `pattern → "replacement"` or `pattern -> replacement`.
 */
function parseRulePattern(raw: string, action: ScrobbleRule['action']): { pattern: string; replaceValue: string } {
  const trimmed = raw.trim();
  if (action === 'drop') {
    return { pattern: trimmed, replaceValue: '' };
  }

  const arrowMatch = trimmed.match(/^(.*?)\s*(?:→|->)\s*(.*)$/);
  if (!arrowMatch) {
    return { pattern: trimmed, replaceValue: '' };
  }

  const pattern = arrowMatch[1].trim();
  let replaceValue = arrowMatch[2].trim();
  if (
    (replaceValue.startsWith('"') && replaceValue.endsWith('"')) ||
    (replaceValue.startsWith("'") && replaceValue.endsWith("'"))
  ) {
    replaceValue = replaceValue.slice(1, -1);
  }
  return { pattern, replaceValue };
}

export default function RulesPage() {
  const [rules, setRules] = useState<ScrobbleRule[]>([]);
  const [saving, setSaving] = useState(false);

  // Inline add-rule row state
  const [showAddRow, setShowAddRow] = useState(false);
  const [newScope, setNewScope] = useState<RuleScope>('track');
  const [newAction, setNewAction] = useState<RuleAction>('replace');
  const [newPatternInput, setNewPatternInput] = useState('');
  const newPatternRef = useRef<HTMLInputElement | null>(null);

  // Inline pattern edit state
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const editInputRef = useRef<HTMLInputElement | null>(null);

  // Drag-and-drop reorder state
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  useEffect(() => {
    fetchRules().then((loaded) => {
      if (loaded.length === 0) {
        const initialDefaultRules: ScrobbleRule[] = [
          {
            id: 'rule_1',
            name: 'Strip Remastered / Deluxe tags',
            enabled: true,
            field: 'track',
            operator: 'regex',
            pattern: '\\s*\\((Remastered|Deluxe Edition|20\\d\\d Remaster).*?\\)',
            action: 'replace',
            replaceValue: '',
          },
          {
            id: 'rule_2',
            name: 'Trim leading & trailing whitespace',
            enabled: true,
            field: 'track',
            operator: 'regex',
            pattern: '^\\s+|\\s+$',
            action: 'replace',
            replaceValue: '',
          },
        ];
        setRules(initialDefaultRules);
        void saveRules(initialDefaultRules);
      } else {
        setRules(loaded);
      }
    });
  }, []);

  const persistRules = async (updated: ScrobbleRule[]) => {
    setRules(updated);
    setSaving(true);
    try {
      await saveRules(updated);
    } catch {
      alert('Failed to persist rules to server');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRule = (id: string) => {
    const updated = rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r));
    void persistRules(updated);
  };

  const handleDeleteRule = (id: string) => {
    const updated = rules.filter((r) => r.id !== id);
    void persistRules(updated);
  };

  const handleToggleAddRow = () => {
    setShowAddRow((prev) => {
      const next = !prev;
      if (next) {
        requestAnimationFrame(() => newPatternRef.current?.focus());
      }
      return next;
    });
  };

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    const { pattern, replaceValue } = parseRulePattern(newPatternInput, newAction);
    if (!pattern) {
      newPatternRef.current?.focus();
      return;
    }

    const rule: ScrobbleRule = {
      id: `rule_${Date.now()}`,
      name: `${newScope} ${newAction}`,
      enabled: true,
      field: newScope,
      operator: 'regex',
      pattern,
      action: newAction,
      replaceValue,
    };

    void persistRules([rule, ...rules]);
    setNewPatternInput('');
    setShowAddRow(false);
  };

  const startInlineEdit = (rule: ScrobbleRule) => {
    setEditingRuleId(rule.id);
    setEditingDraft(formatRulePattern(rule));
    requestAnimationFrame(() => {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    });
  };

  const finishInlineEdit = (rule: ScrobbleRule, commit: boolean) => {
    setEditingRuleId(null);
    if (!commit) return;

    const { pattern, replaceValue } = parseRulePattern(editingDraft, rule.action);
    if (!pattern) return;

    if (pattern === rule.pattern && replaceValue === (rule.replaceValue ?? '')) {
      return;
    }

    const updated = rules.map((r) =>
      r.id === rule.id ? { ...r, pattern, replaceValue } : r
    );
    void persistRules(updated);
  };

  const handleDropRow = (targetIndex: number) => {
    if (dragIndex === null || dragIndex === targetIndex) {
      setDragIndex(null);
      return;
    }
    const reordered = [...rules];
    const [moved] = reordered.splice(dragIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    setDragIndex(null);
    void persistRules(reordered);
  };

  return (
    <section aria-labelledby="scrobble-rules-heading" className="flex flex-col gap-4">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden="true" />
          <h2
            id="scrobble-rules-heading"
            className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground"
          >
            Scrobble Edit Rules
          </h2>
          <span
            role="status"
            className="inline-flex h-5 items-center justify-center rounded-sm bg-secondary px-2 font-mono text-xs tabular-nums text-muted-foreground"
          >
            {rules.length}
          </span>
          {saving && (
            <span className="font-mono text-xs text-muted-foreground">Saving…</span>
          )}
        </div>

        <Button
          type="button"
          onClick={handleToggleAddRow}
          className="h-9 gap-2 px-4"
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>Add Rule</span>
        </Button>
      </div>

      {/* Inline Add Rule Row */}
      {showAddRow && (
        <form
          onSubmit={handleAddRule}
          className="flex flex-wrap items-center gap-2 border-y border-border py-4"
        >
          <select
            aria-label="Rule scope"
            value={newScope}
            onChange={(e) => setNewScope(e.target.value as RuleScope)}
            className="h-9 rounded-md border border-input bg-card px-2.5 font-mono text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          >
            <option value="track">track</option>
            <option value="artist">artist</option>
            <option value="release">release</option>
          </select>

          <select
            aria-label="Rule action"
            value={newAction}
            onChange={(e) => setNewAction(e.target.value as RuleAction)}
            className="h-9 rounded-md border border-input bg-card px-2.5 font-mono text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          >
            <option value="replace">replace</option>
            <option value="drop">drop</option>
          </select>

          <Input
            ref={newPatternRef}
            type="text"
            value={newPatternInput}
            onChange={(e) => setNewPatternInput(e.target.value)}
            placeholder={
              newAction === 'replace'
                ? 'Regex pattern → "replacement"'
                : 'Regex pattern to drop'
            }
            className="h-9 min-w-[220px] flex-1 bg-card font-mono text-xs"
          />

          <Button type="submit" className="h-9 px-4">
            Save
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setShowAddRow(false);
              setNewPatternInput('');
            }}
            className="h-9 bg-card px-4 hover:bg-secondary"
          >
            Cancel
          </Button>
        </form>
      )}

      {/* Rules Table */}
      <div className="w-full overflow-x-auto border-t border-border">
        {rules.length > 0 ? (
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                <th scope="col" className="w-8 py-2 pr-1 font-medium">
                  <span className="sr-only">Order</span>
                </th>
                <th scope="col" className="w-16 px-2 py-2 font-medium">
                  <span className="sr-only">Enabled</span>
                </th>
                <th scope="col" className="w-24 px-2 py-2 font-medium">
                  Scope
                </th>
                <th scope="col" className="w-24 px-2 py-2 font-medium">
                  Action
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  Pattern
                </th>
                <th scope="col" className="w-12 py-2 pl-1 text-right font-medium">
                  <span className="sr-only">Delete</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rules.map((rule, idx) => {
                const isDrop = rule.action === 'drop';
                const isEditing = editingRuleId === rule.id;

                return (
                  <tr
                    key={rule.id}
                    draggable
                    onDragStart={() => setDragIndex(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDropRow(idx)}
                    onDragEnd={() => setDragIndex(null)}
                    className={cn(
                      'transition-colors hover:bg-card',
                      dragIndex === idx && 'opacity-50'
                    )}
                  >
                    {/* Drag Handle */}
                    <td className="py-4 pr-1 align-middle">
                      <span
                        className="inline-flex cursor-grab items-center text-muted-foreground/50 active:cursor-grabbing"
                        title="Drag to reorder"
                        aria-hidden="true"
                      >
                        <GripVertical className="size-4" />
                      </span>
                    </td>

                    {/* Enable Switch */}
                    <td className="px-2 py-4 align-middle">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={rule.enabled}
                        aria-label={`Toggle rule ${rule.name || idx + 1}`}
                        onClick={() => handleToggleRule(rule.id)}
                        className={cn(
                          'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          rule.enabled
                            ? 'bg-primary'
                            : 'border border-input bg-secondary'
                        )}
                      >
                        <span
                          className={cn(
                            'inline-block size-3.5 rounded-full transition-transform',
                            rule.enabled
                              ? 'translate-x-4 bg-primary-foreground'
                              : 'translate-x-1 bg-muted-foreground'
                          )}
                        />
                      </button>
                    </td>

                    {/* Scope Badge */}
                    <td className="px-2 py-4 align-middle">
                      <span className="inline-flex h-5 items-center whitespace-nowrap rounded-sm border border-border bg-secondary px-2 font-mono text-xs text-muted-foreground">
                        {rule.field}
                      </span>
                    </td>

                    {/* Action Badge */}
                    <td className="px-2 py-4 align-middle">
                      <span
                        className={cn(
                          'inline-flex h-5 items-center whitespace-nowrap rounded-sm px-2 font-mono text-xs',
                          isDrop
                            ? 'bg-destructive/15 text-destructive'
                            : 'border border-border bg-secondary text-muted-foreground'
                        )}
                      >
                        {rule.action}
                      </span>
                    </td>

                    {/* Pattern (double-click to edit) */}
                    <td className="w-full max-w-0 px-2 py-4 align-middle">
                      {isEditing ? (
                        <input
                          ref={editInputRef}
                          type="text"
                          value={editingDraft}
                          onChange={(e) => setEditingDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              finishInlineEdit(rule, true);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              finishInlineEdit(rule, false);
                            }
                          }}
                          onBlur={() => finishInlineEdit(rule, true)}
                          className="h-7 w-full rounded-sm border border-ring bg-background px-2 font-mono text-xs text-foreground focus:outline-none"
                        />
                      ) : (
                        <code
                          title="Double-click to edit"
                          onDoubleClick={() => startInlineEdit(rule)}
                          className={cn(
                            'block cursor-text truncate font-mono text-xs',
                            rule.enabled ? 'text-foreground' : 'text-muted-foreground'
                          )}
                        >
                          {formatRulePattern(rule)}
                        </code>
                      )}
                    </td>

                    {/* Delete Button */}
                    <td className="py-4 pl-1 text-right align-middle">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => handleDeleteRule(rule.id)}
                        aria-label="Delete rule"
                        title="Delete rule"
                        className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="py-12 text-center text-sm text-muted-foreground">
            No rules configured yet
          </div>
        )}
      </div>
    </section>
  );
}
