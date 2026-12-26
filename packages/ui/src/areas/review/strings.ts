/** All user-visible text of the review area. Keep every string here so an Arabic interface can be added later. */
export const strings = {
  title: "Review",
  intro: "A few posts could go either way. Decide them one at a time.",
  keep: "Keep",
  delete: "Delete",
  undo: "Undo",
  skip: "Skip for now",
  openOn: (platformName: string) => `Open on ${platformName}`,
  keysHint: "Keys: ← delete · → keep · U undo · S skip · Space open",
  progress: (n: number, total: number) => `${n.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`,
  progressLabel: "Review progress",
  reasons: {
    disagree: "Your topics disagree",
    borderline: "Fits your focus: borderline",
    low: "The AI wasn't sure about this one",
    unclassified: "The AI couldn't sort this one",
    weak: "Not a clear fit for its topic",
  },
  reasonDetail: {
    disagree: (deleteTopic: string, keepTopic: string) => `"${deleteTopic}" is set to delete, but "${keepTopic}" is set to keep.`,
    borderline: "It only partly fits what you want your account to be about.",
    low: "The AI had low confidence in the topic it chose.",
    unclassified: "The AI could not decide on a topic for this post.",
    weak: "It sits at the edge of a topic you chose to delete, so it may not belong there.",
  },
  ifSkipped: {
    keep: "If you skip it, it stays.",
    delete: "If you skip it, it will be deleted.",
  },
  done: {
    title: "All reviewed",
    body: (kept: number, deleted: number) =>
      `You decided ${(kept + deleted).toLocaleString("en-US")} posts: ${kept.toLocaleString("en-US")} kept, ${deleted.toLocaleString("en-US")} to delete. Nothing is deleted until you confirm it in Clean up.`,
    action: "Go to Clean up",
    undoLast: "Undo last decision",
  },
  skippedLeft: {
    title: "Only skipped posts are left",
    body: (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "post was" : "posts were"} skipped. Look at ${n === 1 ? "it" : "them"} now, or leave ${n === 1 ? "it" : "them"} for later.`,
    action: "Review skipped posts",
    later: "Go to Clean up",
  },
  nothing: {
    title: "Nothing to review",
    body: "None of your posts are in doubt, so there is nothing for you to decide.",
    action: "Go to Clean up",
  },
  noTopics: {
    title: "Pick topics to delete first",
    body: "Posts that sit between a topic you delete and one you keep show up here, so you can decide them one at a time. Choose which topics to delete, then come back.",
    action: "Go to Topics",
  },
  loading: {
    title: "Getting your posts ready",
    body: "This only takes a moment.",
  },
} as const;
