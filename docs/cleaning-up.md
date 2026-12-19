# Cleaning up

You decide what goes. erase never deletes anything on its own.

## Decide

1. In **Topics**, turn on the delete switch for whole topics you want gone, or open a topic and mark single posts.
2. In **Review**, go through the posts erase isn't sure about.
3. In **Clean up**, see the totals and a preview of what stays. You can hide replies in the preview to see how your account looks to a stranger.

## Back up first

In **Clean up**, export the posts you keep or the posts you remove, as files (CSV, Markdown and X-style files). A backup is also saved before anything is sent for deletion. **Deleted posts cannot be restored.**

## Three ways to remove posts

| | Export only | X API | Browser window |
| --- | --- | --- | --- |
| What it does | Saves files. Deletes nothing. | Deletes through X's official interface. | Opens a browser window and clicks delete for you. |
| Cost | Free | A small fee per deleted post, paid to X (see below) | Free |
| Speed | Instant | Limited by X (about 50 per 15 minutes, per X's docs) | Slow, one post at a time with breaks |
| Setup | None | You create [your own developer app](x-developer-app.md) once | You sign in to X yourself in the window |
| Risk | None | Low | **Against X's terms. X can limit or suspend your account.** |

### X API (recommended)

The safe way. At the time of writing X charges $0.010 per delete request, about $10 for 1,000 posts (<https://docs.x.com/x-api/getting-started/pricing>). Prices change. Setup: [Create your own X developer app](x-developer-app.md).

### Browser window

Free, but **automating X's website is against X's terms of service**. X may limit or suspend your account for it. erase goes slowly and takes breaks to lower the risk, but cannot remove it. You must tick a box to say you understand before you can use it. In the browser window:

- You sign in yourself. erase never types, reads or saves your password, cookies or codes.
- If X shows a challenge or CAPTCHA, you solve it yourself. erase never tries to.
- erase only opens x.com pages.
- The method relies on how X's pages look today, and X can change them. We have not yet confirmed every step on the live site, so start with a single throwaway post.

If you can, use the X API.

## The safe steps, always

1. **Preview.** erase lists exactly which posts will be removed. By default it is a dry run and nothing happens.
2. **Type to confirm.** To really delete, you type a confirmation phrase.
3. **Slow and steady.** One request or action at a time, inside X's limits. If X says "too many requests" (429), erase waits for the limit to reset, then continues. Settings can only make it slower.
4. **Stop and continue.** You can pause or stop. Posts already handled are not repeated.
5. **Report.** At the end you see what was deleted and what failed.

## Reposts and likes

erase can also remove your reposts. It does not delete likes.
