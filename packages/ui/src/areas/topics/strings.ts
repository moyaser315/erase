/** All user-visible text of the topics area. Keep every string here so an Arabic interface can be added later. */
const n = (value: number): string => value.toLocaleString("en");
const posts = (count: number): string => `${n(count)} ${count === 1 ? "post" : "posts"}`;

export const strings = {
  title: "Topics",
  subtitle: "Choose what stays and what goes, one topic at a time. Nothing is deleted until you confirm it in Clean up.",
  posts,
  number: n,
  aiBadge: "Topics written by AI",
  basicBadge: "Starter topics",
  basicHint:
    "erase matched your posts to a built-in list of about 60 common topics, on this computer. These will change: set up an AI (free on your computer with Ollama, or an online service with your own key) and it rewrites your topics from your own posts, so they become more personal and more precise.",
  commonWords: (words: readonly string[]) => `Common words: ${words.join(", ")}`,

  loading: "Reading your posts…",
  loadingHint: "Your topics appear here as soon as your posts are ready.",
  noAccount: "Open your archive first",
  noAccountHint: "Topics appear once your archive is read.",
  noPosts: "No topics yet",
  noPostsHint: "There aren't enough posts with text to group into topics.",

  search: {
    label: "Search every post",
    placeholder: "Search every post (press / to jump here)",
    clear: "Clear search",
    list: "Search results",
    results: (count: number) => (count === 0 ? "No post matches" : `${posts(count)} match`),
    none: "No post matches that search",
    noneHint: "Search ignores capital letters, # signs and the different forms of Arabic letters, so try fewer words.",
  },

  tile: {
    open: (name: string) => `Open ${name}`,
    years: (first: number, last: number) => (first === last ? `${first}` : `${first}–${last}`),
    share: (share: number) => (share >= 0.995 ? "100%" : share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`),
    sparkline: (name: string, perYear: string) => `${name}: posts per year, ${perYear}`,
    deleteSwitch: (name: string) => `Delete all posts in ${name}`,
    keeping: "Keeping all",
    deletingAll: (count: number) => `Deleting all ${n(count)}`,
    deletingSome: (some: number, all: number) => `Deleting ${n(some)} of ${n(all)}`,
    noSwitch: "Waiting for AI labels",
    noSwitchHint: "These posts have no AI label yet, so they are kept. Label them to decide per topic.",
    menu: (name: string) => `More for ${name}`,
    dragHint: "Drag onto another topic to merge",
  },
  builtin: {
    noTopic: "Posts with no real topic, like greetings and reactions.",
    noText: "Posts with no words, like media, emoji or links.",
    unlabeled: "Posts the AI hasn't labeled yet.",
  },

  edit: {
    rename: "Rename",
    merge: "Merge into…",
    hide: "Hide topic",
    renameTitle: (name: string) => `Rename "${name}"`,
    renameLabel: "New name",
    renameSave: "Save name",
    nameRule: "Up to 60 characters on one line. Don't use brackets [ ], parentheses ( ), or the symbols ! < > ` * _ # |.",
    nameTaken: "Another topic already has that name.",
    nameEmpty: "Type a name.",
    nameBad: "That name has a character or length topics can't use.",
    renamed: (name: string) => `Renamed to "${name}"`,
    mergeTitle: (source: string) => `Merge "${source}" into another topic`,
    mergeBody: (source: string, count: number) => `All ${posts(count)} from "${source}" move to the topic you pick. You can undo this.`,
    mergeTarget: "Merge into",
    mergePick: "Choose a topic",
    mergeConfirm: "Merge",
    merged: (source: string, target: string) => `Merged "${source}" into "${target}"`,
    hideTitle: (name: string) => `Hide "${name}"?`,
    hideBody: (name: string, count: number, source: "ai" | "clusters") =>
      source === "ai"
        ? `The topic "${name}" goes away and its ${posts(count)} go back to Unlabeled until the AI labels them again. Nothing is deleted. You can undo this.`
        : `The topic "${name}" goes away and its ${posts(count)} move to "No topic". Nothing is deleted. You can undo this.`,
    hideConfirm: "Hide topic",
    hidden: (name: string) => `Hid "${name}"`,
    cancel: "Cancel",
    undo: "Undo",
    undone: "Undone",
  },

  marks: {
    topicDelete: (name: string, count: number) => `Marked ${posts(count)} in "${name}" for deletion`,
    topicKeep: (name: string) => `Keeping every post in "${name}"`,
    postDelete: "Marked 1 post for deletion",
    postKeep: "Keeping this post",
    postReset: "Back to the topic's choice",
  },

  page: {
    back: "All topics",
    notFound: "That topic isn't here any more",
    notFoundHint: "It may have been merged or hidden. Pick a topic from the list.",
    stats: {
      posts: "Posts",
      since: "Since",
      peak: "Busiest year",
      likes: "Likes received",
      fits: "Fits your focus",
      fitsNone: "Not set",
    },
    peakDetail: (count: number) => posts(count),
    /** The one-line summary under the topic name. */
    summary: (p: { count: number; share: string; first: string; last: string; peakYear: number; peakCount: number; likes: number }) =>
      [`${posts(p.count)} (${p.share} of all)`, p.first === p.last ? p.first : `${p.first} – ${p.last}`, `busiest ${p.peakYear} with ${n(p.peakCount)}`, `${n(p.likes)} likes`].join(" · "),
    fitsSummary: (fit: number, total: number) => `${n(fit)} of ${n(total)} fit your focus`,
    deleteShort: "Delete topic",
    fitsDetail: (fit: number, total: number) => `${n(fit)} of ${n(total)} posts`,
    likesDetail: (perPost: number) => `${perPost.toLocaleString("en", { maximumFractionDigits: 1 })} per post`,
    deleteTopic: "Delete this topic",
    deleteTopicHint: "Marks every post here for deletion, except the ones you set yourself.",
    searchLabel: "Search in this topic",
    searchPlaceholder: "Search in this topic (press / to jump here)",
    kind: "Kind",
    kinds: { post: "Posts", reply: "Replies", repost: "Reposts" },
    focus: "Fits your focus",
    focusLevels: { keep: "Fits", borderline: "Borderline", off_topic: "Off topic" },
    sort: "Sort",
    sortOptions: { newest: "Newest first", oldest: "Oldest first", "most liked": "Most liked" },
    clearFilters: "Clear filters",
    shown: (count: number, total: number) => (count === total ? `${posts(total)}` : `${n(count)} of ${posts(total)}`),
    emptyFiltered: "No post matches these filters",
    emptyFilteredHint: "Try clearing the search or a filter.",
    list: "Posts in this topic",
  },

  post: {
    keep: "Keep",
    delete: "Delete",
    own: "Your choice",
    fromTopic: "Follows the topic",
    group: "Keep or delete this post (keys K and D)",
    reset: "Follow the topic again",
    resetShort: "Undo",
  },
} as const;
