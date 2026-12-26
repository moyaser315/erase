# Create your own X developer app (for deleting through the X API)

Deleting through the X API needs an "app" that you own. This is a one-time setup of about 10 minutes. You don't write any code. If you would rather not do this, erase can also delete through a browser window (see [Cleaning up](cleaning-up.md)), with a risk to your account.

Your app's Client ID stays on your computer. Your sign-in tokens are saved in your system keychain.

## What it costs

X moved the API to pay-per-use. There is no subscription: you buy credits in the X developer console, and they are used up as you make requests. At the time of writing, X lists **$0.010 per delete request**, so deleting 1,000 posts costs about $10. Prices change, so check the current page: <https://docs.x.com/x-api/getting-started/pricing>. erase shows the number of posts and an estimate before it deletes anything. You can also set a spending limit in the console.

## Create the app

1. Go to the X developer console, <https://console.x.com>, and sign in with the account you want to clean up. Accept the developer agreement if asked.
2. Add credits if the console asks you to.
3. Press **Create App** (or **New App**). Give it any name, a short description and a use case such as "personal use".
4. Open the app's settings and find the **User authentication** (OAuth 2.0) setup. Choose:
   - **Type of app:** **Native App** (a public client, it has no Client Secret).
   - **App permissions:** **Read and write**.
   - **Callback URI / Redirect URL:** `http://127.0.0.1:53682/callback`
   - **Website URL:** any address, for example your X profile page.
5. Save. Copy the **OAuth 2.0 Client ID** (in the Keys and tokens area). erase only needs the Client ID.

Notes on the callback:

- X compares it character by character, so type it exactly as shown, with `127.0.0.1` and **not** `localhost`.
- X's docs say to use `http://127.0.0.1` for apps that run on your own computer.

Never paste a Client Secret, an API key or a password into erase.

## Connect it to erase

1. In erase, go to **Clean up** → **Remove them from your account** → **X API** and paste your Client ID.
2. Press **Connect**. A browser tab opens on x.com. Check the app name and permissions, then press **Authorize app**. You can close the tab afterwards.
3. erase shows your account name. You are ready for a preview.

erase asks X for four permissions: `tweet.read`, `tweet.write`, `users.read` and `offline.access`. The first three are what X requires for deleting a post. `offline.access` lets erase stay connected during a long cleanup without asking you again (it is what gives erase a refresh token). Access tokens last about two hours.

## Limits

X limits how fast posts can be deleted. X's documentation currently lists **50 delete requests per 15 minutes for each user**. erase always stays inside X's limits, waits for the limit to reset when X says so, and your settings can only make it slower. A cleanup of 1,000 posts therefore takes several hours. You can leave erase running or stop and continue later.

## Disconnect

Press **Disconnect** in erase, and remove the app in X under **Settings → Security and account access → Apps and sessions** (older name: Connected apps).

## If a label looks different

X's developer pages changed names recently (the portal at developer.x.com is now the console at console.x.com), and X changes them from time to time. If a button or menu in this guide has a slightly different name, look for the closest match: the "User authentication" setting, the Client ID, and the Connected apps menu.

Sources: <https://docs.x.com/resources/fundamentals/developer-apps>, <https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code>, <https://docs.x.com/x-api/posts/delete-post>, <https://docs.x.com/x-api/fundamentals/rate-limits>, <https://docs.x.com/x-api/getting-started/pricing>.
