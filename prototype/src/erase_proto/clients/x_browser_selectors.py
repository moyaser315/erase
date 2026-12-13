"""Every selector, URL pattern and text label the browser method uses on x.com, in one place.

These copy X's markup as known on 2026-12-13 and still need checking against the live site by the user. When X
changes its site, this is the only file to fix. Stable data-testid attributes come first; text labels are English
and are only a fallback for states that have no test id.
"""

import re

# A post on a status page. The target is the article that links to its own status URL.
POST_ARTICLE = 'article[data-testid="tweet"]'
PRIMARY_COLUMN = '[data-testid="primaryColumn"]'


def post_link(post_id: str) -> str:
    """The link inside an article that points to the post itself (its timestamp)."""
    return f'a[href$="/status/{post_id}"]'


def post_article(post_id: str) -> str:
    """The article of one post."""
    return f"{POST_ARTICLE}:has({post_link(post_id)})"


# Deleting a post or reply: the More (caret) button, the Delete menu item, then the confirm button.
MORE_BUTTON = '[data-testid="caret"]'
MENU_ITEM = '[role="menuitem"]'
DELETE_MENU_LABEL = re.compile(r"^\s*Delete\s*$")
CONFIRM_BUTTON = '[data-testid="confirmationSheetConfirm"]'

# Undoing a repost: the green repost button, then "Undo repost" in its menu. "retweet" is the button when not reposted.
UNREPOST_BUTTON = '[data-testid="unretweet"]'
UNREPOST_CONFIRM = '[data-testid="unretweetConfirm"]'
REPOST_BUTTON = '[data-testid="retweet"]'

# The signed-in profile link in the side bar; its href is "/<handle>".
PROFILE_LINK = '[data-testid="AppTabBar_Profile_Link"]'
HOME_PATH = "/home"
LOGIN_PATH = "/i/flow/login"
STATUS_ID_IN_URL = re.compile(r"/status/(\d+)")

# A post that is deleted or does not exist.
GONE_MARKERS = '[data-testid="error-detail"]'
GONE_LABELS = re.compile(r"this page doesn.t exist|this post was deleted|this post is unavailable", re.IGNORECASE)

# Signed out: a login form or a login URL.
LOGIN_MARKERS = 'input[autocomplete="username"], input[name="password"], [data-testid="loginButton"]'
LOGIN_URL = re.compile(r"/(i/flow/login|login|i/flow/signup)\b")

# Any check the user must handle: CAPTCHA (Arkose), verification, unusual activity, locked or suspended account.
CHALLENGE_MARKERS = 'iframe[src*="arkoselabs"], iframe[src*="captcha"], #arkose_iframe'
CHALLENGE_URL = re.compile(r"/account/(access|suspended|locked)|/i/flow/(consent|verify|challenge)")
CHALLENGE_LABELS = re.compile(
    r"verify (it.s you|your identity)|unusual activity|account (is|has been) locked|account is suspended"
    r"|confirm (it.s you|your identity)",
    re.IGNORECASE,
)

# Being slowed down: X's rate limit or "try again later" notices.
RATE_LIMIT_LABELS = re.compile(
    r"rate limit exceeded|you are over the (daily )?limit|try again later|slow down", re.IGNORECASE
)

# X's generic error page.
ERROR_LABELS = re.compile(r"something went wrong\. try reloading", re.IGNORECASE)

# Text labels are matched on the visible page text outside posts, so a post that quotes one cannot trigger a state.
PAGE_TEXT_WITHOUT_POSTS = """() => {
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!el || el.closest('article, script, style, noscript, template')) continue;
    if (el.checkVisibility()) out.push(node.textContent);
  }
  return out.join(' ');
}"""
