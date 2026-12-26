import { X_EXPORT_GUIDE } from "@erase/source-x";

/** All user-visible text of the onboarding area. Keep every string here so an Arabic interface can be added later. */

const n = (value: number): string => value.toLocaleString("en");

export interface GuideStep {
  title: string;
  body: string;
  /** What the placeholder screenshot frame shows until real screenshots are added. */
  frame: string;
}

export interface SourceGuide {
  /** Honest wait time, shown first. */
  wait: string;
  steps: GuideStep[];
  /** A link to the platform's own page for requesting the archive, when it has one (an allowed host). */
  helpUrl: string | null;
}

/** Short headings and screenshot captions for the steps of the X guide (the step text itself comes from the source). */
const X_STEP_HEADINGS: ReadonlyArray<{ title: string; frame: string }> = [
  { title: "Open your X settings", frame: "x.com, the \"More\" menu, Settings and privacy, Your account" },
  { title: "Choose Download an archive of your data", frame: "Download an archive of your data" },
  { title: "Press Request archive", frame: "The Request archive button" },
  { title: "Download the zip when it is ready", frame: "The email from X and the Download archive button" },
];

/** Archive guides per platform id. A platform without an entry gets `genericGuide`. The X steps are read from the X source. */
export const guides: Record<string, SourceGuide> = {
  x: {
    wait: `X takes ${X_EXPORT_GUIDE.waitTime.charAt(0).toLowerCase()}${X_EXPORT_GUIDE.waitTime.slice(1)}.`,
    helpUrl: X_EXPORT_GUIDE.url,
    steps: X_EXPORT_GUIDE.steps.map((body, i) => ({
      title: X_STEP_HEADINGS[i]?.title ?? `Step ${i + 1}`,
      body,
      frame: X_STEP_HEADINGS[i]?.frame ?? X_EXPORT_GUIDE.title,
    })),
  },
};

export const genericGuide: SourceGuide = {
  wait: "Platforms can take a day or more to prepare your archive. Ask for it now and come back when you get their email.",
  helpUrl: null,
  steps: [
    {
      title: "Open the platform's settings",
      body: "Look for \"Download your data\" or \"Download an archive\".",
      frame: "The platform's settings page",
    },
    {
      title: "Request your archive",
      body: "Choose all your data if you are asked, and the .zip format if there is a choice.",
      frame: "The request button",
    },
    {
      title: "Download it when it is ready",
      body: "Keep the .zip file as it is. You don't need to unzip it.",
      frame: "The download button",
    },
  ],
};

