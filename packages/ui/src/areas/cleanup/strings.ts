/** All user-visible text of the cleanup area. Keep every string here so an Arabic interface can be added later. */
const n = (value: number): string => value.toLocaleString("en");
const plural = (count: number, one: string, many: string): string => `${n(count)} ${count === 1 ? one : many}`;

export const strings = {
  title: "Clean up",
  intro: "Here is exactly what will happen to your posts. Nothing is removed from your account until the last step, and only after you confirm.",

  loadingTitle: "Still reading your posts",
  loadingBody: "Clean up needs your topics first. It will fill in as soon as they are ready.",
  loadingAction: "See your story",
  noArchiveTitle: "No archive open yet",
  noArchiveBody: "Open your archive first, then come back to clean up.",
  noArchiveAction: "Choose an archive",

  summary: {
    heading: "What will be removed",
    remove: "Will be removed",
    keep: "Will stay",
    posts: (count: number): string => plural(count, "post", "posts"),
    shareOfTotal: (count: number, total: number): string => `${total === 0 ? 0 : Math.round((count / total) * 100)}% of your ${n(total)} posts`,
    nothingTitle: "Nothing is marked for removal yet",
    nothingBody: "Pick the topics you want gone and everything below fills in. You can still export your posts.",
    byKind: "By kind",
    kinds: { post: "Posts", reply: "Replies", repost: "Reposts" },
    removeColumn: "Remove",
    keepColumn: "Stay",
    byTopic: "By topic",
    topicRemoved: (removed: number, total: number): string => `${n(removed)} of ${n(total)} removed`,
    topicStays: (total: number): string => `All ${n(total)} stay`,
    showAllTopics: (count: number): string => `Show all ${n(count)} topics`,
    showFewerTopics: "Show fewer",
    changeTopics: "Change topics",
    reviewPosts: "Review posts one by one",
    adjustHint: "Not what you expected? Change it before you go on.",
  },

  preview: {
    heading: "What people will see after",
    description: (shown: number): string =>
      shown === 0 ? "Nothing would be left on your profile." : `Your newest ${plural(shown, "post", "posts")} that stay, as they look on your profile.`,
    recruiter: "As a recruiter would see it",
    recruiterHint: "Hides replies, like a profile's main view.",
    empty: "Nothing would be left to show. Keep a few topics if you want a profile that is not empty.",
    nothingRemoved: "Nothing is removed, so your profile looks the same as today.",
  },

  exports: {
    heading: "Save a copy first",
    description: "Take your posts with you before anything is removed. These files never leave your computer.",
    saveAll: "Save all",
    save: "Save",
    saving: "Saving…",
    savedTo: (where: string): string => `Saved as ${where}`,
    folderNote: "Without a save dialog, files go into the erase folder on this computer, under your account's exports.",
    failed: "Could not save the file. Check that there is free space and try again.",
    cancelled: "Saving was cancelled.",
    sizes: (count: number, size: string): string => `${plural(count, "post", "posts")} · ${size}`,
    replaceTitle: "Replace this file?",
    replaceBody: (name: string): string => `${name} was saved before. Saving again replaces it with your current choices.`,
    replace: "Replace",
    cancel: "Cancel",
  },

  delete: {
    heading: "Remove them from your account",
    teaser: (platform: string): string => `Delete from ${platform}: two ways`,
    teaserBody: "The recommended way uses your own developer app. The free way works through your browser, more slowly. You can see a dry run before anything is deleted.",
    emptyBody: "Mark some posts for removal first, then the delete options appear here.",
    apiTitle: "With the API (recommended)",
    browserTitle: "In your browser (free)",
    soon: "Opens in the next step of the app.",
  },
} as const;
