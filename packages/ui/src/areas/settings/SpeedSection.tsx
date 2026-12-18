import { useEffect, useId, useState } from "react";
import { Button, toast } from "../../components/index.ts";
import { usePlatform } from "../../platform/context.tsx";
import { DEFAULT_SPEED, HARD_LIMITS, loadDeletionSpeed, postsPerDay, saveDeletionSpeed, type DeletionSpeed } from "./deletion-speed.ts";
import { Section } from "./Section.tsx";
import { strings } from "./strings.ts";

function Slider({ label, value, min, max, onChange, text }: { label: string; value: number; min: number; max: number; onChange(v: number): void; text: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <label htmlFor={id} className="font-semibold">
          {label}
        </label>
        <span className="text-fg-muted">{text}</span>
      </div>
      <input id={id} type="range" min={min} max={max} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--color-accent)]" />
    </div>
  );
}

/** Deletion speed: the user can only go slower than the limits. */
export function SpeedSection() {
  const platform = usePlatform();
  const t = strings.speed;
  const [speed, setSpeed] = useState<DeletionSpeed>(DEFAULT_SPEED);

  useEffect(() => {
    let live = true;
    void loadDeletionSpeed(platform.files).then((s) => live && setSpeed(s));
    return () => {
      live = false;
    };
  }, [platform]);

  const update = (patch: Partial<DeletionSpeed>): void => {
    const next = { ...speed, ...patch };
    // The day cap can't be below the hour cap's single hour.
    setSpeed(next);
    void saveDeletionSpeed(platform.files, next).then((clean) => setSpeed(clean));
  };

  return (
    <Section id="speed" title={strings.sections.speed} description={t.help}>
      <Slider
        label={t.perHour}
        value={speed.perHour}
        min={5}
        max={HARD_LIMITS.perHour}
        onChange={(perHour) => update({ perHour })}
        text={speed.perHour === HARD_LIMITS.perHour ? t.limit(speed.perHour) : String(speed.perHour)}
      />
      <Slider
        label={t.perDay}
        value={speed.perDay}
        min={20}
        max={HARD_LIMITS.perDay}
        onChange={(perDay) => update({ perDay })}
        text={speed.perDay === HARD_LIMITS.perDay ? t.limit(speed.perDay) : String(speed.perDay)}
      />
      <Slider
        label={t.pause}
        value={speed.minDelayS}
        min={HARD_LIMITS.minDelayS}
        max={30}
        onChange={(minDelayS) => update({ minDelayS })}
        text={speed.minDelayS === HARD_LIMITS.minDelayS ? `${t.seconds(speed.minDelayS)} (the fastest allowed)` : t.seconds(speed.minDelayS)}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold" data-testid="speed-estimate">
          {t.estimate(postsPerDay(speed))}
        </p>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setSpeed({ ...DEFAULT_SPEED });
            void saveDeletionSpeed(platform.files, DEFAULT_SPEED).then(() => toast(t.saved));
          }}
        >
          {t.reset}
        </Button>
      </div>
    </Section>
  );
}
