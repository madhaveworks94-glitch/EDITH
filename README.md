# EDITH · AI Video Studio

Open-source AI video studio you run on your own computer. A **Director agent** talks to you, collects assets, builds editable frames, animates them and renders an MP4 with **Remotion** in the background.

## What it does
- **Chat screen** with chat history and settings
- **Many API keys** (OpenRouter). Keys are used one by one. When one runs out, EDITH switches to the next and passes it the full conversation and project state
- **Hears audio** (transcript, music, mood, cut points) and **sees frames** of any file you attach
- **Browser agent** (Playwright) collects assets from the web and can sign up on sites using your Gmail (App Password, set in Settings)
- **Studio panel**: drag, resize, edit and tag every element, ask the AI to change a tagged element
- **Remotion** renders: 720p, 1080p, 1440p (2K), 3K, 4K at 30 or 60 fps
- **Training data**: every review is saved (what the AI made, what you corrected, your notes). The Director reads the latest lessons before each video

## The 6-step process
1. **Director asks** all questions and for references
2. **Assets**: asks for raw files; analyses every one
3. **Frames**: builds all frames; you edit and tag elements
4. **Build** (you press the button or type `build`): smooth animation, transitions, music
5. **Export**: you choose quality and fps; Remotion renders the MP4
6. **Review**: you rate it; saved to `data/training.jsonl`

## Requirements
- Node.js 18+
- ffmpeg and ffprobe on your PATH (`brew install ffmpeg`, `sudo apt install ffmpeg`, or winget/choco)
- An OpenRouter key: https://openrouter.ai/keys

## Install and run
```bash
git clone <your-repo-url> edith && cd edith
npm install
npm run setup      # downloads Chromium for the browser agent
npm start          # http://localhost:3000
```
First render downloads a headless Chrome for Remotion automatically and bundles the project (slow once).

If Remotion says package versions do not match, run `npx remotion versions` and make all `remotion` / `@remotion/*` versions identical in `package.json`.

## Settings
- **API keys**: add as many as you want. Order = priority. Statuses: ok, exhausted (credits or daily limit), cooldown (rate limit), invalid. Press Re-enable after topping up
- **Models**: Director must support tools. Vision model must accept images. Hearing model must accept audio (for example `google/gemini-2.5-flash`). Free models end in `:free` on openrouter.ai/models
- **Gmail**: Google Account → Security → 2-Step Verification → App passwords. Turn on IMAP in Gmail settings. The password is stored only in `data/db.json` on your computer

## Folder map
```
package.json  tsconfig.json  .gitignore  .env.example  README.md
server/   main.js config.js db.js keys.js llm.js director.js project.js
          senses.js browser.js gmail.js render.js training.js timeline.js
src/      index.ts Root.tsx Main.tsx types.ts fonts.ts timeline.ts   (Remotion)
public/   index.html style.css app.js                                (the screen)
data/     created at runtime (chats, assets, renders, training). Not committed
```

## Notes and limits
- The AI model itself is not re-trained. "Training" = saved dataset + lessons the Director reads, and you can export `training.jsonl` for fine-tuning elsewhere
- The browser agent stops and asks you on CAPTCHAs, 2FA and payments. It does not bypass them. Browser runs visible so you can solve them (`BROWSER_HEADLESS=true` hides it)
- Use only sites and assets whose terms and licenses allow it. The agent records sources in the brief
- Remotion is free for individuals and small teams; larger companies need a Remotion license (see remotion.dev/license)
- Keep this app on your own machine: it can use your Gmail and saves passwords of accounts it creates
