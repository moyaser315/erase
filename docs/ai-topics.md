# AI topics

erase can use a small AI to give your topics clear names, like "Football" or "Career", and to label posts. It works best when you tell it what your account is about (your "focus"). The AI is optional. Without it erase still finds topics from the words you use most.

You have three choices.

## Option 1: Ollama on your computer (free and private)

[Ollama](https://ollama.com) is a free app that runs AI models on your own computer. Your posts never leave it. It needs a computer with enough memory: about 8 GB for the smaller model, 16 GB for the better one.

### Mac

1. Go to <https://ollama.com/download> and download Ollama for macOS.
2. Open the downloaded file and drag Ollama to Applications.
3. Open Ollama. A small icon appears in the menu bar. It runs quietly in the background.

### Windows

1. Go to <https://ollama.com/download> and download the Windows installer.
2. Run it and follow the steps.
3. Ollama starts by itself. You see its icon near the clock.

### Linux

1. Go to <https://ollama.com/download> and copy the install command for Linux, then run it in a terminal.
2. Ollama runs as a background service. If it doesn't, run `ollama serve`.

### Then, in erase

1. Open the AI setup (on **Your story**, press **Make your topics smarter**, or go to **Settings**).
2. Press **Check again**. erase finds Ollama on its own.
3. If Ollama has no model yet, erase offers one to download:
   - **Best quality:** `qwen3:14b`, about 9 GB, needs about 16 GB of memory.
   - **Smaller and faster:** `qwen3:8b`, about 5 GB, needs about 8 GB of memory.
   The download happens once. You can keep using erase meanwhile, and if it stops it continues where it left off.
4. Tell the AI your focus in a few words, in English, Arabic or Arabizi. Check the summary and press start.

## Option 2: An AI service (your own key)

You can use OpenAI, Anthropic, OpenRouter, Groq or DeepSeek. It is usually faster and needs nothing installed, but:

- Short excerpts of your posts are sent to that company. erase tells you first and asks you to agree.
- It costs money. You pay the company directly. erase shows an estimate before it starts, if you enter the service's prices.

How to use it:

1. Make an account on the service and create an **API key** in its dashboard.
2. In erase, choose **Use an AI service**, pick the service and paste the key.
3. Press **Test connection**.

**Where the key is saved:** in your computer's keychain (Keychain Access on Mac, Credential Manager on Windows, the Secret Service on Linux). Never in a file, never in a log, and erase never shows it in full again. You can remove it any time with **Remove key**.

## Option 3: Skip the AI

Choose **Skip for now**. You get basic topics from words that appear together. They are less accurate. You can set up the AI later in Settings.

## Good to know

- The AI works on Arabic, Arabizi and mixed posts. Quality depends on the model. Larger models are better with Arabic.
- If the provider says "too many requests", erase waits as long as the provider asks, then continues.
- You can stop the run any time. Labels already done are kept.
