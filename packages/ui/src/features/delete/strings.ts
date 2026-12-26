/** All user-visible text of the delete feature. One file, whole sentences, so an Arabic interface can replace it later. */
const n = (value: number): string => value.toLocaleString("en");
const plural = (count: number, one: string, many: string): string => `${n(count)} ${count === 1 ? one : many}`;

/** "about 3 hours", "about 2 days": long waits in plain words. */
export function longDuration(seconds: number): string {
  if (seconds < 60) return "under a minute";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${plural(minutes, "minute", "minutes")}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `about ${plural(hours, "hour", "hours")}`;
  return `about ${plural(Math.round(hours / 24), "day", "days")}`;
}

/** Minutes left, rounded up, for "Waiting for X's limit to reset, 11 minutes". */
function waitWords(seconds: number): string {
  if (seconds <= 60) return "under a minute";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return plural(minutes, "minute", "minutes");
  return longDuration(seconds).replace("about ", "");
}

const usd = (value: number): string => `$${value.toFixed(value < 1 ? 2 : value < 100 ? 2 : 0)}`;

export const strings = {
  heading: "Remove them from your account",
  intro: "Pick how erase should delete the posts you marked. You will see exactly which posts first, and a backup is saved before anything is sent.",
  noSelectionTitle: "Nothing is marked for removal yet",
  noSelectionBody: "Mark some posts or topics for removal first, then the delete options appear here.",
  noArchive: "Open your archive first, then come back here.",
  sectionWays: "Pick one of the two ways above to continue",
  recommended: "Recommended",
  free: "Free",

  api: {
    title: "X API",
    tagline: "Official, fast and safe for your account",
    summary: "Uses X's own interface with a developer app that you create once. X charges a small fee for each deletion.",
    cost: (low: number, high: number): string => (high - low < 0.005 ? `About ${usd(low)}` : `About ${usd(low)} to ${usd(high)}`),
    time: (seconds: number): string => `Takes ${longDuration(seconds)}, because X limits how fast you can delete`,
    priceNote: (verified: string): string => `Prices checked on ${verified}.`,
    priceLink: "See X's pricing",
    needsApp: "You need your own X developer app. The setup takes about 10 minutes and you do it once.",
    notConnected: "Not connected yet",
    connectedAs: (handle: string): string => `Connected as @${handle}`,
    choose: "Use the X API",
    chosen: "Selected",
  },

  browser: {
    title: "Browser",
    tagline: "Free, slower, and against X's rules",
    summary: "erase opens a browser window, you sign in yourself, and erase clicks delete for you, one post at a time, at a human pace.",
    cost: "No fees",
    time: (seconds: number): string => `Takes ${longDuration(seconds)} at the speed set in Settings`,
    notConnected: "Not signed in yet",
    signedInAs: (handle: string): string => `Signed in as @${handle}`,
    choose: "Use the browser",
    unavailableTitle: "Needs the desktop app",
    unavailableNoSidecar: "This needs the erase desktop app. The browser method cannot run in a web page.",
    unavailableNoProfile: "This version of the app cannot tell the browser where to keep your sign-in yet.",
  },

  warning: {
    title: "Read this first",
    body: "Automating X's website is against X's terms of service. X can limit or suspend your account for it. erase goes slowly and takes breaks to lower the risk, but it cannot remove it. Your posts cannot be restored after they are deleted.",
    checkbox: "I understand that this can get my X account limited or suspended, and I want to go ahead anyway.",
    alternative: "The X API method is the safe way. It costs a little money.",
  },

  wizard: {
    heading: "Connect your X developer app",
    intro: "X only lets apps delete posts for you if you create your own small developer app. You do this once. erase never sees your password.",
    stepOf: (step: number, total: number): string => `Step ${step} of ${total}`,
    back: "Back",
    next: "Next",
    steps: {
      create: {
        title: "Create an app on X",
        body: "Open the X developer console, sign in with the account you want to clean up, and create a new app. Any name works.",
        open: "Open the developer console",
        frameTitle: "console.x.com",
        frameLine1: "Dashboard",
        frameLine2: "Apps",
        frameButton: "Create App",
        frameAlt: "A sketch of the developer console: the Apps page with a Create App button.",
      },
      permissions: {
        title: "Set what the app may do",
        body: "In your app, open User authentication settings and choose these options, then save.",
        frameTitle: "User authentication settings",
        permissionLabel: "App permissions",
        permissionValue: "Read and write",
        typeLabel: "Type of app",
        typeValue: "Native App (public client)",
        frameAlt: "A sketch of the settings: App permissions set to Read and write, Type of app set to Native App.",
      },
      callback: {
        title: "Add the callback address",
        body: "Paste this address into Callback URI, and any address you like into Website URL (your X profile works). Save.",
        callbackLabel: "Callback URI",
        scopesLabel: "What erase will ask for",
        scopesNote: "erase asks X for these four permissions when you sign in. You do not type them anywhere on X.",
        frameTitle: "Callback URI / Redirect URL",
        frameAlt: "A sketch of the form with the Callback URI field filled in.",
      },
      clientId: {
        title: "Paste your Client ID",
        body: "Open the Keys and tokens area and copy the OAuth 2.0 Client ID. The Client ID is not a secret. Never paste a Client Secret, an API key or a password here.",
        label: "Client ID",
        placeholder: "Paste the Client ID here",
        invalid: "That does not look like a Client ID. It is a long mix of letters and numbers.",
        frameTitle: "Keys and tokens",
        frameLine: "OAuth 2.0 Client ID and Client Secret",
        frameAlt: "A sketch of the Keys and tokens area with the Client ID row highlighted.",
      },
      signIn: {
        title: "Sign in with X",
        body: "erase opens X's own page in your browser. You approve the app there and come back. This one check costs about one cent.",
        button: "Sign in with X",
        waiting: "Waiting for you to approve in your browser…",
        cancel: "Cancel",
        timedOut: "The sign-in took too long, so erase stopped waiting. Nothing was changed.",
      },
    },
    copy: "Copy",
    copied: "Copied",
    connectedTitle: "Connected",
    ownerOk: (handle: string): string => `This is the account your archive came from, @${handle}.`,
    ownerMismatch: (signedIn: string, archive: string): string =>
      `You signed in as @${signedIn}, but your archive belongs to @${archive}. erase only deletes from the account the archive came from, so it disconnected again. Sign in with @${archive} instead.`,
    changeId: "Change Client ID",
    disconnect: "Disconnect",
    disconnecting: "Disconnecting…",
    disconnected: "Disconnected. Your sign-in was removed from this computer.",
    revoke: "Also remove erase's access on X",
    revokeHint: "X lists the apps you allowed. Remove yours there to be sure nothing can reach your account.",
  },

  browserSetup: {
    heading: "Sign in on X",
    intro: "erase opens a browser window. You sign in there yourself. erase never sees or stores your password.",
    needsBrowser: "erase needs a browser to work with. It can use Chrome if you have it, or download its own (about 150 MB, once).",
    install: "Download the browser",
    installing: "Downloading…",
    installed: "The browser is ready.",
    open: "Open the sign-in window",
    waiting: "Waiting for you to sign in in the window that just opened…",
    closed: "The window was closed before you signed in. Try again when you are ready.",
    signedIn: (handle: string): string => `You are signed in as @${handle}.`,
    wrongAccount: (signedIn: string, archive: string): string =>
      `You are signed in as @${signedIn}, but your archive belongs to @${archive}. Sign out of X in that window and sign in as @${archive}.`,
    again: "Sign in again",
    checking: "Starting the browser helper…",
    helperFailed: "The browser helper could not start. Quit and open erase again.",
  },

  review: {
    heading: "Dry run: nothing has been deleted",
    intro: "These are the exact posts that will be deleted. Look through them. You can still go back and change what is marked.",
    counts: (posts: number, replies: number, reposts: number): string => {
      const parts = [
        posts > 0 ? plural(posts, "post", "posts") : null,
        replies > 0 ? plural(replies, "reply", "replies") : null,
        reposts > 0 ? plural(reposts, "repost", "reposts") : null,
      ].filter((p): p is string => p !== null);
      return parts.join(", ");
    },
    list: "Posts that will be deleted",
    stepNote: (action: string): string => `Request: ${action}`,
    alreadyDone: (count: number): string => `${plural(count, "post is", "posts are")} already deleted from an earlier run and will be skipped.`,
    backupNote: "Before the first deletion erase saves a backup of these posts on this computer, so you keep a copy.",
    next: "Continue to confirm",
    empty: "Nothing is left to delete for this selection.",
  },

  confirm: {
    heading: "Confirm",
    intro: "Deleted posts cannot be brought back. To start, switch on the real run and type the words below exactly.",
    execute: "I want to delete these posts for real",
    executeOff: "Switched off: this stays a dry run and nothing is sent.",
    typeLabel: (phrase: string): string => `Type “${phrase}” to confirm`,
    placeholder: (phrase: string): string => phrase,
    start: (count: number): string => `Delete ${plural(count, "post", "posts")}`,
    keepAwake: "Keep my computer awake while this runs",
    keepAwakeHint: "Stops the computer from sleeping. You can still close the lid only if you plug it in and change your sleep settings.",
    resumeTitle: "A clean-up was interrupted",
    resumeBody: (done: number, left: number): string => `${plural(done, "post was", "posts were")} already deleted and ${plural(left, "is", "are")} left. Nothing is deleted twice.`,
    resume: "Continue where it stopped",
    back: "Back to the list",
    backupFailed: "The backup could not be saved, so nothing was deleted.",
    staleLock: "An earlier clean-up of this account stopped without finishing (the app or the computer shut down). erase picked it up where it left off; nothing is deleted twice.",
  },

  run: {
    heading: "Deleting",
    running: "Deleting your posts…",
    starting: "Saving your backup and getting ready…",
    paused: "Paused. Nothing is sent until you continue.",
    waitingLimit: (seconds: number): string => `Waiting for X's limit to reset, ${waitWords(seconds)}`,
    waitingPace: (seconds: number): string => `Taking a short break so the pace stays human, ${waitWords(seconds)}`,
    waitingUser: "Finish in the browser window, then press Continue.",
    waitingUserLogin: "X asked you to sign in again. Do that in the browser window, then press Continue.",
    continue: "Continue",
    progress: (done: number, total: number): string => `${n(done)} of ${n(total)} done`,
    left: (count: number): string => `${n(count)} left`,
    eta: (seconds: number): string => `${longDuration(seconds)} to go`,
    credits: (value: number): string => `Cost so far about ${usd(value)}`,
    pause: "Pause",
    resume: "Resume",
    stop: "Stop",
    stopHint: "Stopping keeps what is already deleted. You can continue later.",
    keepAwake: "Keep my computer awake",
    notifyTitle: "erase is done",
    notifyBody: (done: number): string => `${plural(done, "post was", "posts were")} deleted.`,
    notifyStoppedTitle: "erase stopped",
    notifyStoppedBody: "Open erase to see why.",
  },

  report: {
    heading: "Finished",
    headingStopped: "Stopped",
    done: (count: number): string => `${plural(count, "post", "posts")} deleted`,
    gone: (count: number): string => `${plural(count, "post was", "posts were")} already gone`,
    failed: (count: number): string => `${plural(count, "post", "posts")} could not be deleted`,
    left: (count: number): string => `${plural(count, "post", "posts")} still left`,
    spent: (value: number): string => `Cost about ${usd(value)}`,
    backup: "Your backup is on this computer, in your account's backups folder.",
    retry: "Try the failed ones again",
    revoke: "Remove erase's access on X",
    revokeHint: "You do not need the connection any more. Removing it takes one click on X.",
    disconnect: "Disconnect from X",
    close: "Done",
    again: "Continue with the rest",
  },

  stops: {
    rate_limited: "X is limiting the browser right now. Wait a while and continue later.",
    error_page: "X showed an error page. Wait a while and continue later.",
    unexpected_page: "The browser left x.com, so erase stopped.",
    too_many_errors: "Several deletions failed in a row, so erase stopped to be safe.",
    wrong_account: "The browser is signed in as a different account than your archive. Nothing was deleted from it.",
    browser_closed: "The browser window was closed, so erase stopped.",
    browser_failed: "The browser stopped working.",
    browser_missing: "No browser is installed for erase to use.",
    user: "You stopped the run.",
    challenge: "X showed a check (verify, unusual activity or a locked page). Stop for today: X may suspect automation, and carrying on can get your account suspended. Close the window, try again later, or use the X API method instead.",
  } as Record<string, string>,

  errors: {
    ownerMismatch: "The account you are signed in with is not the account your archive came from, so nothing was deleted.",
    signIn: "Sign in to X again",
    unavailable: "This cannot run here",
  },
} as const;
