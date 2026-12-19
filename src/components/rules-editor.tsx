"use client";

import { BOOK_CATALOG, DEFAULT_BOOK, isCatalogBook } from "@/lib/catalog";
import { BookSuggestions, useAutoLink } from "./book-suggest";

import { BookOpen, CalendarX2, Check, Scale, CheckCheck, Clock, FileMinus2, Minus, Percent, Plus, Trash2, X } from "lucide-react";
import { BAB_PER_PAGE, type Book, formatAmount, formatMinutes, isBabBook, penaltyFor, type ReadUnit, type Rules, toPages } from "@/lib/rules";

export function Tiles<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; Icon: typeof Check; title: string; desc: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {options.map(({ value: v, Icon, title, desc }) => {
        const active = v === value;
        return (
          <button
            key={v}
            type="button"
            onClick={() => onChange(v)}
            aria-pressed={active}
            className={`relative rounded-xl border-2 p-3 text-left transition-colors ${active ? "border-primary bg-primary/5" : "border-border hover:border-muted-foreground/40"}`}
          >
            {active && (
              <span className="absolute right-2 top-2 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <Check className="size-3" strokeWidth={3} />
              </span>
            )}
            <Icon className={`mb-2 size-6 ${active ? "text-primary" : "text-muted-foreground"}`} />
            <p className="text-sm font-semibold">{title}</p>
            <p className="text-xs text-muted-foreground">{desc}</p>
          </button>
        );
      })}
    </div>
  );
}

export function Stepper({ label, hint, value, onChange, min, max, step = 1, unit, presets }: { label: string; hint?: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit: string; presets: number[] }) {
  const clamp = (n: number) => Math.min(max, Math.max(min, Number.isFinite(n) ? Math.round(n) : min));
  return (
    <div>
      <p className="label">{label}</p>
      <div className="flex items-center gap-2">
        <button type="button" className="btn-ghost size-11 shrink-0 p-0" onClick={() => onChange(clamp(value - step))} aria-label="Azalt">
          <Minus />
        </button>
        <div className="flex h-11 flex-1 items-baseline justify-center gap-1.5 rounded-lg border border-input bg-card">
          <input
            type="number"
            inputMode="numeric"
            value={value}
            onChange={(e) => onChange(clamp(Number(e.target.value)))}
            className="w-20 bg-transparent pt-1.5 text-center text-2xl font-bold outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          />
          <span className="text-sm text-muted-foreground">{unit}</span>
        </div>
        <button type="button" className="btn-ghost size-11 shrink-0 p-0" onClick={() => onChange(clamp(value + step))} aria-label="Artır">
          <Plus />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {[...new Set(presets.map(clamp))].map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onChange(p)}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${p === value ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}
          >
            {p}
          </button>
        ))}
      </div>
      {hint && <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function NumberField({ label, value, onChange, min, max, step = 1 }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number }) {
  const clamp = (n: number) => Math.min(max, Math.max(min, Number.isFinite(n) ? Math.round(n / step) * step : min));
  return (
    <div className="min-w-0 flex-1">
      <p className="mb-1 text-[11px] font-semibold text-muted-foreground">{label}</p>
      <div className="flex h-10 items-center rounded-lg border border-input bg-card">
        <button type="button" className="flex h-full w-9 items-center justify-center text-muted-foreground hover:text-foreground" onClick={() => onChange(clamp(value - step))} aria-label={`${label} azalt`}>
          <Minus className="size-4" />
        </button>
        <input
          type="number"
          inputMode="numeric"
          step={step}
          value={value}
          onChange={(e) => onChange(step > 1 ? Math.min(max, Math.max(0, Math.round(Number(e.target.value) || 0))) : clamp(Number(e.target.value)))}
          onBlur={() => step > 1 && onChange(clamp(value))}
          className="w-full min-w-0 bg-transparent text-center text-base font-bold outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
        />
        <button type="button" className="flex h-full w-9 items-center justify-center text-muted-foreground hover:text-foreground" onClick={() => onChange(clamp(value + step))} aria-label={`${label} artır`}>
          <Plus className="size-4" />
        </button>
      </div>
    </div>
  );
}

