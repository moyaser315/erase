import type { CategoryProfile } from "@erase/core";
import { Link } from "react-router-dom";
import { Switch } from "../../components/index.ts";
import { cn } from "../../lib/cn.ts";
import { safeColor } from "../../theme/tokens.ts";
import { yearSpan } from "./format.ts";
import { InlineRename } from "./InlineRename.tsx";
import { renameProblem, type TopicModel, type TopicStatus } from "./model.ts";
import { Sparkline } from "./Sparkline.tsx";
import { strings } from "./strings.ts";
import { TopicMenu } from "./TopicMenu.tsx";

export interface TopicTileProps {
  model: TopicModel;
  profile: CategoryProfile;
  status: TopicStatus;
  /** False when the topic can't carry a mark (posts without an AI label). */
  canMark: boolean;
  renaming: boolean;
  dragging: boolean;
  dropTarget: boolean;
  onToggleDelete(deleteAll: boolean): void;
  onStartRename(): void;
  onRename(text: string): void;
  onCancelRename(): void;
  onMerge(): void;
  onHide(): void;
  onDragStart(): void;
  onDragEnd(): void;
  onDragOver(): void;
  onDragLeave(): void;
  onDrop(): void;
}

function builtinText(profile: CategoryProfile, source: TopicModel["source"]): string {
  if (profile.description !== "") return profile.description;
  if (profile.id === -2) return strings.builtin.unlabeled;
  return source === "ai" || profile.name === "No topic" ? strings.builtin.noTopic : strings.builtin.noText;
}

/** One topic: name, numbers, per-year bars and the keep or delete switch. The name opens the topic; the rest is controls. */
export function TopicTile(p: TopicTileProps) {
  const { profile, status, model } = p;
  const color = safeColor(model.colors.get(String(profile.id)));
  const { first, last } = yearSpan(profile.per_year);
  const description = profile.builtin ? builtinText(profile, model.source) : profile.description;
  const marked = status.deleting > 0;
  const statusText = !p.canMark
    ? strings.tile.noSwitch
    : status.deleting === 0
      ? strings.tile.keeping
      : status.deleting === status.total
        ? strings.tile.deletingAll(status.total)
        : strings.tile.deletingSome(status.deleting, status.total);
  const draggable = !profile.builtin && !p.renaming;
  return (
    <li
      data-testid="topic-tile"
      data-topic-id={profile.id}
      data-topic-name={profile.name}
      draggable={draggable}
      onDragStart={(e) => {
        if (!draggable) return;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(profile.id));
        p.onDragStart();
      }}
      onDragEnd={p.onDragEnd}
      onDragOver={(e) => {
        if (profile.builtin) return;
        e.preventDefault();
        p.onDragOver();
      }}
      onDragLeave={p.onDragLeave}
      onDrop={(e) => {
        e.preventDefault();
        p.onDrop();
      }}
      className={cn(
        "relative flex flex-col overflow-hidden rounded-card border border-line bg-surface transition",
        marked && "border-danger/50",
        p.dragging && "opacity-50",
        p.dropTarget && "ring-2 ring-accent",
      )}
    >
      <div aria-hidden className="h-1.5 w-full" style={{ background: color }} />
      <div className="flex flex-1 flex-col gap-2 p-4">
        {p.renaming ? (
          <InlineRename
            initial={profile.name}
            validate={(text) => renameProblem(model, profile.id, text)}
            onSave={p.onRename}
            onCancel={p.onCancelRename}
          />
        ) : (
          <Link
            to={`/topics/${profile.id}`}
            data-tile-link
            className="group -m-1 flex flex-col gap-2 rounded-xl p-1 outline-offset-2"
          >
            <span dir="auto" className="line-clamp-2 break-words text-lg font-extrabold leading-snug group-hover:text-accent">
              {profile.name}
            </span>
            <span className="flex flex-wrap items-baseline gap-x-2 text-sm text-fg-muted">
              <span className="font-semibold text-fg">{strings.posts(profile.count)}</span>
              <span>{strings.tile.share(profile.share)}</span>
              <span>{strings.tile.years(first, last)}</span>
            </span>
            <Sparkline name={profile.name} perYear={profile.per_year} color={color} />
            {description !== "" ? (
              <span dir="auto" className="line-clamp-2 text-sm text-fg-muted">
                {description}
              </span>
            ) : null}
          </Link>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-line px-4 py-2.5">
        {p.canMark ? (
          <Switch
            aria-label={strings.tile.deleteSwitch(profile.name)}
            checked={marked && status.deleting === status.total}
            onCheckedChange={p.onToggleDelete}
            className="data-[state=checked]:bg-danger"
          />
        ) : null}
        <span className={cn("min-w-0 flex-1 truncate text-sm", marked ? "font-semibold text-danger" : "text-fg-muted")} data-testid="topic-status">
          {statusText}
        </span>
        {profile.builtin ? null : <TopicMenu name={profile.name} onRename={p.onStartRename} onMerge={p.onMerge} onHide={p.onHide} />}
      </div>
    </li>
  );
}
