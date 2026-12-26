import { Heart, Image as ImageIcon, Link2, Repeat2 } from "lucide-react";
import type { ReactNode } from "react";
import type { Relevance } from "@erase/core";
import { usePlatform } from "../../platform/context.tsx";
import { ACCENT, MUTED, RELEVANCE_COLORS, safeColor } from "../../theme/tokens.ts";
import { cn } from "../../lib/cn.ts";
import {
  displayText,
  linkHosts,
  postLink,
  shortDate,
  splitTags,
  textDirection,
  type PostForCard,
} from "./display.ts";
import { DEFAULT_SOURCE_ID, getSource } from "../../sources/registry.ts";

export interface PostCardOwner {
  /** Handle without `@`; may be empty. */
  username: string;
  displayName?: string | null;
}

export interface PostCardProps {
  post: PostForCard;
  owner: PostCardOwner;
  /** Topic chip. The color is checked; anything but a 6-digit hex becomes gray. */
  category?: { name: string; color?: string } | null;
  relevance?: Relevance | null;
  /** Platform the post came from (source registry id); decides the logo, the link and handle rules. Default: the first source. */
  sourceId?: string;
  /** Replaces the default "open on the platform". */
  onOpen?: (url: string) => void;
  /**
   * `card` (default): a bordered card. `row`: a dense row like X's timeline, avatar on the side, no border, for long
   * lists where the posts should get the space.
   */
  variant?: "card" | "row";
  /** Controls at the end of the footer line (row keep/delete buttons). Clicks there don't open the post. */
  actions?: ReactNode;
  className?: string;
}

const RELEVANCE_TEXT: Record<Relevance, string> = { keep: "fits", borderline: "borderline", off_topic: "off topic" };

/**
 * A post as it looks on X. All text renders as React text (never HTML). The card opens
 * the platform's post link only when the handle and id both validate.
 */
