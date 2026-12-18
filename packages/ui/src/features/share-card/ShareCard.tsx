import type { CSSProperties, ReactNode } from "react";
import { ACCENT, LANG_COLORS, safeColor } from "../../theme/index.ts";
import { CARD_COLORS, SIZES, type CardTheme, type DesignId, type Include, type SizeId, type ThemeColors } from "./designs.ts";
import type { ShareData, ShareTopic } from "./model.ts";
import { strings } from "./strings.ts";

const FONT = '"Inter Variable", "IBM Plex Sans Arabic", "Noto Sans Arabic", system-ui, sans-serif';

export interface ShareCardProps {
  design: DesignId;
  size: SizeId;
  theme: CardTheme;
  data: ShareData;
  include: Include;
}

interface Ctx {
  c: ThemeColors;
  /** Pixels per design unit; designs are drawn for 1200 wide. */
  u: number;
  portrait: boolean;
  /** Wide and short (the X post size): fewer rows fit. */
  landscape: boolean;
  data: ShareData;
  include: Include;
}

/** The picture itself: fixed pixel size, inline styles only, so it renders the same on screen and in the PNG. */
export function ShareCard({ design, size, theme, data, include }: ShareCardProps) {
  const { width, height } = SIZES[size];
  const c = CARD_COLORS[theme];
  const ctx: Ctx = { c, u: width / 1200, portrait: height > width * 1.1, landscape: height < width * 0.8, data, include };
  const { u } = ctx;
  const root: CSSProperties = {
    width,
    height,
    boxSizing: "border-box",
    position: "relative",
    overflow: "hidden",
    padding: 64 * u,
    display: "flex",
    flexDirection: "column",
    fontFamily: FONT,
    color: c.fg,
    background: `radial-gradient(ellipse at 100% 0%, ${c.glow} 0%, transparent 60%), linear-gradient(160deg, ${c.bg} 0%, ${c.bg2} 100%)`,
  };
  return (
    <div style={root} data-testid="share-card" data-design={design} data-size={size} data-theme={theme}>
      {design === "eras" && <ErasDesign {...ctx} />}
      {design === "topics" && <TopicsDesign {...ctx} />}
      {design === "hours" && <HoursDesign {...ctx} />}
      {design === "thenNow" && <ThenNowDesign {...ctx} />}
      <Footer {...ctx} />
    </div>
  );
}

function Header({ ctx, title, sub }: { ctx: Ctx; title: string; sub?: string }) {
  const { u, c, data, include } = ctx;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 * u }}>
      {include.handle && data.handle !== null ? (
        <div dir="ltr" style={{ fontSize: 26 * u, fontWeight: 600, color: ACCENT }}>
          @{data.handle}
        </div>
      ) : null}
      <div style={{ fontSize: 68 * u, fontWeight: 800, letterSpacing: -1.5 * u, lineHeight: 1.05 }}>{title}</div>
      {sub ? <div style={{ fontSize: 28 * u, color: c.muted, fontWeight: 500 }}>{sub}</div> : null}
    </div>
  );
}

function Footer({ u, c, data, include }: Ctx) {
  const parts: string[] = [];
  if (include.numbers) {
    if (data.postCount > 0) parts.push(strings.card.posts(data.postCount));
    if (data.yearsActive > 0) parts.push(strings.card.years(data.yearsActive));
  }
  return (
    <div
      style={{
        position: "absolute",
        left: 64 * u,
        right: 64 * u,
        bottom: 40 * u,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        fontSize: 22 * u,
        color: c.muted,
      }}
    >
      <span>{parts.join(" · ")}</span>
      <span dir="ltr" style={{ display: "flex", alignItems: "center", gap: 10 * u, fontWeight: 700, color: c.fg, opacity: 0.85 }}>
        <span
          style={{
            width: 30 * u,
            height: 30 * u,
            borderRadius: 9 * u,
            background: ACCENT,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#fff",
            fontSize: 20 * u,
            fontWeight: 800,
            lineHeight: 1,
          }}
        >
          e
        </span>
        {strings.card.mark}
      </span>
    </div>
  );
}

