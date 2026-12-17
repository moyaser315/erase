import { CoreError } from "@erase/core";
import { MemoryRouter } from "react-router-dom";
import { BackgroundTask, Button, Card, EmptyState, ErrorMessage, PlatformProvider, PostCard, StatTile, memoryPlatform, assignColors } from "../src/index.ts";
import { Inbox } from "lucide-react";
import { syntheticPost } from "../src/test/factories.ts";

const platform = memoryPlatform();
const owner = { username: "erase_test", displayName: "Erase Test" };
const colors = assignColors(["Football", "Design", "Unlabeled"]);

/** `?view=gallery`: the shared components in every state, for looking at (dev only). */
export function Gallery() {
  return (
    <PlatformProvider platform={platform}>
      <MemoryRouter>
        <div className="mx-auto flex max-w-5xl flex-col gap-6 p-8">
          <h1 className="text-3xl font-black">Component gallery</h1>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <StatTile title="Years on X" value="9" detail="since 2016" />
            <StatTile title="Busiest year" value="2019" detail="1,204 posts" color="#F91880" />
            <StatTile title="Top topic" value="كرة القدم" detail="31% of posts" color="#00BA7C" />
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <PostCard owner={owner} post={syntheticPost({ text: "Shipping the first version of #erase today with @friend_1 https://t.co/abc", likes: 120, reposts: 14, urls: ["https://github.com/x"] })} category={{ name: "Design", color: colors.get("Design")! }} relevance="keep" />
            <PostCard owner={owner} post={syntheticPost({ id: "2", text: "مباراة رائعة اليوم #الأهلي كان الأداء ممتازاً", lang_class: "arabic", likes: 3 })} category={{ name: "كرة القدم", color: colors.get("Football")! }} relevance="borderline" />
            <PostCard owner={owner} post={syntheticPost({ id: "3", text: "3arabi ya 7abibi el match kan 7elw awi", lang_class: "arabizi" })} relevance="off_topic" />
            <PostCard owner={owner} post={syntheticPost({ id: "4", kind: "repost", text: "RT @orig_user: great thread on local-first apps", repost_of_handle: "orig_user", has_media: true })} />
            <PostCard owner={owner} post={syntheticPost({ id: "5", kind: "reply", reply_to_handle: "friend_1", text: "@friend_1 مبروك يا Ahmed #win" , lang_class: "arabic"})} />
            <PostCard owner={{ username: "" }} post={syntheticPost({ id: "6", has_media: true, text: "" })} />
          </div>
          <div className="flex gap-3">
            <Button>Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="keep">Keep</Button>
            <Button variant="danger">Delete</Button>
            <Button variant="ghost">Ghost</Button>
          </div>
          <ErrorMessage error={new CoreError("llm_unavailable", "x")} onAction={() => {}} />
          <BackgroundTask task={{ id: "a", title: "Understanding your posts", detail: "Reading 1,204 of 3,248", progress: 0.37, startedAt: 0, etaSeconds: 150, cancel: () => {} }} />
          <Card>
            <EmptyState icon={<Inbox />} title="Nothing to review" description="Posts we are not sure about will show up here." action={<Button>Go to Topics</Button>} />
          </Card>
        </div>
      </MemoryRouter>
    </PlatformProvider>
  );
}
