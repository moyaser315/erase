import { ChevronDown, ShieldAlert } from "lucide-react";
import { useId, useState } from "react";
import { listItems, SECTION_KEYS, type AnyItem, type PersonalContext, type SectionKey } from "@erase/context";
import { Badge, Switch } from "../../components/index.ts";
import { cn } from "../../lib/cn.ts";
import { lineOf, provenanceText } from "./describe.ts";
import { strings } from "./strings.ts";

interface Props {
  ctx: PersonalContext;
  onItem(id: string, on: boolean): void;
  onSection(section: SectionKey, on: boolean): void;
}

function Row({ ctx, section, item, onItem }: { ctx: PersonalContext; section: SectionKey; item: AnyItem; onItem: Props["onItem"] }) {
  const line = lineOf(section, item);
  const labelId = useId();
  return (
    <li className="flex items-start gap-3 py-2.5" data-testid="profile-item" data-enabled={item.enabled}>
      <Switch
        checked={item.enabled}
        onCheckedChange={(on) => onItem(item.id, on)}
        aria-labelledby={labelId}
        className="mt-0.5"
        data-testid={`item-switch-${item.id}`}
      />
      <div className={cn("min-w-0 flex-1", !item.enabled && "opacity-60")}>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span id={labelId} dir="auto" className="break-words text-sm font-medium">
            {line.label}
          </span>
          {line.detail ? <span className="text-xs text-fg-muted">{line.detail}</span> : null}
        </div>
        <div className="text-xs text-fg-muted">{provenanceText(ctx, item.provenance)}</div>
      </div>
    </li>
  );
}

function Section({ ctx, section, items, onItem, onSection }: { ctx: PersonalContext; section: SectionKey; items: AnyItem[]; onItem: Props["onItem"]; onSection: Props["onSection"] }) {
  const info = strings.sections[section];
  const on = items.filter((i) => i.enabled).length;
  const emptyText = section === "interests" ? strings.interestsEmpty : strings.review.empty;
  return (
    <section className="rounded-card border border-line bg-surface shadow-sm" data-testid={`profile-section-${section}`} aria-label={info.title}>
      <header className="flex items-start gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-bold">{info.title}</h3>
          <p className="text-sm text-fg-muted">{info.description}</p>
        </div>
        {items.length > 0 ? (
          <div className="flex shrink-0 items-center gap-2.5 pt-0.5">
            <span className="text-xs text-fg-muted tabular-nums">{strings.review.sectionOn(on, items.length)}</span>
            <Switch
              checked={on === items.length}
              onCheckedChange={(next) => onSection(section, next)}
              aria-label={strings.review.sectionSwitch(info.title)}
              data-testid={`section-switch-${section}`}
            />
          </div>
        ) : null}
      </header>
      {items.length === 0 ? (
        <p className="px-4 py-3 text-sm text-fg-muted">{emptyText}</p>
      ) : (
        <ul className="divide-y divide-line px-4">
          {items.map((item) => (
            <Row key={item.id} ctx={ctx} section={section} item={item} onItem={onItem} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Sensitive({ ctx, items, onItem }: { ctx: PersonalContext; items: AnyItem[]; onItem: Props["onItem"] }) {
  const [open, setOpen] = useState(false);
  const s = strings.sections.sensitive;
  const bodyId = useId();
  const on = items.filter((i) => i.enabled).length;
  return (
    <section className="rounded-card border border-borderline/50 bg-surface shadow-sm" data-testid="profile-section-sensitive" aria-label={s.title}>
      <div className="flex items-start gap-3 px-4 py-3">
        <ShieldAlert className="mt-0.5 size-5 shrink-0 text-borderline" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold">{s.title}</h3>
            <Badge data-testid="sensitive-count">{strings.review.sectionOn(on, items.length)}</Badge>
          </div>
          <p className="text-sm text-fg-muted">
            {s.description} {s.explain}
          </p>
        </div>
        <button
          type="button"
          className="mt-0.5 flex shrink-0 cursor-pointer items-center gap-1 rounded-control px-2 py-1 text-sm font-semibold text-accent hover:bg-surface-2"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
          data-testid="sensitive-toggle"
        >
          {open ? s.hide : s.show(items.length)}
          <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
        </button>
      </div>
      {open ? (
        <div id={bodyId} className="border-t border-line px-4">
          {items.length === 0 ? (
            <p className="py-3 text-sm text-fg-muted">{s.none}</p>
          ) : (
            <ul className="divide-y divide-line">
              {items.map((item) => (
                <Row key={item.id} ctx={ctx} section="sensitive" item={item} onItem={onItem} />
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** Every line of the profile grouped by section, each with a switch and where it comes from. */
export function ReviewList({ ctx, onItem, onSection }: Props) {
  const bySection = new Map<SectionKey, AnyItem[]>(SECTION_KEYS.map((k) => [k, []]));
  for (const { section, item } of listItems(ctx)) if (section !== "about") bySection.get(section)?.push(item);
  return (
    <div className="flex flex-col gap-4" data-testid="profile-review">
      {SECTION_KEYS.filter((k) => k !== "sensitive").map((key) => (
        <Section key={key} ctx={ctx} section={key} items={bySection.get(key) ?? []} onItem={onItem} onSection={onSection} />
      ))}
      <Sensitive ctx={ctx} items={bySection.get("sensitive") ?? []} onItem={onItem} />
    </div>
  );
}