/** A name that may be Arabic: it takes the direction of its own text. */
function Name({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <span
      dir="auto"
      style={{ unicodeBidi: "plaintext", textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, ...style }}
    >
      {children}
    </span>
  );
}

/** The part under the header: fills the rest of the card and sits in the middle of it. */
function Body({ ctx, gap, children }: { ctx: Ctx; gap: number; children: ReactNode }) {
  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", gap: gap * ctx.u, paddingTop: 20 * ctx.u, paddingBottom: 70 * ctx.u }}>
      {children}
    </div>
  );
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function Empty({ ctx, text }: { ctx: Ctx; text: string }) {
  return <div style={{ marginTop: 60 * ctx.u, fontSize: 32 * ctx.u, color: ctx.c.muted }}>{text}</div>;
}

function LanguageBar({ ctx }: { ctx: Ctx }) {
  const { u, c, data } = ctx;
  const items = [
    { key: "arabic", label: strings.card.arabic, value: data.languages.arabic, color: LANG_COLORS.arabic },
    { key: "arabizi", label: strings.card.arabizi, value: data.languages.arabizi, color: LANG_COLORS.arabizi },
    { key: "latin", label: strings.card.latin, value: data.languages.latin, color: LANG_COLORS.latin },
  ].filter((i) => i.value >= 0.01);
  if (items.length === 0) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 * u }}>
      <div style={{ display: "flex", height: 16 * u, borderRadius: 8 * u, overflow: "hidden", background: c.track }} dir="ltr">
        {items.map((i) => (
          <div key={i.key} style={{ width: `${i.value * 100}%`, background: safeColor(i.color) }} />
        ))}
      </div>
      <div style={{ display: "flex", gap: 28 * u, fontSize: 22 * u, color: c.muted, flexWrap: "wrap" }}>
        {items.map((i) => (
          <span key={i.key} style={{ display: "flex", alignItems: "center", gap: 8 * u }}>
            <span style={{ width: 12 * u, height: 12 * u, borderRadius: 6 * u, background: safeColor(i.color) }} />
            {i.label} {pct(i.value)}
          </span>
        ))}
      </div>
    </div>
  );
}

function ErasDesign(ctx: Ctx) {
  const { u, c, data, portrait } = ctx;
  const eras = data.eras;
  const first = eras[0];
  const title = strings.card.erasTitle;
  const sub = first && data.lastYear !== null && data.firstYear !== null ? strings.card.erasSub(data.firstYear, data.lastYear, data.yearsActive) : undefined;
  const q = (s: string) => Number(s.slice(0, 4)) * 4 + Number(s.slice(5));
  const startQ = first ? q(first.start) : 0;
  const endQ = eras.length > 0 ? q(eras[eras.length - 1]!.end) : 0;
  const span = Math.max(1, endQ - startQ + 1);
  const limit = portrait ? 7 : ctx.landscape ? 3 : 5;
  const listed = [...eras].sort((a, b) => b.quarters - a.quarters).slice(0, limit).sort((a, b) => (a.start < b.start ? -1 : 1));
  const years: number[] = [];
  if (first) for (let y = first.startYear; y <= eras[eras.length - 1]!.endYear; y++) years.push(y);
  const yearStep = Math.ceil(years.length / (portrait ? 6 : 9));
  return (
    <>
      <Header ctx={ctx} title={title} {...(sub ? { sub } : {})} />
      {eras.length === 0 ? (
        <Empty ctx={ctx} text={strings.card.noEras} />
      ) : (
        <Body ctx={ctx} gap={portrait ? 44 : 26}>
          <div>
            <div dir="ltr" style={{ position: "relative", height: (portrait ? 240 : 90) * u, borderRadius: 18 * u, overflow: "hidden", background: c.track }}>
              {eras.map((e, i) => (
                <div
                  key={i}
                  style={{
                    position: "absolute",
                    top: 0,
                    bottom: 0,
                    left: `${((q(e.start) - startQ) / span) * 100}%`,
                    width: `${(e.quarters / span) * 100}%`,
                    background: safeColor(e.color),
                    borderRight: i < eras.length - 1 ? `${3 * u}px solid ${c.bg}` : "none",
                    boxSizing: "border-box",
                  }}
                />
              ))}
            </div>
            <div dir="ltr" style={{ position: "relative", height: 30 * u, marginTop: 10 * u, fontSize: 20 * u, color: c.muted }}>
              {years.map((y, i) =>
                i % yearStep === 0 ? (
                  <span key={y} style={{ position: "absolute", left: `${(((y - first!.startYear) * 4) / span) * 100}%` }}>
                    {y}
                  </span>
                ) : null,
              )}
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: (portrait ? 24 : 16) * u }}>
            {listed.map((e, i) => (
              <div key={i} style={{ display: "flex", alignItems: "center", gap: 20 * u, fontSize: (portrait ? 38 : 34) * u }}>
                <span style={{ width: 22 * u, height: 22 * u, borderRadius: 11 * u, background: safeColor(e.color), flexShrink: 0 }} />
                <Name style={{ fontWeight: 700, flex: 1 }}>{e.name}</Name>
                <span dir="ltr" style={{ color: c.muted, fontSize: 28 * u, flexShrink: 0 }}>
                  {e.startYear === e.endYear ? e.startYear : `${e.startYear}–${e.endYear}`}
                </span>
              </div>
            ))}
          </div>
        </Body>
      )}
    </>
  );
}