export const strings = {
  // Welcome
  title: "Welcome to erase",
  tagline: "Find out what your account says about you, then remove what you don't want there.",
  promises: [
    "Runs on your computer. Your posts stay here.",
    "Free and open source. Nothing to sign up for.",
    "You choose what goes. Nothing is deleted until you say so.",
  ],
  openArchive: "Open my archive",
  tryDemo: "Try with a demo archive",
  demoHint: "Made-up posts, so you can look around first.",
  noArchiveYet: "Don't have your archive yet?",
  choosePlatform: "Choose a platform",
  backToStory: (handle: string): string => (handle === "" ? "Back to your story" : `Back to @${handle}'s story`),
  openingDemo: "Opening the demo archive…",
  reminderDue: "You asked us to remind you about your archive.",
  reminderDueHint: "If X has emailed you, download the zip and open it here.",
  reminderTitle: "Your archive should be ready",
  reminderBody: "Check your email for the archive, then open erase and drop the zip in.",

  // Choose a platform
  platformTitle: "Where are your posts?",
  platformHint: "More platforms are on the way. For now, X is supported.",
  comingSoon: "Coming soon",
  continue: "Continue",
  back: "Back",

  // Guide
  guideTitle: (platform: string): string => `Get your ${platform} archive`,
  guideIntro: "Your archive is a file with all your posts. You ask the platform for it once.",
  guideStep: (i: number, total: number): string => `Step ${i} of ${total}`,
  openHelpPage: (platform: string): string => `Open ${platform}'s download page`,
  remindMe: "Remind me tomorrow",
  reminderSet: "Done. We'll remind you tomorrow.",
  reminderSetHint: "erase reminds you when it is open tomorrow, and the next time you open it after that.",
  reminderFailed: "We couldn't save the reminder. Nothing else was affected.",
  haveArchive: "I have my archive",

  // Drop zone
  dropTitle: "Drop your archive here",
  dropHint: "The .zip file, or the unzipped folder.",
  dropActive: "Let go to open it",
  chooseFile: "Choose a file",
  chooseFolder: "Choose a folder instead",
  checking: "Checking your archive…",
  checkingHint: "This happens on your computer. It takes a few seconds.",
  needGuide: "Don't have it yet? See how to get it.",
  openAnotherTitle: "Open another archive",
  problemPhotos: {
    title: "This looks like a zip of photos, not your archive",
    message: "Your archive has a \"data\" folder inside it, with files like tweets.js. Look for the email from the platform with your archive.",
  },
  problemOtherPlatform: (found: string, wanted: string): { title: string; message: string } => ({
    title: `This is a ${found} archive, not a ${wanted} one`,
    message: `Choose the archive you got from ${wanted}, or pick ${found} as your platform.`,
  }),
  problemUnsupportedPlatform: (name: string): { title: string; message: string } => ({
    title: `${name} isn't supported yet`,
    message: "It is on the way. For now, choose an archive from a supported platform.",
  }),
  problemNoAccount: {
    title: "We couldn't tell whose archive this is",
    message: "The archive has no account details. Make sure you chose the full archive, not a part of it.",
  },
  problemEmpty: {
    title: "That archive has no posts in it",
    message: "Check that you downloaded your full archive. Choose another file to try again.",
  },
  tryAnother: "Choose another file",

  // Is this you?
  confirmTitle: "Is this you?",
  confirmNoHandle: "We couldn't find a username in this archive",
  confirmYes: "Yes, this is me",
  confirmNo: "Choose another archive",
  confirmYears: (first: number, last: number): string => (first === last ? `${first}` : `${first} to ${last}`),
  confirmYearsLine: (platform: string, years: string): string => `On ${platform}: ${years}`,
  confirmCounts: (posts: number): string => `${n(posts)} ${posts === 1 ? "post" : "posts"}`,
  confirmPosts: "Posts",
  confirmReplies: "Replies",
  confirmReposts: "Reposts",
  confirmNote: "Only the numbers above are read so far. Nothing leaves this computer.",

  // Processing
  processingTitle: "Reading your posts",
  processingIntro: "Your computer is doing all of this by itself. You can leave this window open and come back.",
  stepRead: "Saving your archive on this computer",
  stepModel: "Getting the helper that reads your posts (one time only)",
  stepAnalyze: "Understanding your posts",
  stepWaiting: "Waiting",
  stepDone: "Done",
  stepSkipped: "Not needed",
  modelReady: "Already on this computer",
  modelSize: (megabytes: number): string => `about ${megabytes} MB`,
  modelProgress: (loaded: string, total: string): string => `${loaded} of ${total}`,
  modelWhy: "A small helper reads the meaning of your posts, in any language including Arabic. It is downloaded once and kept.",
  analyzeWait: "About 1 to 2 minutes for a few thousand posts. Longer archives take longer.",
  analyzeStages: {
    parse: "Reading your posts",
    embed: "Understanding what each post is about",
    cluster: "Grouping them into topics",
    label: "Naming the groups",
    score: "Sorting your posts",
    model: "Getting the reading helper ready",
    done: "Almost done",
  } as Record<string, string>,
  timeLeft: (duration: string): string => `${duration} left`,
  firstLook: "A first look",
  tileYears: (platform: string): string => `Years on ${platform}`,
  tilePosts: "Posts",
  tileBusiest: "Busiest year",
  tileBusiestDetail: (count: number): string => `${n(count)} posts`,
  tileYearsDetail: (first: number, last: number): string => `${first} to ${last}`,
  cancel: "Cancel",
  cancelled: "Stopped",
  cancelledHint: "Nothing was lost. Your archive is safe on this computer and you can start again whenever you like.",
  startAgain: "Start again",
  chooseAnother: "Choose another archive",
  doneTitle: "Your story is ready",
  openStory: "Open my story",

  // After onboarding (banner on the story screen)
  bannerTitle: "Topics are on their way",
  bannerBody: "Your posts are read. Now an AI helper can name your topics. It takes one click to set up.",
  bannerSkip: "Not now",
  bannerDismiss: "Hide this",
} as const;