/** Saat hesabında süre seçimi: 15 dakikalık adımlar (15 dk, 30 dk, … 1 sa 15 dk …) */
function DurationField({ label, value, onChange, min, max }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number }) {
  const options: number[] = [];
  for (let m = min; m <= max; m += 15) options.push(m);
  return (
    <div className="min-w-0 flex-1">
      <p className="mb-1 text-[11px] font-semibold text-muted-foreground">{label}</p>
      <select value={value} onChange={(e) => onChange(Number(e.target.value))} className="input h-10 text-center font-bold">
        {options.map((m) => (
          <option key={m} value={m}>
            {m === 0 ? "Yok" : formatMinutes(m)}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Hesap değişince eserlerin hedefleri yeni birimin varsayılanlarına döner */
const BAB_DEFAULTS = { targetPages: 25, minPages: 10 };
const unitDefaults = (unit: ReadUnit) => (unit === "MINUTES" ? { targetPages: 60, minPages: 30 } : { targetPages: 20, minPages: 10 });

const newBook = (): Book => ({ id: Math.random().toString(36).slice(2, 10), title: "", targetPages: 20, minPages: 10 });
void DEFAULT_BOOK;

function BooksEditor({ books, unit, onChange }: { books: Book[]; unit: ReadUnit; onChange: (b: Book[]) => void }) {
  const autoLink = useAutoLink();
  const update = (id: string, patch: Partial<Book>) =>
    onChange(
      books.map((b) => {
        if (b.id !== id) return b;
        const n = { ...b, ...patch };
        if (n.minPages > n.targetPages) n.minPages = n.targetPages;
        return n;
      }),
    );
  return (
    <div className="space-y-2">
      {books.map((b, i) => (
        <div key={b.id} className="space-y-2 rounded-xl border border-border p-3">
          <div className="flex items-center gap-2">
            <BookOpen className="size-4 shrink-0 text-primary" />
            {/* Yalnızca katalogdaki eserler seçilebilir */}
            <select
              value={b.title}
              onChange={(e) => {
                autoLink(b.id, e.target.value);
                // Bab eserine geçilince (ya da çıkılınca) miktarlar o birimin varsayılanına döner
                const bab = isBabBook(e.target.value, unit);
                update(b.id, { title: e.target.value, ...(bab !== isBabBook(b.title, unit) ? (bab ? BAB_DEFAULTS : unitDefaults(unit)) : {}) });
              }}
              className={`input h-9 ${b.title.trim() ? "" : "border-amber-400"}`}
              aria-label={`${i + 1}. eser`}
            >
              {!b.title && <option value="">Eser seç</option>}
              {b.title && !isCatalogBook(b.title) && <option value={b.title}>{b.title} (eski)</option>}
              {BOOK_CATALOG.map((g) => (
                <optgroup key={g.group} label={g.group}>
                  {g.books.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {books.length > 1 && (
              <button
                type="button"
                className="btn-icon size-9 shrink-0"
                onClick={() => {
                  autoLink(b.id, "");
                  onChange(books.filter((x) => x.id !== b.id));
                }}
                aria-label="Eseri kaldır"
              >
                <Trash2 />
              </button>
            )}
          </div>
          <BookSuggestions bookId={b.id} title={b.title} />
          <div className="flex gap-2">
            {unit === "MINUTES" ? (
              <>
                <DurationField label="Günlük hedef (süre)" value={b.targetPages} onChange={(targetPages) => update(b.id, { targetPages })} min={15} max={600} />
                <DurationField label="Alt sınır (süre)" value={b.minPages} onChange={(minPages) => update(b.id, { minPages })} min={0} max={b.targetPages} />
              </>
            ) : (
              isBabBook(b.title, unit) ? (
              <>
                <NumberField label="Günlük hedef (bab)" value={b.targetPages} onChange={(targetPages) => update(b.id, { targetPages })} min={BAB_PER_PAGE} max={100} step={BAB_PER_PAGE} />
                <NumberField label="Alt sınır (bab)" value={b.minPages} onChange={(minPages) => update(b.id, { minPages })} min={0} max={b.targetPages} step={BAB_PER_PAGE} />
              </>
            ) : (
              <>
                <NumberField label="Günlük hedef (sayfa)" value={b.targetPages} onChange={(targetPages) => update(b.id, { targetPages })} min={1} max={2000} />
                <NumberField label="Alt sınır (sayfa)" value={b.minPages} onChange={(minPages) => update(b.id, { minPages })} min={0} max={b.targetPages} />
              </>
            ))}
          </div>
          {isBabBook(b.title, unit) && <p className="text-[11px] text-muted-foreground">Bab hesabı: toplam 100 bab · 5 bab = 1 sayfa olarak günlük toplama eklenir ({toPages(b.targetPages, true)} sf).</p>}
        </div>
      ))}
      {books.length < 10 && (
        <button type="button" className="btn-ghost btn-sm" onClick={() => onChange([...books, { ...newBook(), ...unitDefaults(unit) }])}>
          <Plus /> Eser ekle
        </button>
      )}
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="relative pl-9">
      <span className="absolute left-0 top-0 flex size-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{n}</span>
      <p className="mb-2 text-sm font-bold">{title}</p>
      {children}
    </div>
  );
}

/** Okuma kurallarını adım adım belirler; altta canlı ceza örneği gösterir */
export function RulesEditor({ value, onChange }: { value: Rules; onChange: (r: Rules) => void }) {
  const set = (patch: Partial<Rules>) => {
    const next = { ...value, ...patch };
    // Bab eserleri sayfaya çevrilerek toplanır (5 bab = 1 sayfa)
    next.targetPages = next.books.reduce((s, b) => s + toPages(b.targetPages, isBabBook(b.title, next.readUnit)), 0);
    next.minPages = next.books.reduce((s, b) => s + toPages(b.minPages, isBabBook(b.title, next.readUnit)), 0);
    onChange(next);
  };
  const fixed = value.penaltyMode === "FIXED";
  // Karma: alt sınır cezası + alt sınırın altında okunan her sayfa için indirim
  const hybrid = value.penaltyMode === "HYBRID";
  const withMin = fixed || hybrid;
  const per = value.pageDiscount ?? 1;
  // Örnek: alt sınırın yarısı kadar okuyan
  const minutes = value.readUnit === "MINUTES";
  // Örnek: alt sınırın yarısı kadar okuyan
  const half = minutes ? Math.floor(value.minPages / 2 / 15) * 15 : Math.floor(value.minPages / 2);
  const t = value.targetPages;
  const f = (n: number) => formatAmount(n, value.readUnit, true);
  const outcomes = [
    { Icon: CheckCheck, tone: "text-emerald-700 dark:text-emerald-400 bg-emerald-500/10", label: `Hedefi okudu (${f(t)}${minutes ? " ya da fazlası" : "+"})`, pay: 0 },
    { Icon: Check, tone: "text-amber-700 dark:text-amber-400 bg-amber-500/10", label: `Alt sınırı okudu (${f(value.minPages)})`, pay: penaltyFor(value, value.minPages) },
    ...(hybrid && half > 0 ? [{ Icon: BookOpen, tone: "text-orange-700 dark:text-orange-400 bg-orange-500/10", label: `Alt sınırın altında ${f(half)} okudu`, pay: penaltyFor(value, half) }] : []),
    { Icon: X, tone: "text-rose-700 dark:text-rose-400 bg-rose-500/10", label: "Hiç okumadı", pay: penaltyFor(value, 0) },
  ];

  return (
    <div className="space-y-6">
      <Step n={1} title="Okuma hesabı">
        <Tiles
          value={value.readUnit}
          onChange={(readUnit) => readUnit !== value.readUnit && set({ readUnit, books: value.books.map((b) => ({ ...b, ...unitDefaults(readUnit) })) })}
          options={[
            { value: "PAGES", Icon: BookOpen, title: "Sayfa hesabı", desc: "Günlük hedef ve alt sınır sayfa olarak" },
            { value: "MINUTES", Icon: Clock, title: "Saat hesabı", desc: "Günlük hedef süre olarak (15 dk adımlarla)" },
          ]}
        />
      </Step>

      <Step n={2} title="Ceza türü">
        <Tiles
          value={value.penaltyMode}
          onChange={(penaltyMode) => set({ penaltyMode })}
          options={[
            { value: "FIXED", Icon: CalendarX2, title: "Günlük ceza", desc: "Hedef tutmazsa günlük sabit tutar" },
            { value: "PER_PAGE", Icon: FileMinus2, title: minutes ? "Eksik süre başına" : "Eksik sayfa başına", desc: minutes ? "Hedefe kalan her 15 dakika için" : "Hedefe kalan her sayfa için" },
            { value: "HYBRID", Icon: Scale, title: "Karma", desc: minutes ? "Alt sınır cezası; altında okunan her 15 dk cezadan düşer" : "Alt sınır cezası; altında okunan her sayfa cezadan düşer" },
          ]}
        />
      </Step>

      <Step n={3} title="Okunacak eserler">
        <BooksEditor books={value.books} unit={value.readUnit} onChange={(books) => set({ books })} />
        <p className="mt-2 text-xs text-muted-foreground">
          Günlük toplam: hedef <b className="text-foreground">{f(t)}</b> · alt sınır <b className="text-foreground">{f(value.minPages)}</b>.{" "}
          {hybrid
            ? `Alt sınırı okuyan alt sınır cezasını öder; altında kalanın cezasından okuduğu her ${minutes ? "15 dakika" : "sayfa"} için indirim düşülür.`
            : fixed ? "Alt sınırı okuyan indirimli, altında kalan tam ceza öder." : minutes ? "Hedefe eksik kalan her 15 dakika için ceza yazılır." : "Hedefe eksik kalan her sayfa için ceza yazılır."}
        </p>
      </Step>

      <Step n={4} title={hybrid ? "Tam ceza (hiç okumayan)" : fixed ? "Günlük ceza" : minutes ? "Eksik 15 dakika başına ceza" : "Eksik sayfa başına ceza"}>
        <Stepper
          label={hybrid ? "Hiç okumayan öder" : fixed ? "Hedefi tutmayan öder" : minutes ? "Hedefe eksik kalan her 15 dakika için" : "Hedefe eksik kalan her sayfa için"}
          value={value.penaltyAmount}
          onChange={(penaltyAmount) => set({ penaltyAmount })}
          min={0}
          max={100000}
          step={withMin ? 5 : 1}
          unit="TL"
          presets={withMin ? [10, 20, 50, 100] : [1, 2, 5, 10]}
        />
      </Step>

      {withMin && (
        <Step n={5} title="Alt sınırı okuyana indirim">
          <div className="flex items-center gap-3">
            <Percent className="size-5 shrink-0 text-primary" />
            <input type="range" min={0} max={100} step={5} value={value.minDiscount} onChange={(e) => set({ minDiscount: Number(e.target.value) })} className="flex-1 accent-primary" />
            <span className="w-12 text-right text-lg font-bold">%{value.minDiscount}</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[0, 25, 50, 75].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => set({ minDiscount: d })}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${d === value.minDiscount ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}
              >
                {d === 0 ? "İndirim yok" : `%${d}`}
              </button>
            ))}
          </div>
        </Step>
      )}

      {hybrid && (
        <Step n={6} title={minutes ? "Alt sınırın altında 15 dakika başına indirim" : "Alt sınırın altında sayfa başına indirim"}>
          <Stepper
            label={minutes ? "Okunan her 15 dakika cezadan düşer" : "Okunan her sayfa cezadan düşer"}
            value={per}
            onChange={(pageDiscount) => set({ pageDiscount })}
            min={0}
            max={100000}
            step={1}
            unit="TL"
            presets={[1, 2, 5, 10]}
          />
          <p className="mt-2 text-xs text-muted-foreground">İndirimle ceza, alt sınır cezasının altına inmez (alt sınırı okumak her zaman daha avantajlı).</p>
        </Step>
      )}

      <div className="rounded-xl border border-border bg-muted/40 p-3">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-muted-foreground">
          <BookOpen className="size-3.5" /> Bir günde kim ne öder?
        </p>
        <ul className="space-y-1.5">
          {outcomes.map(({ Icon, tone, label, pay }) => (
            <li key={label} className="flex items-center gap-2.5 text-sm">
              <span className={`flex size-7 shrink-0 items-center justify-center rounded-full ${tone}`}>
                <Icon className="size-4" />
              </span>
              <span className="flex-1">{label}</span>
              <b className={pay ? "text-destructive" : "text-emerald-600"}>{pay ? `${pay} TL` : "Ceza yok"}</b>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