function TopicBars({ ctx, topics, bar }: { ctx: Ctx; topics: ShareTopic[]; bar: number }) {
  const { u, c } = ctx;
  const max = Math.max(0.0001, ...topics.map((t) => t.share));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: bar * 0.55 * u }}>
      {topics.map((t, i) => (
        <div key={i} style={{ display: "flex", flexDirection: "column", gap: 8 * u }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 20 * u, fontSize: 32 * u }}>
            <Name style={{ fontWeight: 700 }}>{t.name}</Name>
            <span style={{ color: c.muted, fontWeight: 600, flexShrink: 0 }}>{pct(t.share)}</span>
          </div>
          <div dir="ltr" style={{ height: bar * u, borderRadius: bar * u, background: c.track, overflow: "hidden" }}>
            <div style={{ width: `${(t.share / max) * 100}%`, height: "100%", borderRadius: bar * u, background: safeColor(t.color) }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function TopicsDesign(ctx: Ctx) {
  const { data, portrait, include } = ctx;
  const topics = data.topics.slice(0, portrait ? 6 : 5);
  return (
    <>
      <Header ctx={ctx} title={strings.card.topicsTitle} sub={strings.card.topicsSub} />
      <Body ctx={ctx} gap={portrait ? 56 : 34}>
        {topics.length === 0 ? <Empty ctx={ctx} text={strings.card.noTopics} /> : <TopicBars ctx={ctx} topics={topics} bar={portrait ? 30 : 20} />}
        {include.languages ? <LanguageBar ctx={ctx} /> : null}
      </Body>
    </>
  );
}

function HoursDesign(ctx: Ctx) {
  const { u, c, data, portrait, include } = ctx;
  const { hours, peakHour, busiestDay, days } = data.rhythm;
  const max = Math.max(1, ...hours);
  const chartH = (portrait ? 400 : 210) * u;
  const dayMax = Math.max(1, ...days);
  const weekdays =
    include.weekdays && busiestDay !== null ? (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 * u, width: portrait ? undefined : 300 * u, flexShrink: 0 }}>
        <div dir="ltr" style={{ display: "flex", gap: 8 * u, alignItems: "flex-end", height: 110 * u }}>
          {days.map((n, d) => (
            <div key={d} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6 * u, justifyContent: "flex-end", height: "100%" }}>
              <div style={{ width: "100%", height: Math.max(6 * u, (n / dayMax) * 80 * u), borderRadius: 6 * u, background: d === busiestDay ? ACCENT : c.track }} />
              <span style={{ fontSize: 18 * u, color: c.muted, lineHeight: 1 }}>{strings.weekdaysShort[d]}</span>
            </div>
          ))}
        </div>
        <div style={{ fontSize: 26 * u, fontWeight: 600 }}>{strings.card.busiestDay(strings.weekdays[busiestDay]!)}</div>
      </div>
    ) : null;
  return (
    <>
      <Header
        ctx={ctx}
        title={strings.card.hoursTitle}
        {...(peakHour !== null ? { sub: strings.card.peak(strings.hours[peakHour]!) } : {})}
      />
      <Body ctx={ctx} gap={portrait ? 56 : 0}>
        <div style={{ display: "flex", flexDirection: portrait ? "column" : "row", gap: (portrait ? 56 : 48) * u, alignItems: portrait ? "stretch" : "flex-end" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div dir="ltr" style={{ display: "flex", alignItems: "flex-end", gap: 8 * u, height: chartH }}>
              {hours.map((n, h) => (
                <div
                  key={h}
                  style={{ flex: 1, height: Math.max(6 * u, (n / max) * chartH), borderRadius: 8 * u, background: h === peakHour ? ACCENT : c.track }}
                />
              ))}
            </div>
            <div dir="ltr" style={{ display: "flex", justifyContent: "space-between", marginTop: 12 * u, fontSize: 22 * u, color: c.muted }}>
              {[0, 6, 12, 18, 23].map((h) => (
                <span key={h}>{strings.hours[h]}</span>
              ))}
            </div>
          </div>
          {weekdays}
        </div>
      </Body>
    </>
  );
}

function Column({ ctx, title, topics }: { ctx: Ctx; title: string; topics: ShareTopic[] }) {
  const { u, c } = ctx;
  return (
    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 22 * u }}>
      <div style={{ fontSize: 26 * u, fontWeight: 700, color: c.muted, textTransform: "uppercase", letterSpacing: 1.5 * u }}>{title}</div>
      {topics.length === 0 ? (
        <div style={{ fontSize: 26 * u, color: c.muted }}>{strings.card.noTopics}</div>
      ) : (
        topics.map((t, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 14 * u, fontSize: 32 * u }}>
            <span style={{ width: 18 * u, height: 18 * u, borderRadius: 9 * u, background: safeColor(t.color), flexShrink: 0 }} />
            <Name style={{ fontWeight: 700, flex: 1 }}>{t.name}</Name>
            <span style={{ color: c.muted, fontSize: 26 * u, flexShrink: 0 }}>{pct(t.share)}</span>
          </div>
        ))
      )}
    </div>
  );
}

