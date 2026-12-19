# Questions and problems

## Is it safe? Does it upload my posts?
No upload. Your archive stays on your computer. See [Privacy](privacy.md).

## Does it work with Arabic and Arabizi?
Yes. Arabic, Arabizi (like "3arabi" or "mashi") and mixed posts work in topics, search, review and exports. Arabic is shown right to left. Bigger AI models understand Arabic better.

## My archive says "not supported" or "no posts"
- Pick the `.zip` from X (or the unzipped folder). A zip of photos or another platform's archive can't be read.
- Make sure you asked for your own X account's archive: [How to request it](x-archive.md).

## The archive hasn't arrived
X can need a day or more. Check your spam folder and the settings page on X. If nothing arrives after several days, request it again. In erase, press **Remind me tomorrow** on the guide.

## The model download fails or stops
That is the small model (about 135 MB) from Hugging Face.
- Check your internet connection, then press **Try again**. It continues where it left off.
- A company network or VPN can block `huggingface.co`. Try another network.
- Check that you have free disk space.

## "We couldn't find Ollama"
1. Install it from <https://ollama.com/download>.
2. **Open** the Ollama app. It must be running (menu bar on Mac, near the clock on Windows; on Linux run `ollama serve`).
3. Wait a few seconds and press **Check again**.
Still nothing? Restart Ollama. erase looks for it on this computer only.

## The Ollama model is slow or erase runs out of memory
Choose the smaller model (`qwen3:8b`) or use a cloud service. Close other big apps.

## My cloud AI key doesn't work
Press **Test connection**. Check that you copied the whole key, with no spaces, and that the account has credit. Some services need a model name: copy it from the service's model list.

## "Waiting for X's limit to reset" (429)
X only allows a number of deletes per time window. erase waits for X's reset, then continues by itself. You can leave it running. Settings can only slow erase down, never speed it up.

## erase asks me to sign in again
- **X API:** the connection ended or you revoked the app. Press **Connect** again and press **Authorize app**.
- **Browser window:** X logged you out or showed a challenge. Do it in the window yourself, then press **Continue**.

## Connecting the X API fails
- The callback must be exactly `http://127.0.0.1:53682/callback`, with `127.0.0.1` and not `localhost`.
- The app type must be **Native App** with **Read and write** permissions.
- You have about 30 seconds after approving for the sign-in to finish. If it timed out, press **Connect** again.
- Port 53682 must be free on your computer.

## X says my account is limited after using the browser method
That is the risk written on the screen before you started. Use the X API instead. Contact X support about the limit.

## I deleted something by mistake
Deleted posts can't be restored by erase. If you exported a backup, you still have the text and dates. Always export first.

## How do I stop in the middle?
Press **Stop**. Posts already handled are not repeated when you continue.

## Mac says erase can't be verified
**System Settings → Privacy & Security → Open Anyway**. See [Getting started](getting-started.md).
