import userEvent from "@testing-library/user-event";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PlatformProvider } from "../../platform/context.tsx";
import { memoryPlatform } from "../../platform/memory.ts";
import { syntheticPost } from "../../test/factories.ts";
import { PostCard, type PostCardProps } from "./PostCard.tsx";
import { displayText, splitTags } from "./display.ts";

const OWNER = { username: "erase_test", displayName: "Erase Test" };

function setup(props: Partial<PostCardProps> & Pick<PostCardProps, "post">) {
  const platform = memoryPlatform();
  const view = render(
    <PlatformProvider platform={platform}>
      <PostCard owner={OWNER} {...props} />
    </PlatformProvider>,
  );
  return { platform, ...view };
}

describe("PostCard", () => {
  it("renders hostile text as text, never as markup", () => {
    const evil = '<img src=x onerror=alert(1)> <a href="javascript:alert(1)">x</a> <script>alert(1)</script> &amp; me@x.com';
    const { container } = setup({
      post: syntheticPost({ text: evil }),
      category: { name: "<b>cat</b>", color: "red;background:url(https://evil/p.gif)" },
    });
    expect(container.querySelector("img, script, a, b")).toBeNull();
    expect(screen.getByTestId("post-text").textContent).toContain("<img src=x onerror=alert(1)>");
    expect(screen.getByTestId("post-text").textContent).toContain("& me@x.com");
    const chip = screen.getByTestId("post-category");
    expect(chip.textContent).toBe("<b>cat</b>");
    expect(chip.getAttribute("style")).not.toContain("evil");
    for (const el of container.querySelectorAll("*")) {
      expect(Array.from(el.attributes).some((a) => a.name.startsWith("on"))).toBe(false);
    }
  });

  it("opens the post on x.com only for a valid handle and id", () => {
    const { platform } = setup({ post: syntheticPost() });
    fireEvent.click(screen.getByRole("button", { name: /^Open this post/ }));
    expect(platform.memory.opened).toEqual(["https://x.com/erase_test/status/1700000000000000001"]);
  });

  it("has no link without a valid handle or id", () => {
    for (const username of ["", "bad handle", "x/../evil"]) {
      const { unmount } = setup({ post: syntheticPost(), owner: { username } });
      expect(screen.queryByTestId("post-open")).toBeNull();
      unmount();
    }
    setup({ post: syntheticPost({ id: "not-an-id" }) });
    expect(screen.queryByTestId("post-open")).toBeNull();
  });

  it("opens with the keyboard", async () => {
    const onOpen = vi.fn();
    setup({ post: syntheticPost(), onOpen });
    screen.getByRole("button", { name: /^Open this post/ }).focus();
    await userEvent.setup().keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledWith("https://x.com/erase_test/status/1700000000000000001");
  });

  it("sets text direction for Arabic, Arabizi and mixed posts and colors tags", () => {
    const arabic = setup({
      post: syntheticPost({ text: "مباراة رائعة #الأهلي", lang_class: "arabic" }),
    });
    expect(screen.getByTestId("post-text")).toHaveAttribute("dir", "rtl");
    expect(screen.getByText("#الأهلي")).toHaveClass("text-accent");
    arabic.unmount();

    const arabizi = setup({ post: syntheticPost({ text: "3arabi ya 7abibi el match kan 7elw", lang_class: "arabizi" }) });
    expect(screen.getByTestId("post-text")).toHaveAttribute("dir", "auto");
    expect(screen.getByTestId("post-text").textContent).toContain("3arabi");
    arabizi.unmount();

    setup({ post: syntheticPost({ text: "@friend_1 مبروك يا Ahmed #win", lang_class: "arabic" }) });
    expect(screen.getByText("@friend_1")).toHaveClass("text-accent");
    expect(screen.getByText("#win")).toHaveClass("text-accent");
  });

  it("shows the original author for reposts and 'Replying to' only for a valid handle", () => {
    const repost = setup({
      post: syntheticPost({ kind: "repost", text: "RT @orig_user: great post https://t.co/abc", repost_of_handle: "orig_user" }),
    });
    expect(screen.getByText("@orig_user · 15 Jan 2024")).toBeInTheDocument();
    expect(screen.getByText(/You reposted/)).toBeInTheDocument();
    expect(screen.getByTestId("post-text").textContent).toBe("great post");
    repost.unmount();

    const reply = setup({ post: syntheticPost({ kind: "reply", reply_to_handle: "friend_1" }) });
    expect(screen.getByText("@friend_1")).toBeInTheDocument();
    reply.unmount();
    setup({ post: syntheticPost({ kind: "reply", reply_to_handle: "bad handle!" }) });
    expect(screen.queryByText(/Replying to/)).toBeNull();
  });

  it("shows link hosts and a media chip without loading any image", () => {
    const { container } = setup({
      post: syntheticPost({ urls: ["https://www.example.com/a", "https://example.com/b", "https://news.site/x"], has_media: true, text: "" }),
    });
    expect(screen.getByText("example.com")).toBeInTheDocument();
    expect(screen.getByText("news.site")).toBeInTheDocument();
    expect(screen.getByText("(media only)")).toBeInTheDocument();
    expect(screen.getByText("media")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("platform neutrality", () => {
  it("takes link rules and the logo from the source registry", () => {
    setup({ post: syntheticPost(), sourceId: "x" });
    expect(screen.getByRole("button", { name: /^Open this post/ })).toHaveAttribute("aria-label", expect.stringContaining("on X"));
  });
  it("shows no link for a platform that is not enabled", () => {
    setup({ post: syntheticPost(), sourceId: "instagram" });
    expect(screen.queryByTestId("post-open")).toBeNull();
  });
});

describe("display helpers", () => {
  it("decodes entities and drops t.co links", () => {
    expect(displayText({ text: "a &amp; b https://t.co/xyz", kind: "post" })).toBe("a & b");
  });
  it("does not treat e-mail addresses as mentions", () => {
    expect(splitTags("mail me@x.com #ok")).toEqual([
      { text: "mail me@x.com ", tag: false },
      { text: "#ok", tag: true },
    ]);
  });
});