function TrendChip({ ctx, label, name, color }: { ctx: Ctx; label: string; name: string; color: string }) {
  const { u, c } = ctx;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14 * u,
        padding: `${12 * u}px ${22 * u}px`,
        borderRadius: 999,
        background: c.track,
        fontSize: 26 * u,
        minWidth: 0,
      }}
    >
      <span style={{ color: c.muted, fontWeight: 600, flexShrink: 0 }}>{label}</span>
      <span style={{ width: 14 * u, height: 14 * u, borderRadius: 7 * u, background: safeColor(color), flexShrink: 0 }} />
      <Name style={{ fontWeight: 700 }}>{name}</Name>
    </div>
  );
}

function ThenNowDesign(ctx: Ctx) {
  const { u, data, portrait, include } = ctx;
  return (
    <>
      <Header ctx={ctx} title={strings.card.thenNowTitle} />
      <Body ctx={ctx} gap={portrait ? 48 : 34}>
      <div style={{ display: "flex", flexDirection: portrait ? "column" : "row", gap: (portrait ? 44 : 56) * u }}>
        <Column ctx={ctx} title={strings.card.then(data.then.year)} topics={data.then.topics} />
        <Column ctx={ctx} title={strings.card.now(data.now.year)} topics={data.now.topics} />
      </div>
      <div style={{ display: "flex", gap: 16 * u, flexWrap: "wrap" }}>
        {data.rising ? <TrendChip ctx={ctx} label={strings.card.rising} name={data.rising.name} color={data.rising.color} /> : null}
        {data.leftBehind ? <TrendChip ctx={ctx} label={strings.card.leftBehind} name={data.leftBehind.name} color={data.leftBehind.color} /> : null}
      </div>
      {include.languages ? <LanguageBar ctx={ctx} /> : null}
      </Body>
    </>
  );
}
