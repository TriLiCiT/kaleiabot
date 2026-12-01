# 🤖 Kaleiabot

**Kaleia** is a multi-purpose Discord bot built with [discord.js](https://discord.js.org) and the [Google Gemini API](https://ai.google.dev/gemini-api/docs). She chats with Gemini (with image input, live Google Search, and short-term memory), runs a levels-and-coins economy with mini-games, sets reminders, summarizes channels, handles private support tickets over DM, and includes basic moderation tools.

Almost every feature works two ways: as a **slash command** (`/ask`) and as a classic **`!` command** (`!ask`).

---

## Table of contents

- [Features at a glance](#features-at-a-glance)
- [Command reference](#command-reference)
  - [Gemini AI](#-gemini-ai)
  - [Reminders & summaries](#-reminders--summaries)
  - [Leveling](#-leveling--xp)
  - [Economy](#-economy)
  - [Mini-games](#-mini-games)
  - [Fun & utilities](#-fun--utilities)
  - [Info & weather](#-info--weather)
  - [Staff & moderation](#-staff--moderation)
  - [DMs & support tickets](#-dms--support-tickets)
- [How the features work](#how-the-features-work)
- [Setup](#setup)
- [Deploying to Railway](#deploying-to-railway)
- [Configuration](#configuration)
- [Data storage](#data-storage)
- [Known limitations](#known-limitations)
- [License](#license)

---

## Features at a glance

| Area | What it does |
| --- | --- |
| 🧠 **Gemini AI** | Chat via `/ask`, `!ask`, or an @mention. Attach images, opt in to live Google Search, and Kaleia remembers recent messages so follow-ups work. |
| ⏰ **Reminders** | Set reminders from 30 seconds to 90 days out, in the channel or by DM. Saved to disk, so they survive restarts. |
| 📝 **Summaries** | `/summarize` recaps the recent conversation in a channel. |
| 🎵 **Leveling** | Earn XP by chatting, level up, and get bonus coins. Leaderboard included. |
| 💰 **Economy** | Daily coins with streak bonuses, balances, payments between members, and a display shop. |
| 🎮 **Mini-games** | Button-based blackjack, slots, coin flip, trivia, number guessing, and rock-paper-scissors. |
| 🎫 **Support tickets** | Members DM the bot and staff get a ticket they can reply to. |
| 🛡️ **Staff tools** | Kick, bulk-delete messages, reply to tickets, and post messages as the bot. |
| 🌤️ **Weather** | Current conditions and local time for a city or zip code, plus configurable defaults. |
| 👋 **Welcome DM** | New members get a private welcome message with a quick guide. |

---

## Command reference

Type `/` in Discord to see every slash command. In the tables below, `<angle brackets>` are required and `[square brackets]` are optional.

### 🧠 Gemini AI

| Slash command | `!` command | What it does |
| --- | --- | --- |
| `/ask question [image] [search]` | `!ask <question>` or `@Kaleia <question>` | Chat with Kaleia. Attach an image to have her look at it. |
| `/ask search:True` | `!search <question>` | Adds live Google Search for up-to-date answers. |
| `/forget` | `!forget` | Clears Kaleia's memory of your conversation in the current channel. |

- **Memory:** Kaleia remembers the last 5 exchanges per person, per channel. It resets after 30 idle minutes or when the bot restarts.
- **Images:** PNG, JPEG, WEBP, or HEIC, up to 10 MB, up to 3 per question. Attach an image with no text and she'll describe it.
- **Search:** opt-in (see [Configuration](#configuration)). Answers show what was searched and link the top sources.
- **Cooldown:** 5 seconds between questions per person.
- **Long answers** are split across multiple messages instead of being cut off.
- `/ask` also works in DMs with the bot.

### ⏰ Reminders & summaries

| Slash command | `!` command | What it does |
| --- | --- | --- |
| `/remind time message [private]` | `!remind <time> <message>` | Set a reminder. Add `private:True` to get it by DM. |
| `/reminders` | *(slash only)* | See your pending reminders. Only you can see the list. |
| `/cancelreminder number` | *(slash only)* | Cancel a reminder using its number from `/reminders`. |
| `/summarize [messages]` | `!summarize [5-100]` | Recap the recent conversation in the channel (default 50 messages). |

- **Time formats:** `30s`, `30m`, `2h`, `1d`, `1w`, or combined like `1h30m`. Minimum 30 seconds, maximum 90 days.
- Up to **10 pending reminders** per person. Reminders are checked every 15 seconds.
- If the bot was offline when a reminder came due, it's delivered when the bot returns and marked as delayed.
- If the original channel is gone or unreachable, delivery falls back to a DM.
- Reminders only ping the person who set them.
- **Summaries** skip bot messages and `!` commands, have a 30-second cooldown per person, and need the **Read Message History** permission. The messages are sent to Google's Gemini API to generate the recap.
- `/remind`, `/reminders`, and `/cancelreminder` also work in DMs with the bot.

### 🎵 Leveling & XP

| Slash command | `!` command | What it does |
| --- | --- | --- |
| `/rank [user]` | `!rank [@user]` or `!level` | Show level, XP progress, coin balance, and daily streak. |
| `/leaderboard` | `!leaderboard` or `!lb` | Top 10 chatters by level and XP. |

- Chatting earns **15-30 XP**, at most once per minute.
- Level up when XP reaches **current level × 100**. Each level-up announces itself and awards **50 bonus coins**.

### 💰 Economy

| Slash command | `!` command | What it does |
| --- | --- | --- |
| `/daily` | `!daily` | Claim daily coins every 24 hours. Claim again within 48 hours to build a streak for bigger rewards. |
| `/balance [user]` | `!balance [@user]` or `!bal` | Check a coin balance. |
| `/pay user amount` | `!pay @user <amount>` | Send coins to another member. |
| `/shop` | `!shop` | View the server's shop items (display only, see [limitations](#known-limitations)). |

New members start with **100 coins**.

**Daily streaks**
- Claim every 24 hours. If you claim within **48 hours** of your last claim, your streak grows by a day. Miss that window and it resets to day 1 (your best streak is kept).
- Reward = **100 base coins + 10 per streak day** after the first (the bonus tops out at +100), plus a **+250 bonus on every 7th day**. Day 1 pays 100, day 7 pays 410, and day 11 and beyond pay 200 (450 on day 14).
- `/rank` shows your current and best streak, and the cooldown message tells you when your streak runs out.
- Tune the numbers with the `DAILY_BASE_REWARD`, `STREAK_BONUS_PER_DAY`, `STREAK_BONUS_MAX_DAYS`, `STREAK_MILESTONE_EVERY`, and `STREAK_MILESTONE_BONUS` constants.

### 🎮 Mini-games

| Slash command | `!` command | What it does |
| --- | --- | --- |
| `/blackjack bet` | `!blackjack <bet>` or `!bj <bet>` | Play a hand against the dealer with **Hit**, **Stand**, and **Double Down** buttons. Blackjack pays 3:2, wins pay 1:1, ties push. |
| `/slots amount` | `!slots <amount>` | Two matching symbols pay **2×** your bet, three pay **5×**. |
| `/coinflip [amount] [choice]` | `!coinflip` or `!cf <amount> <heads\|tails>` | Free flip with no bet, or wager coins on heads/tails. |
| `/trivia` | `!trivia` | Answer in chat within 15 seconds to win **40 coins**. |
| `/guess` | `!guess` | Guess a number from 1-100 in 6 attempts by typing plain numbers in chat. Pays **100 coins** for a first-try win, down to **25**. |
| `/rps choice` | `!rps <rock\|paper\|scissors>` | Rock paper scissors against Kaleia. |

**Blackjack rules:** a fresh shuffled deck every hand, aces count as 1 or 11, and the dealer stands on all 17s. Your bet is held when the hand starts. **Double Down** (first move only, needs enough coins) doubles the bet, deals you exactly one card, then the dealer plays. Only the player who started the hand can press the buttons, and if you stop clicking for a minute Kaleia stands for you so your bet is always settled. One hand at a time per player.

### 🎭 Fun & utilities

| Slash command | `!` command | What it does |
| --- | --- | --- |
| `/8ball question` | `!8ball <question>` | Ask the magic 8-ball. |
| `/roll [sides]` | `!roll` | Roll a die. `/roll` takes 2-1000 sides (default 6); `!roll` is always a 6-sided die. |
| `/avatar [user]` | `!avatar [@user]` | Show someone's avatar. |
| `/poll question` | `!poll <question>` | Start a 👍/👎 poll. |

### 📊 Info & weather

| Slash command | `!` command | What it does |
| --- | --- | --- |
| `/serverinfo` | `!serverinfo` | Server stats: owner, members, channels, creation date. |
| `/userinfo [user]` | `!userinfo [@user]` | Member info: ID, join date, account age. |
| `/weather [location]` | `!weather [city]` | Current weather and local time. Leave it empty to see the default cities. |
| `/help` | `!help` or `!about` | Shows what Kaleia can do. |

`/weather` accepts a city (`Omaha, NE`) or a zip code. `/weather` and `/help` also work in DMs.

### 🛡️ Staff & moderation

| Slash command | `!` command | Permission needed | What it does |
| --- | --- | --- | --- |
| `/kick user [reason]` | `!kick @user [reason]` | Kick Members | Kick a member. |
| `/clear amount` | `!clear <1-99>` | Manage Messages | Bulk delete recent messages. Discord can't bulk-delete messages older than 14 days. |
| `/reply user_id message` | `!reply <userId> <message>` | Manage Messages | Answer a support ticket (DMs the member). |
| `/say message [channel]` | `!say [#channel] <message>` | Manage Messages | Post a message as the bot. Type `\n` for a new line in `/say`. |

`/say` safety checks: the staff member must be able to post in the target channel themselves, the bot must have permission there, and `@everyone`/`@here`/role pings only go through if the staff member has the **Mention Everyone** permission. Each use is logged to the console.

### 🎫 DMs & support tickets

- **DM the bot a plain message** and it's forwarded to `#kaleia-support` as a ticket (created automatically if missing). Staff reply with `/reply` or `!reply <userId> <message>`.
- In DMs, `!rank` and `!balance` show your stats privately.
- Slash commands that work in DMs: `/ask`, `/forget`, `/rank`, `/balance`, `/weather`, `/help`, `/remind`, `/reminders`, `/cancelreminder`.
- New members receive a **welcome DM** explaining how to use the bot (skipped quietly if their DMs are closed).

---

## How the features work

**Passive XP.** Every message in a server can earn XP, but only once per 60 seconds per person, so spamming doesn't help.

**Gemini requests.** All AI features go through one helper that builds the request (images first, then text), applies Kaleia's system prompt, optionally enables Google Search grounding, and attaches the remembered conversation. AI replies are never allowed to ping `@everyone`, `@here`, or roles.

**Slash commands** are registered globally every time the bot starts. The first time, they can take a little while to appear in Discord. `!` commands keep working alongside them.

**Persistence.** Economy data and reminders are written to JSON files so a restart doesn't lose them (see [Data storage](#data-storage)). Gemini conversation memory is deliberately kept in memory only.

---

## Setup

### Requirements

- **Node.js 22 or newer** (required by the `@google/genai` package)
- A [Discord application and bot token](https://discord.com/developers/applications)
- A [Gemini API key](https://aistudio.google.com/apikey)

### 1. Install dependencies

```bash
npm install discord.js @google/genai dotenv
```

Built against discord.js 14.x, `@google/genai` 3.x, and dotenv 18.x.

### 2. Create a `.env` file

```env
DISCORD_TOKEN=your-discord-bot-token
GEMINI_API_KEY=your-gemini-api-key
```

Never commit this file. It belongs in `.gitignore`.

### 3. Configure the bot in the Discord Developer Portal

**Bot tab → Privileged Gateway Intents.** Turn on:

- ✅ **Message Content Intent** (reads commands, `!ask`, and summaries)
- ✅ **Server Members Intent** (welcome DMs)
- ✅ **Presence Intent** (the code requests it; Discord rejects the connection with "Used disallowed intents" if it's off)

**Invite the bot** with the `bot` and `applications.commands` scopes and these permissions:

- View Channels, Send Messages, Read Message History
- Embed Links, Add Reactions (polls)
- Manage Messages (`/clear`)
- Kick Members (`/kick`)
- Manage Channels (only needed so the bot can create `#kaleia-support`; skip it by creating that channel yourself)

### 4. Run it

```bash
node index.js
```

On startup you should see the bot log in and a message like `✅ Registered 30 slash commands.`

---

## Deploying to Railway

Kaleia is a long-running process holding a WebSocket connection to Discord, so she needs a host that stays on 24/7.

1. Push this repo to GitHub and create a Railway project from it. Railway redeploys on every push to the connected branch.
2. In the service's **Variables** tab, add `DISCORD_TOKEN` and `GEMINI_API_KEY`.
3. **Attach a volume** so data survives redeploys: right-click the project canvas → **Volume** → connect it to the bot service → mount path `/data`. Railway then provides `RAILWAY_VOLUME_MOUNT_PATH` automatically, and the bot saves its data there.
4. In the service **Settings**, leave **Serverless off** (a sleeping service drops the Discord connection) and leave **Healthcheck Path empty** (the bot doesn't run a web server).
5. Make sure Railway uses Node 22 or newer. Adding this to `package.json` helps:

   ```json
   "engines": { "node": ">=22" }
   ```

Check the deploy logs for the login message and `Registered 30 slash commands`.

---

## Configuration

Most settings are constants near the top of `index.js`:

| Setting | Default | What it controls |
| --- | --- | --- |
| `GEMINI_MODEL` | `gemini-3.8-flash` | Which Gemini model answers questions and writes summaries. |
| `KALEIA_SYSTEM_PROMPT` | friendly, concise | Kaleia's personality and length limit. |
| `SEARCH_BY_DEFAULT` | `false` | `true` runs Google Search on every question. Search is billed per search the model runs, so it's opt-in by default. |
| `ASK_COOLDOWN_MS` | `5000` | Time between AI questions per person. |
| `MAX_HISTORY_MESSAGES` / `HISTORY_TTL_MS` | `10` / 30 min | How much conversation Kaleia remembers and for how long. |
| `DEFAULT_WEATHER_LOCATIONS` | a list of cities | Cities shown by `/weather` with no location. |
| `TRIVIA_QUESTIONS` | 5 questions | The trivia question pool. Add `{ q, a }` entries. |
| `MAX_REMINDERS_PER_USER`, `MIN_REMINDER_MS`, `MAX_REMINDER_MS` | 10 / 30 s / 90 d | Reminder limits. |

**Making it your own.** A few strings mention the original owner and are worth changing: the system prompt, the support-ticket messages and channel topic, the `/weather` help text, and the `/help` embed footer. Search `index.js` for `TriLiCiT`.

---

## Data storage

| File | Contents | Location |
| --- | --- | --- |
| `userData.json` | XP, levels, coin balances, daily-claim times, and streaks | Railway volume (or next to `index.js` locally) |
| `reminders.json` | Pending reminders | Same folder as above |

Suggested `.gitignore`:

```gitignore
node_modules/
.env
userData.json
reminders.json
npm-debug.log
```

These files change constantly while the bot runs, so keep them out of git. Otherwise `git pull` can conflict or overwrite live data. Consider backing up `userData.json` occasionally, since it holds your whole economy.

---

## Known limitations

- **The shop is display-only.** `/shop` lists items and prices but there's no `/buy` command yet.
- **Blackjack is a single hand, no splits or insurance.** Your bet is held while you play, so if the bot restarts in the middle of a hand, that bet is lost.
- **Gemini memory is temporary.** It resets on restart or redeploy and after 30 idle minutes. Images aren't remembered, only a note that one was attached.
- **Support tickets** go to the first server the bot is in, so they're designed for a single-server bot.
- **Google Search grounding:** Google's terms for grounding include displaying Search Suggestions, a widget a Discord bot can't render. The bot shows the searches and source links instead. Review Google's current terms if you use search beyond a personal server.
- **Privacy:** `/summarize` and AI questions send message text to Google's Gemini API. Avoid using them in private channels.
- **Unused intents:** the client also requests presence, voice-state, ban, moderation, and reaction intents that no current feature uses. They're safe to remove if you want a leaner setup.

---

## License
Copyright (c) 2026 TriLiCiT

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS.
