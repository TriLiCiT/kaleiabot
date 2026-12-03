# 🤖 Kaleiabot

**Kaleia** is a multi-purpose Discord bot built with [discord.js](https://discord.js.org) and the [Google Gemini API](https://ai.google.dev/gemini-api/docs). She chats with Gemini (with image input, live Google Search, and short-term memory), explains or fact-checks any message from the right-click menu, runs a levels-and-coins economy with AI-written trivia and other mini-games, celebrates birthdays, sets reminders, summarizes channels, manages threads, handles private support tickets over DM, and has a full moderation toolkit with warnings and a mod log.

Almost every feature works two ways: as a **slash command** (`/ask`) and as a classic **`!` command** (`!ask`).

---

## Table of contents

- [Features at a glance](#features-at-a-glance)
- [Command reference](#command-reference)
  - [Gemini AI](#-gemini-ai)
  - [Right-click Ask Kaleia](#️-right-click-ask-kaleia)
  - [Reminders & summaries](#-reminders--summaries)
  - [Birthdays](#-birthdays)
  - [Leveling](#-leveling--xp)
  - [Economy](#-economy)
  - [Mini-games](#-mini-games)
  - [Fun & utilities](#-fun--utilities)
  - [Info & weather](#-info--weather)
  - [Threads](#-threads)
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
| 🖱️ **Right-click Ask Kaleia** | Right-click any message to have Kaleia explain it, fact-check it, translate it, or answer your own question about it. |
| ⏰ **Reminders** | Set reminders from 30 seconds to 90 days out, in the channel or by DM. Saved to disk, so they survive restarts. |
| 📝 **Summaries** | `/summarize` recaps the recent conversation in a channel. |
| 🎵 **Leveling** | Earn XP by chatting, level up, and get bonus coins. Leaderboard included. |
| 💰 **Economy** | Daily coins with streak bonuses, balances, payments between members, and a display shop. |
| 🎮 **Mini-games** | Button-based blackjack, AI-written trivia on any topic, slots, coin flip, number guessing, and rock-paper-scissors. |
| 🎂 **Birthdays** | Members save their birthday and get a shout-out plus bonus coins on the day. |
| 🧵 **Threads** | Create, edit, archive, lock, and manage threads, including private ones. |
| 🎫 **Support tickets** | Members DM the bot and staff get a ticket they can reply to. |
| 🛡️ **Moderation** | Warnings with automatic timeouts, timeouts, kicks, bans, bulk delete, and a private mod log of every action. |
| 📣 **Staff tools** | Reply to support tickets and post messages as the bot. |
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

### 🖱️ Right-click Ask Kaleia

Right-click a message (long-press on mobile) → **Apps**, then pick one:

| Action | What it does |
| --- | --- |
| **Explain this** | Explains the message in plain terms, including slang, jokes, code, or jargon. |
| **Fact-check this** | Checks the claims with live Google Search and says what's accurate, wrong, or unverifiable. |
| **Translate to English** | Translates the message and says what language it was in. |
| **Ask Kaleia about this** | Opens a box where you type any question about the message ("Is this true?", "Translate to Spanish", "What does this code do?"). |

- Answers are **only visible to you**, so nobody gets called out in public. Set `ASK_KALEIA_PRIVATE` to `false` to post them openly.
- Kaleia reads the message text, embed text, and any images attached to it.
- Uses the same 5-second cooldown as `/ask`. Works in servers and in DMs with the bot.
- **Fact-check this** always uses Google Search, which is billed per search.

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

### 🎂 Birthdays

| Slash command | `!` command | What it does |
| --- | --- | --- |
| `/birthday set month day` | *(slash only)* | Save your birthday. The confirmation is private. |
| `/birthday view [user]` | `!birthday [@user]` or `!bday` | See a birthday and how many days away it is. |
| `/birthday upcoming` | *(slash only)* | The next 10 birthdays in the server. |
| `/birthday remove` | *(slash only)* | Delete your saved birthday. |

- Every day at **9 AM Central**, Kaleia posts a shout-out in **#birthdays** (or the server's system channel if there's no #birthdays) and gives each birthday person **500 coins**.
- The coins are paid **once per year**, so changing your birthday back and forth doesn't pay twice.
- February 29 birthdays are celebrated on February 28 in non-leap years.
- People who have left the server are skipped.
- Change the time, timezone, channel, and reward with the `BIRTHDAY_*` constants.

### 🎵 Leveling & XP

| Slash command | `!` command | What it does |
| --- | --- | --- |
| `/rank [user]` | `!rank [@user]` or `!level` | Show level, XP progress, coin balance, and daily streak. |
| `/leaderboard` | `!leaderboard` or `!lb` | Top 10 chatters by level and XP. |

- Chatting earns **15-30 XP**, at most once per minute.
- Level up when XP reaches **current level × 100**. Each level-up awards **50 bonus coins** and is announced to you privately by DM (skipped quietly if your DMs are closed).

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
| `/slots amount` | `!slots <amount>` | Two matching symbols return your bet, three win **10×** your bet. |
| `/coinflip [amount] [choice]` | `!coinflip` or `!cf <amount> <heads\|tails>` | Free flip with no bet, or wager coins on heads/tails. |
| `/trivia [topic] [difficulty]` | `!trivia [topic] [easy\|medium\|hard]` | Kaleia writes a fresh question on any topic. First correct answer in chat wins. |
| `/guess` | `!guess` | Guess a number from 1-100 in 6 attempts by typing plain numbers in chat. Pays **100 coins** for a first-try win, down to **25**. |
| `/rps choice` | `!rps <rock\|paper\|scissors>` | Rock paper scissors against Kaleia. |

**Trivia:**
- Gemini writes a new question every round on any topic you name, like `!trivia star wars hard` or `/trivia topic:cooking`. With no topic, Kaleia picks one at random.
- **Easy** pays **25 coins** (20 seconds), **medium** pays **40** (20 seconds), and **hard** pays **75** (25 seconds).
- Answers are forgiving about capitals, accents, punctuation, and a leading "the", and accept common alternate answers. After each round Kaleia shares a fun fact.
- One question at a time per channel, and a 15-second cooldown per person, since each round is a Gemini request.
- Kaleia remembers the last 15 questions per channel so she doesn't repeat herself.
- If Gemini is unavailable, a question comes from the built-in classic pool instead.

**Slots odds:** with 5 symbols, a spin loses about 8% of the bet on average, so slots can't be farmed for free coins.

**Number guessing:** only messages that are just a number count as guesses, and a game you walk away from ends after 10 minutes.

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

### 🧵 Threads

| Slash command | `!` command | What it does |
| --- | --- | --- |
| `/thread create name [message] [private] [archive_after]` | `!thread <name>` | Start a thread in the current channel. `private:True` makes it invite-only. |
| `/thread edit [name] [slowmode] [archive_after]` | *(slash only)* | Rename a thread or change its settings. Slowmode needs **Manage Threads**. |
| `/thread archive` | *(slash only)* | Archive a thread. |
| `/thread lock` / `/thread unlock` | *(slash only)* | Lock a thread so only staff can post (needs **Manage Threads**). |
| `/thread join` / `/thread leave` | *(slash only)* | Add Kaleia to a thread or remove her. |
| `/thread add user` | *(slash only)* | Add a member to a thread. |

- Every `/thread` subcommand takes an optional `thread` option. Without it, it acts on the thread you're in.
- The person who asked Kaleia to create a thread can edit, archive, and manage it just like its owner. This is saved in `threads.json`.
- Kaleia joins new threads automatically so commands and @mentions work inside them (`AUTO_JOIN_NEW_THREADS`).
- Discord only allows 2 thread renames every 10 minutes. Extra renames are queued and apply a few minutes later.

### 🛡️ Staff & moderation

| Slash command | `!` command | Permission needed | What it does |
| --- | --- | --- | --- |
| `/warn user reason` | `!warn @user <reason>` | Timeout Members | Warn a member. Warnings are saved and the member gets a DM. |
| `/warnings user` | `!warnings @user` | Timeout Members | See a member's warnings. |
| `/clearwarnings user [number]` | *(slash only)* | Timeout Members | Remove one warning by its number, or all of them. |
| `/timeout user duration [reason]` | `!timeout @user <time> [reason]` or `!mute` | Timeout Members | Time out a member for 10 seconds up to 28 days (`10m`, `1h`, `1d`). |
| `/untimeout user [reason]` | `!untimeout @user` or `!unmute` | Timeout Members | End a timeout early. |
| `/kick user [reason]` | `!kick @user [reason]` | Kick Members | Kick a member. |
| `/ban user [reason] [delete_messages]` | `!ban @user [reason]` | Ban Members | Ban a member, even one who already left. Can also delete their last 24 hours or 7 days of messages. |
| `/unban user_id [reason]` | *(slash only)* | Ban Members | Unban someone by their user ID. |
| `/clear amount` | `!clear <1-99>` | Manage Messages | Bulk delete recent messages. Discord can't bulk-delete messages older than 14 days. |
| `/reply user_id message` | `!reply <userId> <message>` | Manage Messages | Answer a support ticket (DMs the member). |
| `/say message [channel]` | `!say [#channel] <message>` | Manage Messages | Post a message as the bot. Type `\n` for a new line in `/say`. |

**Moderation details**
- **Mod log:** every warn, timeout, kick, ban, unban, and clear is posted to **#kaleia-modlog**, along with DM support tickets. Kaleia creates it the first time it's needed, hidden from everyone. **Add your mod role to that channel** so staff can see it.
- **Automatic timeouts:** every 3rd warning times the member out for 1 hour (`WARN_AUTO_TIMEOUT_EVERY`, `WARN_AUTO_TIMEOUT_MS`; set the first to `0` to turn it off).
- **Role checks:** mods can't act on themselves, the server owner, Kaleia, or anyone whose highest role is the same as or above their own. Kaleia's role also has to be above the target's.
- **DM notices:** warned, timed-out, kicked, and banned members get a DM with the reason. The mod is told if their DMs are closed.
- Slash replies for mod commands are private, so the channel doesn't see them.

`/say` safety checks: the staff member must be able to post in the target channel themselves, the bot must have permission there, and `@everyone`/`@here`/role pings only go through if the staff member has the **Mention Everyone** permission. Each use is logged to the console.

### 🎫 DMs & support tickets

- **DM the bot a plain message** (no `!`) and it's forwarded as a ticket to the private **#kaleia-modlog** channel (created automatically if missing). Staff reply with `/reply` or `!reply <userId> <message>`.
- In DMs, `!rank` and `!balance` show your stats privately. Any other `!` command gets a short help message instead of becoming a ticket.
- Slash commands that work in DMs: `/ask`, `/forget`, `/rank`, `/balance`, `/weather`, `/help`, `/remind`, `/reminders`, `/cancelreminder`.
- New members receive a **welcome DM** explaining how to use the bot (skipped quietly if their DMs are closed).

---

## How the features work

**Passive XP.** Every message in a server can earn XP, but only once per 60 seconds per person, so spamming doesn't help.

**Gemini requests.** All AI features go through one helper that builds the request (images first, then text), applies Kaleia's system prompt, optionally enables Google Search grounding, and attaches the remembered conversation. AI replies are never allowed to ping `@everyone`, `@here`, or roles.

**Slash commands and right-click actions** are registered globally every time the bot starts. The first time, they can take a little while to appear in Discord. `!` commands keep working alongside them.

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

Built against discord.js 14.x, `@google/genai` 2.x, and dotenv 17.x.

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
- Kick Members, Ban Members, Moderate Members (moderation commands)
- Create Public Threads, Create Private Threads, Send Messages in Threads, Manage Threads (threads)
- Manage Channels (only needed so the bot can create `#kaleia-modlog`; skip it by creating that channel yourself)

Giving the bot **Administrator** covers all of these.

### 4. Run it

```bash
node index.js
```

On startup you should see the bot log in and a message like `✅ Registered 43 slash commands.` (that count includes the 4 right-click actions).

---

## Deploying to Railway

Kaleia is a long-running process holding a WebSocket connection to Discord, so she needs a host that stays on 24/7.

1. Push this repo to GitHub and create a Railway project from it. Railway redeploys on every push to the connected branch.
2. In the service's **Variables** tab, add `DISCORD_TOKEN` and `GEMINI_API_KEY`.
3. **Attach a volume** so data survives redeploys: right-click the project canvas → **Volume** → connect it to the bot service → mount path `/data`. Railway then provides `RAILWAY_VOLUME_MOUNT_PATH` automatically, and the bot saves its data there.
4. In the service **Settings**, leave **Serverless off** (a sleeping service drops the Discord connection) and leave **Healthcheck Path empty** (the bot doesn't run a web server).
5. Railway uses Node 22 or newer automatically, because `package.json` sets `"engines": { "node": ">=22" }`.

Check the deploy logs for the login message and `Registered 43 slash commands`.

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
| `TRIVIA_DIFFICULTIES` | 25 / 40 / 75 coins | Reward and time limit for each trivia difficulty. |
| `TRIVIA_RANDOM_TOPICS` | 14 topics | Topics picked when nobody names one. |
| `TRIVIA_QUESTIONS` | 12 questions | Backup questions used only if Gemini is unavailable. |
| `SLOTS_JACKPOT_MULTIPLIER` | `10` | Three-of-a-kind payout (as profit). |
| `ASK_KALEIA_PRIVATE` | `true` | Right-click answers are only visible to the person who clicked. |
| `MOD_LOG_CHANNEL_NAME` | `kaleia-modlog` | Where mod actions are logged. |
| `WARN_AUTO_TIMEOUT_EVERY` / `WARN_AUTO_TIMEOUT_MS` | `3` / 1 hour | Every Nth warning auto-times out the member (`0` = off). |
| `BIRTHDAY_CHANNEL_NAME` | `birthdays` | Where birthdays are announced (falls back to the system channel). |
| `BIRTHDAY_TIMEZONE` / `BIRTHDAY_ANNOUNCE_HOUR` | `America/Chicago` / `9` | When birthdays are announced. |
| `BIRTHDAY_COINS` | `500` | Birthday bonus, paid once per year. |
| `MAX_REMINDERS_PER_USER`, `MIN_REMINDER_MS`, `MAX_REMINDER_MS` | 10 / 30 s / 90 d | Reminder limits. |

**Making it your own.** A few strings mention the original owner and are worth changing: the system prompt, the support-ticket messages and channel topic, the `/weather` help text, and the `/help` embed footer. Search `index.js` for `TriLiCiT`.

---

## Data storage

| File | Contents | Location |
| --- | --- | --- |
| `userData.json` | XP, levels, coin balances, daily-claim times, and streaks | Railway volume (or next to `index.js` locally) |
| `reminders.json` | Pending reminders | Same folder as above |
| `threads.json` | Who asked Kaleia to create each thread | Same folder as above |
| `warnings.json` | Moderation warnings, per server | Same folder as above |
| `birthdays.json` | Saved birthdays and the last announcement date | Same folder as above |

Files are written to a temporary file first and then swapped in, so a crash mid-save can't corrupt them.

Suggested `.gitignore`:

```gitignore
node_modules/
.env
*.log
*.tmp
userData.json
reminders.json
threads.json
warnings.json
birthdays.json
```

These files change constantly while the bot runs, so keep them out of git. Otherwise `git pull` can conflict or overwrite live data. Consider backing up `userData.json` occasionally, since it holds your whole economy.

---

## Known limitations

- **The shop is display-only.** `/shop` lists items and prices but there's no `/buy` command yet.
- **Blackjack is a single hand, no splits or insurance.** Your bet is held while you play, so if the bot restarts in the middle of a hand, that bet is lost.
- **Gemini memory is temporary.** It resets on restart or redeploy and after 30 idle minutes. Images aren't remembered, only a note that one was attached.
- **Support tickets** go to the first server the bot is in, so they're designed for a single-server bot. Birthdays are also saved once per person (for the server where they set it).
- **Birthdays need the bot online at announcement time.** If the bot is down for the whole day, that day's announcement is skipped. If it comes back later the same day, it announces then.
- **Trivia and right-click actions use Gemini,** so each round or click is one API request. Cooldowns keep that in check.
- **Google Search grounding:** Google's terms for grounding include displaying Search Suggestions, a widget a Discord bot can't render. The bot shows the searches and source links instead. Review Google's current terms if you use search beyond a personal server.
- **Privacy:** `/summarize` and AI questions send message text to Google's Gemini API. Avoid using them in private channels.
- **Unused intents:** the client also requests presence, voice-state, ban, moderation, and reaction intents that no current feature uses (the moderation commands work without them). They're safe to remove if you want a leaner setup.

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