export function PostCard({ post, owner, category, relevance, onOpen, sourceId = DEFAULT_SOURCE_ID, variant = "card", actions, className }: PostCardProps) {
  const platform = usePlatform();
  const source = getSource(sourceId);
  const isHandle = source.isHandle;
  const PlatformIcon = source.icon;
  let name = owner.displayName || owner.username || "You";
  let handle = isHandle(owner.username) ? `@${owner.username}` : "";
  let avatar = ACCENT;
  if (post.kind === "repost" && post.repost_of_handle && isHandle(post.repost_of_handle)) {
    // As on X: a repost shows the original author; the link still opens it through the user's own repost id.
    name = post.repost_of_handle;
    handle = `@${post.repost_of_handle}`;
    avatar = MUTED;
  }
  const initial = Array.from(name.trim())[0]?.toUpperCase() || "?";
  const text = displayText(post);
  const parts = splitTags(text);
  const hosts = linkHosts(post.urls);
  const url = postLink(source, owner.username, post);
  const open = (): void => {
    if (url === null) return;
    if (onOpen) onOpen(url);
    else void platform.openExternal(url).catch(() => undefined);
  };
  const label = url !== null ? `Open this post on ${source.name}, ${shortDate(post.created_at)}` : undefined;
  const row = variant === "row";
  const avatarEl = (
    <div
      aria-hidden
      className={cn("flex shrink-0 items-center justify-center rounded-full font-semibold text-white", row ? "size-8 text-sm" : "size-9 text-base")}
      style={{ background: avatar }}
    >
      {initial}
    </div>
  );
  const openButton =
    url !== null ? (
      <button
        type="button"
        aria-label={label}
        title={label}
        data-testid="post-open"
        onClick={(event) => {
          event.stopPropagation();
          open();
        }}
        className="-m-1.5 ms-auto shrink-0 rounded-lg p-1.5 text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
      >
        <PlatformIcon className="size-4" />
      </button>
    ) : (
      <PlatformIcon className="ms-auto size-4 shrink-0 text-fg-muted opacity-60" />
    );
  const context = (
    <>
      {post.kind === "reply" && post.reply_to_handle && isHandle(post.reply_to_handle) && (
        <div className={cn("text-sm text-fg-muted", row ? "mt-0.5" : "mt-1.5")}>
          Replying to <span className="text-accent">@{post.reply_to_handle}</span>
        </div>
      )}
      {post.kind === "repost" && (
        <div className={cn("flex items-center gap-1 text-sm text-fg-muted", row ? "mt-0.5" : "mt-1.5")}>
          <Repeat2 className="size-3.5" aria-hidden /> You reposted
        </div>
      )}
    </>
  );
  const textEl = (
    <div
      dir={textDirection(post)}
      className={cn("whitespace-pre-wrap break-words font-post text-[15px]", row ? "mt-1 leading-normal" : "my-2.5 leading-relaxed")}
      data-testid="post-text"
    >
      {text === "" && post.has_media ? (
        <span className="text-fg-muted">(media only)</span>
      ) : (
        parts.map((part, i) =>
          part.tag ? (
            // <bdi> keeps "@name" / "#tag" together as one unit inside right-to-left text.
            <bdi key={i} className="text-accent">
              {part.text}
            </bdi>
          ) : (
            part.text
          ),
        )
      )}
    </div>
  );
  const attachments =
    hosts.length > 0 || post.has_media ? (
      <div className={cn("flex flex-wrap gap-1.5", row ? "mt-1.5" : "mb-2")}>
        {hosts.map((h) => (
          <span key={h} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-xs text-fg-muted">
            <Link2 className="size-3" aria-hidden /> {h}
          </span>
        ))}
        {post.has_media && (
          <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-xs text-fg-muted">
            <ImageIcon className="size-3" aria-hidden /> media
          </span>
        )}
      </div>
    ) : null;
  const footer = (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-fg-muted", row && "mt-1.5")}>
      <span className="inline-flex items-center gap-1">
        <Heart className="size-3.5" aria-hidden /> {post.likes}
      </span>
      <span className="inline-flex items-center gap-1">
        <Repeat2 className="size-3.5" aria-hidden /> {post.reposts}
      </span>
      {category && (
        <span
          dir="auto"
          data-testid="post-category"
          className="inline-flex max-w-full items-center gap-1.5 rounded-full border bg-surface-2 px-2.5 py-0.5 text-xs font-semibold text-fg"
          style={{ borderColor: safeColor(category.color) }}
        >
          <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: safeColor(category.color) }} />
          <span className="truncate">{category.name}</span>
        </span>
      )}
      {relevance && (
        <span
          className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-xs font-medium text-fg"
          data-testid="post-relevance"
        >
          <span aria-hidden className="size-1.5 rounded-full" style={{ background: RELEVANCE_COLORS[relevance] }} />
          {RELEVANCE_TEXT[relevance]}
        </span>
      )}
      {actions ? (
        // Buttons here act on the row; they must not also open the post.
        <div className="ms-auto flex items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
          {actions}
        </div>
      ) : null}
    </div>
  );
  const clickable = url !== null ? { onClick: open } : {};
  if (row) {
    return (
      <article
        data-testid="post-card"
        data-post-id={post.id}
        data-variant="row"
        {...clickable}
        className={cn("flex gap-3 px-4 py-3 text-fg transition-colors", url !== null && "cursor-pointer hover:bg-surface-2/60", className)}
      >
        {avatarEl}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[15px] leading-tight">
            <span dir="auto" className="min-w-0 truncate font-semibold">
              {name}
            </span>
            <span className="shrink-0 truncate text-sm text-fg-muted">
              {handle}
              {handle ? " · " : ""}
              {shortDate(post.created_at)}
            </span>
            {openButton}
          </div>
          {context}
          {textEl}
          {attachments}
          {footer}
        </div>
      </article>
    );
  }
  return (
    <article
      data-testid="post-card"
      data-post-id={post.id}
      // A click anywhere on the card opens the post; keyboard and screen-reader users get the real button in
      // the corner, so the card itself stays a plain article whose name is the post's own text.
      {...clickable}
      className={cn(
        "rounded-card border border-line bg-surface px-4 py-3.5 text-fg shadow-sm transition-[transform,box-shadow,border-color] duration-200",
        url !== null && "cursor-pointer hover:-translate-y-px hover:border-line-strong/60 hover:shadow-md",
        className,
      )}
    >
      <div className="flex items-center gap-2.5">
        {avatarEl}
        <div className="min-w-0 leading-tight">
          <div dir="auto" className="truncate text-[15px] font-semibold">
            {name}
          </div>
          <div className="text-sm text-fg-muted">
            {handle}
            {handle ? " · " : ""}
            {shortDate(post.created_at)}
          </div>
        </div>
        {openButton}
      </div>
      {context}
      {textEl}
      {attachments}
      {footer}
    </article>
  );
}
