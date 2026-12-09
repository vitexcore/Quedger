import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { SalesAnalytics, InventoryAnalytics, RestockRecommendations } from '@quedger/shared';
import { api } from '../lib/api.js';
import { formatCurrency } from '../lib/currency.js';
import { AiBotIcon } from '../components/ui/AiBotIcon.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type DatePreset = 'today' | '7d' | '30d';
type ActivePreset = DatePreset | 'custom' | undefined;

interface Message {
  role: 'user' | 'assistant';
  content: string;
  analytics?: SalesAnalytics;
  inventory?: InventoryAnalytics;
  restock?: RestockRecommendations;
  showInventory?: boolean;
  isError?: boolean;
  aiGenerated?: boolean;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PRESET_OPTIONS: Array<{ id: DatePreset; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7d',   label: 'Last 7 days' },
  { id: '30d',  label: 'Last 30 days' },
];

const SUGGESTED_QUESTIONS = [
  "Summarise today's sales",
  'How much revenue did I make this week?',
  'How many products are in stock?',
  'Show my low-stock products.',
  'Which products are out of stock?',
  'Summarize my inventory.',
  'Which products sold the most this month?',
  'What are my slowest-selling products?',
];

const MAX_CHARS = 1000;

function formatAssistantReply(text: string): string {
  return text.replace(/\\\*/g, '*').replace(/\*{2,}/g, '');
}

function isInventoryQuestion(question: string): boolean {
  const q = question.toLowerCase();
  return /\b(stocks?|inventor(y|ies)|products?|restock|low.?stock|out.of.stock|availabl|inactive|draft|archived|units?|threshold)\b/.test(q);
}

// ---------------------------------------------------------------------------
// Metric chips used inside chat bubble cards
// ---------------------------------------------------------------------------

function MetricChip({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-ctrl border border-border bg-surface-subtle px-3 py-2 dark:border-slate-700 dark:bg-slate-800/50">
      <p className="text-2xs font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">{label}</p>
      <p className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">{value}</p>
    </div>
  );
}

function AnalyticsSummaryCard({ data }: { data: SalesAnalytics }) {
  const currency = data.currency;
  return (
    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Sales metrics summary">
      <MetricChip label="Revenue"    value={formatCurrency(data.revenueCents, currency)} />
      <MetricChip label="Orders"     value={data.completedOrderCount.toLocaleString()} />
      <MetricChip label="Avg order"  value={formatCurrency(data.averageOrderValueCents, currency)} />
      <MetricChip label="Currency"   value={currency} />
    </div>
  );
}

function InventorySummaryCard({ data }: { data: InventoryAnalytics }) {
  const visibleAvailable = data.availableProducts.slice(0, 6);
  return (
    <div className="mt-3" aria-label="Inventory metrics summary">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <MetricChip label="Total products" value={data.totalProducts.toLocaleString()} />
        <MetricChip label="Available"      value={data.availableProductsCount.toLocaleString()} />
        <MetricChip label="Low stock"      value={data.lowStockProductsCount.toLocaleString()} />
        <MetricChip label="Out of stock"   value={data.outOfStockProductsCount.toLocaleString()} />
      </div>
      <div className="mt-3 rounded-ctrl border border-border bg-surface-subtle p-3 dark:border-slate-700 dark:bg-slate-800/50">
        <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">Available to sell now</h3>
        {visibleAvailable.length > 0 ? (
          <ul className="mt-2 space-y-1">
            {visibleAvailable.map((product) => (
              <li key={product.id} className="flex justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
                <span className="truncate">{product.name}</span>
                <span className="shrink-0">{product.stockQuantity} in stock</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">No products are currently available.</p>
        )}
        <p className="mt-2 text-2xs text-slate-500 dark:text-slate-400">
          Availability is refreshed from your current stock records for each question.
          {data.availableProductsTruncated ? ' The assistant receives the first 50 available products by name.' : ''}
        </p>
      </div>
    </div>
  );
}

function RestockSummaryCard({ data }: { data: RestockRecommendations }) {
  if (data.recommendations.length === 0) return null;
  return (
    <div className="mt-3 rounded-ctrl border border-amber-200 bg-amber-50 px-3 py-2 dark:border-amber-800/50 dark:bg-amber-900/20" aria-label="Restock recommendations summary">
      <p className="text-2xs font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400 mb-1.5">
        Restock needed · {data.recommendations.length} product{data.recommendations.length !== 1 ? 's' : ''}
      </p>
      <ul className="space-y-0.5">
        {data.recommendations.slice(0, 5).map((r) => (
          <li key={r.productId} className="flex justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
            <span className="truncate">{r.name}</span>
            <span className="shrink-0 font-medium">
              {r.currentStock} in stock{r.suggestedQuantity != null ? ` · restock ~${r.suggestedQuantity} est.` : ''}
            </span>
          </li>
        ))}
      </ul>
      {data.dataCoverageNote && (
        <p className="mt-1.5 text-2xs text-amber-600 dark:text-amber-500">{data.dataCoverageNote}</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Spinner
// ---------------------------------------------------------------------------

function Spinner({ size = 4 }: { size?: number }) {
  return (
    <svg aria-hidden="true" className={`h-${size} w-${size} animate-spin text-brand-500`} viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Code block inside assistant reply
// ---------------------------------------------------------------------------

function AssistantCodeBlock({ language, value }: { language: string; value: string }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  async function copyCode() {
    try { await navigator.clipboard.writeText(value); setCopyState('copied'); }
    catch { setCopyState('error'); }
    window.setTimeout(() => setCopyState('idle'), 2200);
  }
  return (
    <div className="overflow-hidden rounded-ctrl border border-slate-700 bg-slate-950 text-slate-100">
      <div className="flex items-center justify-between border-b border-slate-700 px-3 py-2">
        <span className="text-xs text-slate-400">{language || 'Code'}</span>
        <button type="button" className="rounded px-2 py-1 text-xs text-slate-200 hover:bg-slate-800" onClick={copyCode} aria-live="polite">
          {copyState === 'copied' ? 'Copied' : copyState === 'error' ? 'Copy unavailable' : 'Copy code'}
        </button>
      </div>
      <pre className="max-h-96 overflow-auto p-4 text-xs leading-5"><code>{value}</code></pre>
    </div>
  );
}

function AssistantReplyContent({ text }: { text: string }) {
  const codeFence = /```([^\n`]*)\n([\s\S]*?)```/g;
  const blocks: Array<{ type: 'text'; value: string } | { type: 'code'; language: string; value: string }> = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = codeFence.exec(text)) !== null) {
    if (match.index > cursor) blocks.push({ type: 'text', value: text.slice(cursor, match.index) });
    blocks.push({ type: 'code', language: match[1]!.trim(), value: match[2]! });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length || blocks.length === 0) blocks.push({ type: 'text', value: text.slice(cursor) });
  return (
    <div className="space-y-3 text-sm text-slate-800 dark:text-slate-200">
      {blocks.map((block, i) =>
        block.type === 'code' ? (
          <AssistantCodeBlock key={`code-${i}`} language={block.language} value={block.value} />
        ) : block.value ? (
          <p key={`text-${i}`} className="whitespace-pre-wrap break-words">{formatAssistantReply(block.value)}</p>
        ) : null
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Avatar
// ---------------------------------------------------------------------------

function AssistantAvatar() {
  return (
    <div aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-100 dark:bg-brand-900/40 ring-2 ring-brand-200 dark:ring-brand-800/50">
      <AiBotIcon size="sm" className="text-brand-500 dark:text-brand-400" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chat bubble
// ---------------------------------------------------------------------------

function ChatBubble({ message }: { message: Message }) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-2xl rounded-tr-sm bg-brand-600 px-4 py-2.5 text-sm text-white shadow-sm" role="article" aria-label="Your message">
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-3">
      <AssistantAvatar />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {message.isError ? (
          <div className="alert-error" role="alert">
            <p className="font-medium">Something went wrong</p>
            <p className="mt-0.5">{message.content}</p>
          </div>
        ) : (
          <>
            {message.aiGenerated === false && (
              <div className="alert-warning flex items-center gap-1.5 text-xs py-1.5" role="note">
                <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" className="h-3.5 w-3.5 shrink-0">
                  <path fillRule="evenodd" d="M6.701 2.25c.577-1 2.02-1 2.598 0l5.196 9a1.5 1.5 0 0 1-1.299 2.25H2.804a1.5 1.5 0 0 1-1.3-2.25l5.197-9ZM8 4a.75.75 0 0 1 .75.75v3a.75.75 0 0 1-1.5 0v-3A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
                </svg>
                AI assistant unavailable — showing your analytics data
              </div>
            )}
            <div className="card px-4 py-3" role="article" aria-label="Assistant reply">
              <AssistantReplyContent text={message.content} />
              {message.analytics && <AnalyticsSummaryCard data={message.analytics} />}
              {message.inventory && message.showInventory && <InventorySummaryCard data={message.inventory} />}
              {message.restock   && message.showInventory && <RestockSummaryCard   data={message.restock} />}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Suggested question chip
// ---------------------------------------------------------------------------

function SuggestionChip({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="rounded-full border border-border bg-white px-3 py-1.5 text-xs font-medium text-slate-700
                 hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700
                 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500
                 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300
                 dark:hover:border-brand-500 dark:hover:bg-brand-900/20 dark:hover:text-brand-300
                 transition-colors"
      onClick={onClick}
    >
      {label}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export function AssistantPage() {
  const [question, setQuestion]       = useState('');
  const [messages, setMessages]       = useState<Message[]>([]);
  const [loading, setLoading]         = useState(false);
  const [preset, setPreset]           = useState<ActivePreset>(undefined);
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd]     = useState('');
  const [customError, setCustomError] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const chatEndRef  = useRef<HTMLDivElement>(null);

  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);
  useEffect(() => { if (!loading) textareaRef.current?.focus(); }, [loading]);

  const selectPreset = useCallback((id: DatePreset) => {
    setPreset(id);
    setCustomStart('');
    setCustomEnd('');
    setCustomError(null);
  }, []);

  const applyCustomRange = useCallback((e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setCustomError(null);
    if (!customStart || !customEnd) { setCustomError('Select both a start and an end date.'); return; }
    if (customStart > customEnd)    { setCustomError('Start date must be on or before the end date.'); return; }
    const days = Math.floor((Date.parse(`${customEnd}T00:00:00Z`) - Date.parse(`${customStart}T00:00:00Z`)) / 86_400_000) + 1;
    if (!Number.isFinite(days) || days < 1 || days > 366) { setCustomError('Choose a valid range of 366 days or fewer.'); return; }
    setPreset('custom');
  }, [customStart, customEnd]);

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    setMessages((prev) => [...prev, { role: 'user', content: trimmed }]);
    setQuestion('');
    setLoading(true);
    const params: Parameters<typeof api.assistant.query>[0] = { question: trimmed };
    if (preset === 'today' || preset === '7d' || preset === '30d') params.preset = preset;
    else if (preset === 'custom' && customStart && customEnd) { params.start = customStart; params.end = customEnd; }
    const res = await api.assistant.query(params);
    if (res.ok) {
      setMessages((prev) => [...prev, {
        role: 'assistant',
        content: res.data.reply,
        analytics: res.data.analytics,
        inventory: res.data.inventory,
        restock: res.data.restock,
        showInventory: isInventoryQuestion(trimmed),
        aiGenerated: res.data.aiGenerated,
      }]);
    } else {
      setMessages((prev) => [...prev, { role: 'assistant', content: res.message ?? 'Something went wrong. Please try again.', isError: true }]);
    }
    setLoading(false);
  }

  function handleFormSubmit(e: FormEvent<HTMLFormElement>) { e.preventDefault(); void submitQuestion(question); }
  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submitQuestion(question); }
  }
  function handleSuggestedQuestion(q: string) { setQuestion(q); textareaRef.current?.focus(); }

  const charsRemaining = MAX_CHARS - question.length;
  const hasMessages    = messages.length > 0;

  return (
    <div className="space-y-5">

      {/* ── Page header ── */}
      <div className="page-header">
        <div>
          <h1 className="page-title">AI Assistant</h1>
          <p className="page-subtitle">Ask questions about your store's performance and inventory.</p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 max-w-2xl">
            Read-only analytics assistant. It can explain verified sales and inventory figures for
            your store, but it cannot edit products, place orders, adjust stock, or change payment status.
          </p>
        </div>
      </div>

      {/* ── Date range card ── */}
      <div className="card space-y-3">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
          Analytics context date range
        </p>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Preset date ranges">
          {PRESET_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={preset === option.id ? 'btn-primary' : 'btn-secondary'}
              aria-pressed={preset === option.id}
              onClick={() => selectPreset(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>

        <form onSubmit={applyCustomRange} className="flex flex-wrap items-end gap-2" aria-label="Custom date range">
          <div>
            <label htmlFor="assistant-start" className="label text-xs">From</label>
            <input id="assistant-start" type="date" className="input w-auto" value={customStart}
              onChange={(e) => { setCustomStart(e.target.value); if (preset === 'custom') setPreset(undefined); }} />
          </div>
          <div>
            <label htmlFor="assistant-end" className="label text-xs">To</label>
            <input id="assistant-end" type="date" className="input w-auto" value={customEnd}
              onChange={(e) => { setCustomEnd(e.target.value); if (preset === 'custom') setPreset(undefined); }} />
          </div>
          <button type="submit" className="btn-secondary">Apply range</button>
          {preset === 'custom' && (
            <span className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
              <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" className="h-3.5 w-3.5">
                <path fillRule="evenodd" d="M12.416 3.376a.75.75 0 0 1 .208 1.04l-5 7.5a.75.75 0 0 1-1.154.114l-3-3a.75.75 0 0 1 1.06-1.06l2.353 2.353 4.493-6.74a.75.75 0 0 1 1.04-.207Z" clipRule="evenodd" />
              </svg>
              Custom range applied
            </span>
          )}
        </form>
        {customError && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{customError}</p>}
      </div>

      {/* ── Chat area ── */}
      {!hasMessages ? (
        /* Empty / welcome state */
        <div className="card flex flex-col items-center gap-4 py-10 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-brand-100 dark:bg-brand-900/40 ring-2 ring-brand-200 dark:ring-brand-800/50">
            <AiBotIcon size="lg" className="text-brand-500 dark:text-brand-400" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Ask me anything about your sales, revenue, orders, products, or inventory.
            </p>
            <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
              Select a date range for sales context, then type or choose a question below.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2" role="list" aria-label="Suggested questions">
            {SUGGESTED_QUESTIONS.map((q) => (
              <span key={q} role="listitem">
                <SuggestionChip label={q} onClick={() => handleSuggestedQuestion(q)} />
              </span>
            ))}
          </div>
        </div>
      ) : (
        /* Conversation log */
        <section aria-labelledby="assistant-conversation-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="assistant-conversation-heading" className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Conversation
            </h2>
            <button type="button" className="btn-secondary text-xs" disabled={loading} onClick={() => setMessages([])} aria-label="Clear conversation">
              Clear conversation
            </button>
          </div>

          <div
            role="log"
            aria-live="polite"
            aria-label="Conversation history"
            className="flex min-h-[200px] flex-col gap-4 rounded-card border border-border bg-surface-subtle p-4 dark:border-slate-700 dark:bg-slate-900/40"
          >
            {messages.map((msg, idx) => <ChatBubble key={idx} message={msg} />)}

            {loading && (
              <div className="flex items-start gap-3">
                <AssistantAvatar />
                <div className="card flex items-center gap-2 px-4 py-3">
                  <Spinner size={4} />
                  <span className="text-sm text-slate-500 dark:text-slate-400">Analysing your store data…</span>
                </div>
              </div>
            )}
            <div ref={chatEndRef} aria-hidden="true" />
          </div>
        </section>
      )}

      {/* Suggested questions below log */}
      {hasMessages && !loading && (
        <div className="flex flex-wrap gap-2" aria-label="Suggested questions">
          {SUGGESTED_QUESTIONS.map((q) => (
            <SuggestionChip key={q} label={q} onClick={() => handleSuggestedQuestion(q)} />
          ))}
        </div>
      )}

      {/* ── Input card ── */}
      <form onSubmit={handleFormSubmit} className="card space-y-3">
        <label htmlFor="assistant-question" className="label">
          Ask about your store's performance
        </label>

        <textarea
          id="assistant-question"
          ref={textareaRef}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={handleKeyDown}
          maxLength={MAX_CHARS}
          rows={3}
          disabled={loading}
          placeholder="e.g. What were my top products last week?"
          aria-describedby="question-counter"
          className="input resize-none"
        />

        <div className="flex items-center justify-between">
          <p id="question-counter" className={`text-xs ${
            charsRemaining < 20  ? 'text-red-600 dark:text-red-400'
            : charsRemaining < 100 ? 'text-amber-600 dark:text-amber-400'
            : 'text-slate-400 dark:text-slate-500'
          }`}>
            {charsRemaining} characters remaining
          </p>

          <button type="submit" disabled={loading || question.trim().length === 0} className="btn-primary" aria-label="Send message">
            {loading ? (
              <><Spinner size={4} /><span>Sending…</span></>
            ) : (
              <>
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4">
                  <path d="M3.105 2.289a.75.75 0 00-.826.95l1.414 4.925A1.5 1.5 0 005.135 9.25h6.115a.75.75 0 010 1.5H5.135a1.5 1.5 0 00-1.442 1.086l-1.414 4.926a.75.75 0 00.826.95 28.896 28.896 0 0015.293-7.154.75.75 0 000-1.115A28.897 28.897 0 003.105 2.289z" />
                </svg>
                <span>Send</span>
              </>
            )}
          </button>
        </div>

        <p className="hidden lg:block text-2xs text-slate-400 dark:text-slate-500">
          Press <kbd className="rounded border border-border px-1 py-0.5 font-mono text-2xs">Enter</kbd> to send,{' '}
          <kbd className="rounded border border-border px-1 py-0.5 font-mono text-2xs">Shift+Enter</kbd> for a new line.
        </p>
      </form>
    </div>
  );
}
