# 🤖 Kaleiabot

**Kaleia** is a multi-purpose Discord bot built with [discord.js](https://discord.js.org) and the [Google Gemini API](https://ai.google.dev/gemini-api/docs). She chats with Gemini (with image input, live Google Search, and short-term memory), explains or fact-checks any message from the right-click menu, runs a levels-and-coins economy with AI-written trivia and other mini-games, celebrates birthdays, sets reminders, summarizes channels, manages threads, handles private support tickets over DM (one thread per ticket), hands out roles from button pickers, collects suggestions with vote buttons, and has a full moderation toolkit with warnings and a mod log.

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
  - [Role pickers](#-role-pickers)
  - [Suggestions](#-suggestions)
  - [Staff roles](#-staff-roles)
  - [Staff & moderation](#-staff--moderation)
  - [DMs & support tickets](#-dms--support-tickets)
  - [Automation](#️-automation)
- [How the features work](#how-the-features-work)
- [Setup](#setup)
- [Deploying to Railway](#deploying-to-railway)
- [Configuration](#configuration)
- [Project layout](#project-layout)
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
| 💰 **Economy** | Daily coins with streak bonuses, hourly `/work`, a `/weekly` bonus, payments and gifts between members, and a display shop. |
| 🎮 **Mini-games** | Button-based blackjack, AI-written trivia on any topic, slots, coin flip, number guessing, and rock-paper-scissors. |
| 🎂 **Birthdays** | Members save their birthday and get a shout-out plus bonus coins on the day. |
| 🧵 **Threads** | Create, edit, archive, lock, and manage threads, including private ones. |
| 🎫 **Support tickets** | Members DM the bot (text and attachments). Staff roles get pinged, and each person gets their own ticket thread with Claim / Close buttons, transcripts on close, and blocking for abusers. |
| 🎭 **Role pickers** | Staff post a message with role buttons, and members click to give themselves roles. Supports "pick one" panels. |
| 💡 **Suggestions** | `/suggest` posts an idea with 👍/👎 vote buttons and a discussion thread. Every vote is logged, the author gets a DM about new votes, and staff approve, deny, or mark it under consideration. |
| 🛡️ **Moderation** | Warnings with automatic timeouts, timeouts, kicks, bans, bulk delete, and a private mod log of every action and support ticket. |
| 📣 **Staff tools** | Reply to and manage support tickets, review suggestions, and post messages as the bot. Staff are set by role (`{DnS}SysAdmin`, `{DnS}Admin`). |
| 🌤️ **Weather** | Current conditions and local time for a city or zip code, plus configurable defaults. |
| 🛡️ **AutoMod** | One command sets up Discord's own AutoMod (invite links, Nitro scams, mention spam, slurs, your own word list). Kaleia adds a spam check (repeats and floods) and raid alerts with a Pause invites button. |
| 📅 **Scheduled posts** | Post a message, the leaderboard, trivia, an AI recap of the server, or the weather, once or on repeat (including every 8 hours). |
| 👋 **Online announcement** | Kaleia says hello, with a ping, in a channel you pick whenever she comes online. |
| 📡 **Feeds** | Announce new YouTube videos and Twitch streams in a channel, with an optional role ping. |
| 💬 **Auto-responders** | Kaleia replies automatically when someone says a trigger word or phrase. |
| 👋 **Welcome** | New members get a private welcome DM with a quick guide. If their DMs are closed, Kaleia welcomes them in **#welcome** instead. |

---

## Command reference

Type `/` in Discord to see every slash command. In the tables below, `<angle brackets>` are required and `[square brackets]` are optional.

### 🧠 Gemini AI

| Slash command | `!` command | What it does |
| --- | --- | --- |
| `/ask question [image] [search]` | `!ask <question>` or `@Kaleia <question>` | Chat with Kaleia. Attach an image to have her look at it. |
| `/ask search:True` | `!search <question>` | Adds live Google Search for up-to-date answers. |
| `/done` | `!done` | Inside a question thread: closes it (locks + archives). Same as the ✅ **Done** button. |
| `/forget` | `!forget` | Clears Kaleia's memory of your conversation in the current channel (or the whole answer thread). |

- **Answer threads:** in a server, every `/ask`, `!ask`, `!search`, or @mention opens its own thread in **#kaleia-answers** (created automatically). Kaleia leaves a 🧵 link where you asked, pings you with the answer inside the thread, and keeps answering follow-ups there with no @mention needed. Anyone can join in; she skips `!` commands and messages aimed at someone else (an @mention or reply to another person). Turn it off with `ASK_IN_THREADS` (see [Configuration](#configuration)).
- **Closing a thread:** when you're finished, press **✅ Done, close thread** under Kaleia's first answer, or use `/done` / `!done` in the thread. Only the person who asked (or staff) can close it. Kaleia posts a closing note, then locks and archives the thread and forgets its conversation. Staff can reopen one with `/thread unlock`.
- **Idle timer:** a question thread with no messages from people for **2 hours** closes itself the same way (locked + archived). Kaleia posts a heads-up **15 minutes** before, and any message resets the timer. Timers are saved, so they survive restarts. Change or turn off with `ANSWER_THREAD_IDLE_CLOSE_MINUTES` / `ANSWER_THREAD_IDLE_WARN_MINUTES`.

- **Memory:** Kaleia remembers the last 5 exchanges per person, per channel. In an answer thread, everyone shares one memory so she follows the whole thread. It resets after 30 idle minutes or when the bot restarts.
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
| `/work` | `!work` | Work a quick shift once an hour for **50-150 coins**. |
| `/weekly` | `!weekly` | Claim **750 coins** once every 7 days. |
| `/pay user amount` | `!pay @user <amount>` | Send coins to another member. |
| `/gift user amount [message]` | `!gift @user <amount> [message]` | Like `/pay`, but with an optional note, and the recipient gets a DM about it. |
| `/shop` | `!shop` | View the server's shop items (display only, see [limitations](#known-limitations)). |

New members start with **100 coins**.

**Daily streaks**
- Claim every 24 hours. If you claim within **48 hours** of your last claim, your streak grows by a day. Miss that window and it resets to day 1 (your best streak is kept).
- Reward = **100 base coins + 10 per streak day** after the first (the bonus tops out at +100), plus a **+250 bonus on every 7th day**. Day 1 pays 100, day 7 pays 410, and day 11 and beyond pay 200 (450 on day 14).
- `/rank` shows your current and best streak, and the cooldown message tells you when your streak runs out.
- Tune the numbers with the `DAILY_BASE_REWARD`, `STREAK_BONUS_PER_DAY`, `STREAK_BONUS_MAX_DAYS`, `STREAK_MILESTONE_EVERY`, and `STREAK_MILESTONE_BONUS` constants in `src/economy.js`.

**Work, weekly & gifts**
- `/work` picks a random job from `WORK_JOBS` (add your own in `src/economy.js`). The cooldown message tells you when you can work again.
- `/weekly` is a flat bonus, separate from the daily streak.
- Gift notes are up to 200 characters. The recipient gets the DM only if their DMs are open, but the coins arrive either way.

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

`/weather` accepts a city (`Omaha, NE`) or a zip code. `/weather` and `/help` also work in DMs. If the weather service doesn't answer within 10 seconds, that city shows a "could not retrieve" message instead of hanging.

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

### 🎭 Role pickers

Staff with **Manage Roles** post a message with buttons. Members click a button to get that role, and click it again to remove it.

| Slash command | What it does |
| --- | --- |
| `/roles create title role [role2-role5] [description] [channel] [single_choice]` | Post a new role picker with up to 5 roles. `single_choice:True` means members can hold only one role from the panel (good for colors or pronouns). Clicking another one swaps it. |
| `/roles add message role [emoji] [label]` | Add a button to a picker, with an optional emoji and custom text. Up to 25 roles per picker. |
| `/roles remove message role` | Remove a button. Members who already have the role keep it. |

- For `message`, right-click the picker → **Copy Message Link**. If you run the command in the same channel, the message ID works too.
- **Safety checks:** Kaleia refuses roles with staff-level permissions (Administrator, Manage Server/Roles/Channels/Messages, Kick, Ban, Timeout, Mention Everyone, and similar), roles managed by bots or Server Boosts, and roles at or above your own highest role. The permission check runs again on every click, so if someone later gives a picker role admin powers, the button stops handing it out.
- Kaleia needs **Manage Roles**, and her role must be **above** every role on the picker.
- Answers to clicks are private, so the channel stays clean. Pickers keep working after restarts because each button stores its role, so there's no data file.

### 💡 Suggestions

| Slash command | `!` command | What it does |
| --- | --- | --- |
| `/suggest idea` | `!suggest <idea>` | Post an idea to **#suggestions** with 👍 / 👎 vote buttons and a discussion thread. |
| `/suggestion approve number [reason]` | *(slash only, staff)* | Mark it ✅ Approved. Voting closes. |
| `/suggestion deny number [reason]` | *(slash only, staff)* | Mark it ❌ Denied. Voting closes. |
| `/suggestion consider number [reason]` | *(slash only, staff)* | Mark it 🤔 Under consideration. Voting stays open. |
| `/suggestion votes number` | *(slash only, staff)* | See everyone who voted 👍 and 👎. Only you see the list. |

- Each suggestion gets a number (#1, #2, …) shown on its message. Staff use that number to review it.
- **Voting:** click 👍 or 👎 to vote, click the other one to switch, and click the same one again to take your vote back. The buttons show the live counts, and you get a private confirmation. Changing your vote on the same suggestion has a 3-second cooldown.
- **Votes aren't anonymous.** Every vote (new, switched, or taken back) is logged in **#kaleia-modlog** with who voted, which way, and the new totals. Staff can list every voter with `/suggestion votes`, and the confirmation tells voters that staff (and the author, if vote DMs name voters) can see their vote.
- **Vote DMs:** the author gets a DM about new votes on their suggestion, naming who voted. To keep DMs quiet, Kaleia waits a minute after the first vote and sends one DM for everything in that minute. Votes taken back before it sends are left out, and the author's own votes never trigger a DM.
- The author also gets a **DM** whenever staff review their suggestion, including the staff note.
- **#suggestions** is created automatically if it's missing. Everyone can read it and vote, but only Kaleia posts there. Discussion happens in each suggestion's thread.
- One suggestion per person every 5 minutes, 10-1000 characters. Saved in `suggestions.json`.

### 👮 Staff roles

Staff are set in `src/staff.js`:

```js
const STAFF_ROLE_NAMES = ['{DnS}SysAdmin', '{DnS}Admin'];
```

- These roles get **pinged** for every new support ticket, get **access to the mod log**, and can use every staff part of **tickets** (Claim/Close buttons, `/reply`, `/ticket`) and **suggestions** (`/suggestion`).
- Anyone with **Manage Messages** (or the server owner) also counts as staff, so things keep working if a role is renamed. Role names must match exactly, braces included. **If you rename a role in Discord, update it here too.**
- **Where staff commands show up:** Discord hides `/ticket` and `/suggestion` from people without Manage Messages. If a staff role doesn't have that permission, show the commands to it in **Server Settings → Integrations → Kaleia** (pick the command → add the role). The Claim/Close buttons work for staff roles either way.
- The moderation commands (`/ban`, `/kick`, `/timeout`, …) still follow Discord's own permissions, so the staff roles need those permissions (or Administrator) to use them.
- Pinging roles: if a staff role isn't set to **"Allow anyone to @mention this role"**, Kaleia needs the **Mention Everyone** permission to ping it.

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
| `/clear amount` | `!clear <1-99>` | Manage Messages | Bulk delete recent messages. Discord can't bulk-delete messages older than 14 days. If Kaleia is missing permissions, the mod is told instead of nothing happening. |
| `/reply message [user_id]` | `!reply <message>` or `!reply <userId> <message>` | Staff role or Manage Messages | Answer a support ticket. Inside a ticket thread you don't need the user ID. DMs the member and logs the reply in the thread. Type `\n` for a new line in `/reply`. |
| `/ticket close [reason] [user]` | *(slash only)* | Staff role or Manage Messages | Close a support ticket (same as the 🔒 button, but with a reason): saves a transcript, DMs the member, then locks and archives the thread. |
| `/ticket list` | *(slash only)* | Staff role or Manage Messages | Every open ticket with its thread, who claimed it, and who's blocked. |
| `/ticket block [user] [reason]` / `/ticket unblock [user]` | *(slash only)* | Staff role or Manage Messages | Stop (or allow again) someone opening support tickets. Blocking closes their open ticket. Logged in the mod log. |
| `/suggestion approve\|deny\|consider number [reason]` | *(slash only)* | Staff role or Manage Messages | Review a suggestion (see [Suggestions](#-suggestions)). |
| `/suggestion votes number` | *(slash only)* | Staff role or Manage Messages | See who voted 👍 and 👎 on a suggestion. |
| `/say message [channel]` | `!say [#channel] <message>` | Manage Messages | Post a message as the bot. Type `\n` for a new line in `/say`. |

**Moderation details**
- **Mod log:** every warn, timeout, kick, ban, unban, clear, ticket block, and suggestion vote is posted to **#kaleia-modlog**. Support tickets live there too, each in its own thread. Kaleia creates the channel the first time it's needed, hidden from everyone except the **staff roles**, and on startup she gives the staff roles access to an existing mod log if they're missing it (this needs **Manage Roles**).
- **Automatic timeouts:** every 3rd warning times the member out for 1 hour (`WARN_AUTO_TIMEOUT_EVERY`, `WARN_AUTO_TIMEOUT_MS`; set the first to `0` to turn it off).
- **Role checks:** mods can't act on themselves, the server owner, Kaleia, or anyone whose highest role is the same as or above their own. Kaleia's role also has to be above the target's.
- **DM notices:** warned, timed-out, kicked, and banned members get a DM with the reason. The mod is told if their DMs are closed.
- Slash replies for mod commands are private, so the channel doesn't see them.

`/say` safety checks: the staff member must be able to post in the target channel themselves, the bot must have permission there, and `@everyone`/`@here`/role pings only go through if the staff member has the **Mention Everyone** permission. Each use is logged to the console.

### 🎫 DMs & support tickets

**How a ticket works**
1. A member **DMs the bot a plain message** (no `!`). Kaleia posts a ticket card in the private **#kaleia-modlog** channel (created automatically if missing), **pings the staff roles**, and opens a **thread** on the card just for that person.
2. Everything else they DM goes into **the same thread** (Kaleia reacts ✅ so they know it arrived), until the ticket is closed.
3. A staff member presses **🙋 Claim** on the card so everyone knows who's handling it. Pressing it again unclaims, and others see "already claimed" if they try.
4. Staff answer **inside the thread** with `/reply message:<text>` or `!reply <text>`. The member gets it as a DM and the reply is logged in the thread. **Plain messages in the thread are never sent to the member**, so staff can discuss the ticket there.
5. Staff close it with the **🔒 Close** button or `/ticket close [reason]`, or the member sends `!close` in DMs. Kaleia saves a **transcript**, the card turns grey with the buttons removed, the thread is locked and archived, and their next DM opens a fresh ticket.

**Transcripts**
- The **full transcript** (including staff-only notes) is attached as a `.txt` file in the thread when it closes.
- The **member gets their own copy** by DM, with only their messages and staff replies. Staff-only notes are never included. Turn this off with `TICKET_DM_TRANSCRIPT`.

**Ticket details**
- **Attachments** (screenshots, files) come through too. Files up to 8 MB (up to 5 per message) are copied into the thread, since Discord's DM attachment links expire. Every attachment is also listed as a link. A DM with only an attachment and no text still counts.
- **Spam limits:** a new ticket can be opened once a minute per person, and messages into an open ticket are limited to one every 3 seconds.
- **Blocking:** `/ticket block` stops someone from opening tickets and closes any open one. Their DMs get one polite "you can't open tickets" reply a minute, and nothing reaches staff. `/ticket unblock` undoes it.
- Open tickets and blocks are saved in `tickets.json`, so they survive restarts. A quiet thread hides itself after a week but reopens on the next message. If staff delete a ticket thread, the ticket is forgotten.
- `/reply user_id:<id>` still works from anywhere if you need it.
- If Kaleia can't create threads in the mod log, she still posts the ticket card there (like before) so nothing is lost.

**Other DM features**
- In DMs, `!rank` shows your full rank card privately (level, XP, coins, and daily streak), `!balance` shows your coins, and `!close` closes your ticket. Any other `!` command gets a short help message instead of becoming a ticket.
- Slash commands that work in DMs: `/ask`, `/forget`, `/rank`, `/balance`, `/weather`, `/help`, `/remind`, `/reminders`, `/cancelreminder`.
- New members receive a **welcome DM** explaining how to use the bot. If their DMs are closed, the welcome is posted in **#welcome** with a ping instead (or the server's system channel if there's no #welcome). Bots and apps that join are skipped.

### ⚙️ Automation

All four automation commands are for staff (a staff role or **Manage Messages**). Replies are private.

**🛡️ AutoMod**

| Slash command | What it does |
| --- | --- |
| `/automod setup [block_swearing] [spam_check] [raid_alerts]` | Turn AutoMod on, or change its options (run it again any time). |
| `/automod status` | See which rules are on and the blocked-word list (as spoilers). |
| `/automod off` | Pause everything. Settings and blocked words are kept, and `/automod setup` turns it all back on. |
| `/automod block words` / `/automod unblock words` | Add or remove blocked words and phrases, separated by commas. A plain word blocks only that word; `*word*` also catches longer words that contain it. |

`/automod setup` creates these **Discord AutoMod** rules (named `Kaleia · …` in **Server Settings → AutoMod**). Discord runs them, so they block messages before anyone sees them, even while Kaleia is offline:
- **Invite links & scams:** invites to other servers (your own vanity invite is allowed) and free-Nitro scam phrases.
- **Mention spam:** 5+ mentions in one message is blocked and the sender gets a 10-minute timeout. Discord's mention-raid protection is on too.
- **Spam:** Discord's own spam detection.
- **Harmful words:** Discord's slur and sexual-content lists, plus swearing if you set `block_swearing:True`.
- **Blocked words:** your list, once you add a word.

Every rule sends an alert to **#kaleia-modlog**, and the staff roles are exempt. Discord allows one Spam, one Mention spam, and one word-list preset rule per server, so if the server already has its own, setup leaves it alone and says so. Running setup again keeps any exempt roles or channels you added in Server Settings.

Kaleia's own checks (while AutoMod is on):
- **Spam check:** the same message 5 times in a minute, or 8 messages in 5 seconds, gets the messages deleted, a 10-minute timeout, and a DM to the member. Staff are never checked.
- **Raid alerts:** 10+ joins in a minute pings the staff roles in the mod log with the list of new members and their account ages. The alert has a **⏸️ Pause invites** button (needs **Manage Server**) that stops new joins until someone presses **▶️ Resume invites**.

**📅 Scheduled posts**

| Slash command | What it posts | Repeats by default |
| --- | --- | --- |
| `/schedule message time [text]` | Your own message. Leave `text` out to get a bigger box for a long message. | Once |
| `/schedule leaderboard time` | Top levels, top coins, and who earned the most XP since the last post. | Every Sunday |
| `/schedule trivia time [topic] [difficulty]` | A trivia question that stays open for 60 minutes and pays double coins. | Every day |
| `/schedule recap time [from]` | An AI recap of what people talked about since the last recap. | Every Sunday |
| `/schedule weather time [location]` | The weather for one place, or the server's usual cities. | Every day |

Every kind also takes:
- `repeat`: once, every 8 hours, every day, every weekday, every week, or every month. **Every 8 hours** posts three times a day: at `time`, 8 hours later, and 16 hours later (`time:6am` posts at 6 AM, 2 PM, and 10 PM). Weather posts greet by the real time of day (morning, afternoon, evening).
- `day`: a day of the week.
- `date`: `12/25`, `2026-12-25`, or `tomorrow` for a one-time post, or the day of the month, like `15`, for a monthly one.
- `channel` and `ping`: where to post, and a role to ping.

For a weather update with an `@everyone` ping every 8 hours: `/schedule weather time:6am repeat:Every 8 hours ping:@everyone channel:#weather`. It uses the same lookup as `/weather`.

Times are Central Time (`SCHEDULE_TIMEZONE`), daylight saving included. `/schedule list` shows everything with its next post time, `/schedule remove id` deletes one, and `/schedule run id` posts one right now so you can check it.

- **Recaps never leak private channels.** A recap only reads text channels that everyone who can see the post's channel can also see, and skips NSFW channels. Recaps send message text to Gemini, like `/summarize`.
- **Pings follow Discord's rules:** pinging `@everyone` or a role that isn't pingable needs the **Mention Everyone** permission.
- **Downtime:** after a restart, anything that came due in the last hour still posts. Older posts are skipped and noted in the mod log, so nothing shows up days late. If a post's channel is deleted, the schedule is removed and noted there too.

**📡 Feeds**

| Slash command | What it does |
| --- | --- |
| `/feed youtube creator [post_in] [ping] [message]` | Announce new uploads from a YouTube channel (`@handle` or a channel link). Checked every 10 minutes. |
| `/feed twitch streamer [post_in] [ping] [message]` | Announce when a Twitch streamer goes live. Checked every 2 minutes. |
| `/feed list` / `/feed remove id` | See or stop feeds. |
| `/feed test id` | Post a sample announcement (without the ping) to see how it looks. |

A custom `message` can use `{name}`, `{title}`, `{link}`, and for Twitch `{game}` (type `\n` for a new line). Only new videos and streams are announced, never the backlog. YouTube needs no setup. **Twitch needs a free Twitch app:** register one at <https://dev.twitch.tv/console/apps> (OAuth redirect `http://localhost`) and add its **Client ID** and **Client Secret** to the bot's environment as `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` (on Railway: **Variables**). Never put them in the code.

#### 🏡 Family site

Kaleia can post what happens on the family website (trilicit.live) and watch that it stays up. There are no commands; it's set with Railway **Variables**:

- `FAMILY_SITE_TOKEN`: a long random value (24+ characters). Put the **same** value on the site as `BOT_FEED_TOKEN` (hPanel → Node.js → Environment variables). The site's **Admin → Discord feed** page shows a fresh one you can use.
- `FAMILY_FEED_CHANNEL_ID`: where new photos, events, birthdays, family feed posts and polls go. What gets posted is chosen on the site's Discord feed page.
- `FAMILY_ALERT_CHANNEL_ID`: where problems go: the site being down (after 3 failed checks, about 3 minutes) and back up, errors, failed backups, storage filling up. Falls back to the feed channel.
- `FAMILY_ALERT_PING` (optional): a user ID to @mention on problems.
- `FAMILY_SITE_URL` (optional): defaults to `https://trilicit.live`.

Every minute Kaleia opens the site's `/healthz`, which also keeps the site awake so its nightly backup and scheduled texts run on time. The first run starts from "now", so old items are never posted. Kaleia needs **View Channel**, **Send Messages** and **Embed Links** in both channels.

#### 💬 Kaleia on the family site

With the same `FAMILY_SITE_TOKEN`, Kaleia also joins the site itself (`src/siteBridge.js`). The site makes her an account (**@kaleia**) the first time she connects. She can see the Family chat, plus any room or private chat someone adds her to, and nothing else.

- **Questions:** `@kaleia <question>` (or `!ask`) in the site's chat. She answers in a thread under the question and keeps answering follow-ups there without an @mention, just like `#kaleia-answers`. In a private chat with her, she simply answers.
- **Photos:** send a photo with `@kaleia` (or pick **🤖 Ask @Kaleia** in the site's right-click / press-and-hold menu on a photo, post or message) and she looks at it and answers in a thread, like on Discord. The site gives her a picture address that works for 15 minutes; videos and other files still get a words-only answer.
- **Family feed:** `@kaleia` in a feed post or comment, or **Reply** on one of her comments, and she answers with a comment in the same conversation. She gets the post (and its first photo), the comments before the question and, on her own morning forecast or headlines posts, what they said. A busy asker waits out the cooldown instead of being told off; if the bot was down, she catches up on questions up to 6 hours old.
- **The family calendar:** ask her what's coming up, whose birthday is next, or who's bringing what. When a question sounds like it's about that, she gets the site's calendar along with it (events with RSVPs and sign-up lists, birthdays, yearly dates, holidays; never reminders). Only for answers on the site itself: not on the public front page and not on Discord.
- **Games:** `!trivia [topic] [difficulty]`, `!slots <bet>`, `!guess`, `!balance`, `!daily`, `!help`. Trivia rounds on the site get 15 extra seconds. Daily coins are for everyone, linked to Discord or not.
- **🎰 The Arcade page:** the site's `/arcade` has slots, multiple-choice trivia, daily coins and a board of who has the most. The site shows the page and passes each move on; Kaleia plays it here (`src/siteArcade.js`) with the same coins. Trivia there pays a little less than in chat (10 / 15 / 25), plus a bonus for several right in a row, with 50 questions a day per person.
- **iPhone videos:** iPhones film in a format (HEVC, often HDR) that many computers and some Android phones can't play. The site asks Kaleia for a copy that plays everywhere (H.264, up to 1080p); she makes it with ffmpeg, one video at a time and at low priority, and sends it back (`src/videoHelper.js`). The site keeps the original, and never hands out password-protected files or anything sent in private chats. ffmpeg comes with the optional `ffmpeg-static` package; if it can't be downloaded, the bot runs fine without it and says so in the log. Needs about 900 MB of memory; turn it off with `SITE_VIDEOS=off`.
- **Shared coins:** `/linksite` (or `!linksite`, sent by DM) gives a 6-letter code. Typing `!link CODE` on the site connects the two accounts, and anything won on the site moves over. Until then, site players have their own site-only coins. `!unlink` undoes it.
- **Mirror (optional):** `SITE_MIRROR_CHANNEL_ID` picks one Discord channel to copy both ways with one site chat (`SITE_MIRROR_ROOM`: `0` = Family chat, the default, or a room's number from `?room=` in the site's address bar, after adding Kaleia to that room). Site messages arrive through a webhook under the person's name with "(site)"; Discord messages show on the site as "Name (Discord)". Nobody can ping anyone across the bridge, and `!` commands and game moves aren't copied. Kaleia needs **Manage Webhooks** there (she falls back to plain messages without it).
- **✨ Catch me up:** when someone taps "✨ Catch me up" in a busy site chat, the site hands Kaleia the messages they missed (only chats she can already read, with spoilers hidden) and she writes a short summary that only they see. It's never posted in the chat. Needs a site with the chat upgrade (December 2026).
- **Front page bubble:** visitors on the site's public front page get an "Ask Kaleia" bubble while the bot is connected. She answers from the site's public `llms.txt` only, without Google Search, and the site limits how many questions it accepts.
- **Off switch:** set `SITE_CHAT=off` here (the arcade closes too), or disable her account on the site's Members page.

She keeps one request open to the site (it answers the moment something new is posted, or after 25 seconds), so replies take about a second. Her place in the chat, answer threads, linked accounts and site-only coins are saved in `sitechat.json` on the volume.

**💬 Auto-responders**

| Slash command | What it does |
| --- | --- |
| `/autoresponder add trigger [reply] [match] [channel]` | Reply automatically when a message contains the trigger (as a whole word), is exactly the trigger, or starts with it. Leave `reply` out for a bigger box. Use `{user}`, `{server}`, and `{channel}` in the reply. |
| `/autoresponder list` / `/autoresponder remove id` | See (with how often each fired) or delete auto-replies. |

Each auto-reply fires at most once every 30 seconds per channel, never pings anyone except the person when you use `{user}`, and ignores bots, `!` commands, messages to Kaleia, and answer threads.

**👋 Online announcement**

| Slash command | What it does |
| --- | --- |
| `/online set channel ping [message]` | Whenever Kaleia comes online, she says hello in `channel` and pings `ping` (a role, or pick `@everyone`). `message` replaces the default hello (type `\n` for a new line). |
| `/online test` | Post the hello now, without the ping, to see how it looks. |
| `/online status` / `/online off` | See how it's set up, or turn it off. |

Railway restarts Kaleia on every deploy, and a crash loop restarts her over and over, so she says hello to the same server at most **once every 30 minutes** (`ANNOUNCE_COOLDOWN_MS`). Pinging `@everyone` needs the **Mention Everyone** permission, and if the channel is deleted the announcement turns itself off and tells staff in the mod log.

---

## How the features work

**Passive XP.** Every message in a server can earn XP, but only once per 60 seconds per person, so spamming doesn't help.

**Gemini requests.** All AI features go through one helper that builds the request (images first, then text), applies Kaleia's system prompt, optionally enables Google Search grounding, and attaches the remembered conversation. AI replies are never allowed to ping `@everyone`, `@here`, or roles.

**Ping protection.** The bot's default for every message is "user pings only", so text people type (an `!8ball` question, a `!weather` location, a trivia topic) can never make Kaleia ping `@everyone`, `@here`, or a role, even if she has Administrator. Only `/say`/`!say`, scheduled posts, and feeds can, and only for staff who have the **Mention Everyone** permission themselves.

**Buttons.** Blackjack buttons are handled by the message that started the hand. Role-picker, ticket, suggestion, and raid-alert buttons are handled globally by their ID, so they work on old messages and after restarts.

**Slash commands and right-click actions** are registered globally every time the bot starts. The first time, they can take a little while to appear in Discord. `!` commands keep working alongside them.

**Persistence.** Economy data, reminders, threads, warnings, birthdays, tickets, suggestions, and the automation settings (AutoMod, schedules, feeds, auto-responders) are written to JSON files so a restart doesn't lose them (see [Data storage](#data-storage)). Gemini conversation memory is deliberately kept in memory only.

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
# Optional, only for /feed twitch (see Automation → Feeds)
TWITCH_CLIENT_ID=your-twitch-client-id
TWITCH_CLIENT_SECRET=your-twitch-client-secret
# Optional, only for the family site bridge (see Automation → Family site)
FAMILY_SITE_TOKEN=same-value-as-BOT_FEED_TOKEN-on-the-site
FAMILY_FEED_CHANNEL_ID=123456789012345678
FAMILY_ALERT_CHANNEL_ID=123456789012345678
FAMILY_ALERT_PING=your-discord-user-id
# Optional: stop making copies of the site's iPhone videos, or use another ffmpeg
# SITE_VIDEOS=off
# FFMPEG_PATH=/usr/bin/ffmpeg
```

Never commit this file. It belongs in `.gitignore`.

### 3. Configure the bot in the Discord Developer Portal

**Bot tab → Privileged Gateway Intents.** Turn on:

- ✅ **Message Content Intent** (reads commands, `!ask`, and summaries)
- ✅ **Server Members Intent** (welcome messages)
- ✅ **Presence Intent** (the code requests it; Discord rejects the connection with "Used disallowed intents" if it's off)

**Invite the bot** with the `bot` and `applications.commands` scopes and these permissions:

- View Channels, Send Messages, Read Message History
- Embed Links, Add Reactions (polls)
- Manage Messages (`/clear`, and deleting spam)
- Manage Server (`/automod` sets up Discord's AutoMod rules, and the raid alert's Pause invites button)
- Attach Files (copies ticket attachments)
- Kick Members, Ban Members, Moderate Members (moderation commands and AutoMod timeouts)
- Manage Roles (role pickers, and giving the staff roles access to the mod log; Kaleia's role must be above the roles she hands out)
- Mention Everyone (only needed to ping staff roles that aren't set as mentionable)
- Create Public Threads, Create Private Threads, Send Messages in Threads, Manage Threads (threads, ticket threads, and suggestion threads)
- Manage Channels (only needed so the bot can create `#kaleia-modlog` and `#suggestions`; skip it by creating those channels yourself. If you do, give Kaleia **View Channel, Send Messages, Embed Links, Attach Files, Create Public Threads, Send Messages in Threads,** and **Manage Threads** there)

Giving the bot **Administrator** covers all of these.

### 4. Run it

```bash
node index.js
```

On startup you should see the bot log in and a message like `✅ Registered 56 slash commands.` (that count includes the 4 right-click actions).

---

## Deploying to Railway

Kaleia is a long-running process holding a WebSocket connection to Discord, so she needs a host that stays on 24/7.

1. Push this repo to GitHub and create a Railway project from it. Railway redeploys on every push to the connected branch.
2. In the service's **Variables** tab, add `DISCORD_TOKEN` and `GEMINI_API_KEY` (plus `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` if you want Twitch feeds, and the `FAMILY_…` variables for the family site bridge).
3. **Attach a volume** so data survives redeploys: right-click the project canvas → **Volume** → connect it to the bot service → mount path `/data`. Railway then provides `RAILWAY_VOLUME_MOUNT_PATH` automatically, and the bot saves its data there.
4. In the service **Settings**, leave **Serverless off** (a sleeping service drops the Discord connection) and leave **Healthcheck Path empty** (the bot doesn't run a web server).
5. Railway uses Node 22 or newer automatically, because `package.json` sets `"engines": { "node": ">=22" }`.

Check the deploy logs for the login message and `Registered 56 slash commands`.

---

## Configuration

Settings are constants at the top of each feature's file in `src/`:

| Setting | File | Default | What it controls |
| --- | --- | --- | --- |
| `GEMINI_MODEL` | `ai.js` | `gemini-3.8-flash` | Which Gemini model answers questions and writes summaries. |
| `KALEIA_SYSTEM_PROMPT` | `ai.js` | friendly, concise | Kaleia's personality and length limit. |
| `SEARCH_BY_DEFAULT` | `ai.js` | `false` | `true` runs Google Search on every question. Search is billed per search the model runs, so it's opt-in by default. |
| `ASK_COOLDOWN_MS` | `ai.js` | `5000` | Time between AI questions per person. |
| `MAX_HISTORY_MESSAGES` / `HISTORY_TTL_MS` | `ai.js` | `10` / 30 min | How much conversation Kaleia remembers and for how long. |
| `ASK_IN_THREADS` | `answers.js` | `true` | Questions open a thread in the answers channel. `false` answers in the same channel instead. |
| `ANSWER_THREAD_IDLE_CLOSE_MINUTES` / `ANSWER_THREAD_IDLE_WARN_MINUTES` | `answers.js` | `120` / `15` | Close a question thread after this many quiet minutes (`0` = never), and how early to warn first (`0` = no warning). |
| `ANSWERS_CHANNEL_NAME` / `ANSWER_THREAD_ARCHIVE_MINUTES` | `answers.js` | `kaleia-answers` / 1440 | Where answer threads go (created if missing) and when idle threads auto-archive. |
| `ASK_KALEIA_PRIVATE` | `askKaleia.js` | `true` | Right-click answers are only visible to the person who clicked. |
| `DEFAULT_WEATHER_LOCATIONS` / `WEATHER_TIMEOUT_MS` | `weather.js` | a list of cities / 10 s | Cities shown by `/weather` with no location, and how long to wait for the weather service. |
| `TRIVIA_DIFFICULTIES` | `games/trivia.js` | 25 / 40 / 75 coins | Reward and time limit for each trivia difficulty. |
| `TRIVIA_RANDOM_TOPICS` | `games/trivia.js` | 14 topics | Topics picked when nobody names one. |
| `TRIVIA_QUESTIONS` | `games/trivia.js` | 12 questions | Backup questions used only if Gemini is unavailable. |
| `SLOTS_JACKPOT_MULTIPLIER` | `games/slots.js` | `10` | Three-of-a-kind payout (as profit). |
| `DAILY_*`, `STREAK_*` | `economy.js` | see [Daily streaks](#-economy) | Daily reward and streak bonuses. |
| `WORK_COOLDOWN_MS` / `WORK_MIN_REWARD` / `WORK_MAX_REWARD` | `economy.js` | 1 hour / 50 / 150 | `/work` cooldown and pay range. |
| `WORK_JOBS` | `economy.js` | 10 jobs | The random job messages for `/work`. |
| `WEEKLY_COOLDOWN_MS` / `WEEKLY_REWARD` | `economy.js` | 7 days / 750 | `/weekly` cooldown and reward. |
| `MOD_LOG_CHANNEL_NAME` | `moderation.js` | `kaleia-modlog` | Where mod actions and support tickets go. |
| `WARN_AUTO_TIMEOUT_EVERY` / `WARN_AUTO_TIMEOUT_MS` | `moderation.js` | `3` / 1 hour | Every Nth warning auto-times out the member (`0` = off). |
| `TICKET_COOLDOWN_MS` / `TICKET_FOLLOWUP_COOLDOWN_MS` | `tickets.js` | 60 s / 3 s | Time between opening new tickets, and between messages in an open ticket. |
| `TICKET_MAX_FILES` / `TICKET_MAX_FILE_BYTES` | `tickets.js` | 5 / 8 MB | How many attachments per message get copied into a ticket, and the size limit for copying. |
| `TICKET_AUTO_ARCHIVE_MIN` | `tickets.js` | 1 week | How long a quiet ticket thread stays visible before hiding itself. |
| `TICKET_DM_TRANSCRIPT` / `TRANSCRIPT_MAX_MESSAGES` | `tickets.js` | `true` / 2000 | Send the member their transcript when a ticket closes, and how many messages a transcript reads. |
| `STAFF_ROLE_NAMES` | `staff.js` | `{DnS}SysAdmin`, `{DnS}Admin` | Who counts as staff (see [Staff roles](#-staff-roles)). |
| `PING_STAFF_ON_NEW_TICKET` | `staff.js` | `true` | Ping the staff roles when a new ticket comes in. |
| `SUGGESTIONS_CHANNEL_NAME` | `suggestions.js` | `suggestions` | Where suggestions are posted (created if missing). |
| `SUGGESTION_COOLDOWN_MS` / `SUGGESTION_MIN_LENGTH` / `SUGGESTION_MAX_LENGTH` | `suggestions.js` | 5 min / 10 / 1000 | Suggestion limits. |
| `SUGGESTION_THREADS` | `suggestions.js` | `true` | Open a discussion thread on every suggestion. |
| `SUGGESTION_LOG_VOTES` | `suggestions.js` | `true` | Log every vote (who, 👍 / 👎, new totals) in the mod log. |
| `SUGGESTION_NOTIFY_AUTHOR` / `SUGGESTION_NOTIFY_NAMES` | `suggestions.js` | `true` / `true` | DM the author about new votes, and name the voters in that DM (`false` = only how many). |
| `SUGGESTION_NOTIFY_DELAY_MS` | `suggestions.js` | 1 min | How long votes are collected before the author's one combined DM (`0` = a DM per vote). |
| `SUGGESTION_VOTE_COOLDOWN_MS` | `suggestions.js` | 3 s | Time between vote clicks per person on the same suggestion. |
| `MAX_ROLE_BUTTONS` / `DANGEROUS_PERMISSIONS` | `roles.js` | 25 / staff permissions | Role-picker size limit, and which permissions block a role from being a button role. |
| `WELCOME_CHANNEL_NAME` | `welcome.js` | `welcome` | Where new members are welcomed when their DMs are closed (falls back to the system channel). |
| `BIRTHDAY_CHANNEL_NAME` | `birthdays.js` | `birthdays` | Where birthdays are announced (falls back to the system channel). |
| `BIRTHDAY_TIMEZONE` / `BIRTHDAY_ANNOUNCE_HOUR` | `birthdays.js` | `America/Chicago` / `9` | When birthdays are announced. |
| `BIRTHDAY_COINS` | `birthdays.js` | `500` | Birthday bonus, paid once per year. |
| `MAX_REMINDERS_PER_USER`, `MIN_REMINDER_MS`, `MAX_REMINDER_MS` | `reminders.js` | 10 / 30 s / 90 d | Reminder limits. |
| `AUTO_JOIN_NEW_THREADS` | `threads.js` | `true` | Kaleia joins new threads automatically. |
| `MENTION_LIMIT` / `MENTION_TIMEOUT_SECONDS` | `automod.js` | `5` / 10 min | Mentions allowed in one message, and the timeout for going over. |
| `DUPLICATE_LIMIT` / `DUPLICATE_WINDOW_MS`, `FLOOD_LIMIT` / `FLOOD_WINDOW_MS` | `automod.js` | 5 in 60 s, 8 in 5 s | What the spam check counts as spam. |
| `SPAM_TIMEOUT_MS` | `automod.js` | 10 min | Timeout for spamming. |
| `RAID_JOIN_LIMIT` / `RAID_WINDOW_MS` / `RAID_ALERT_COOLDOWN_MS` | `automod.js` | 10 in 60 s / 10 min | What counts as a raid, and the gap between alerts. |
| `SCAM_PHRASES` | `automod.js` | a short list | Phrases the invite & scam rule blocks. |
| `SCHEDULE_TIMEZONE` | `scheduler.js` | `America/Chicago` | The timezone for `/schedule` times. |
| `SCHEDULE_LATE_GRACE_MS` / `MAX_SCHEDULES_PER_SERVER` | `scheduler.js` | 1 hour / 50 | How late a post can still go out after downtime, and the schedule limit. |
| `SCHEDULED_TRIVIA_MINUTES` / `SCHEDULED_TRIVIA_REWARD_MULTIPLIER` | `autoContent.js` | `60` / `2` | How long scheduled trivia stays open and its coin bonus. |
| `RECAP_MAX_CHANNELS` / `RECAP_MAX_MESSAGES_PER_CHANNEL` | `autoContent.js` | `15` / `300` | How much a recap reads. |
| `YOUTUBE_CHECK_MS` / `TWITCH_CHECK_MS` | `feeds.js` | 10 min / 2 min | How often feeds are checked. |
| `DEFAULT_TEMPLATES` / `MAX_FEEDS_PER_SERVER` | `feeds.js` | see file / 25 | The default announcements, and the feed limit. |
| `AUTORESPONDER_COOLDOWN_MS` / `MAX_AUTORESPONDERS_PER_SERVER` | `autoResponders.js` | 30 s / 50 | Time between replies from one auto-responder per channel, and the limit. |
| `ANNOUNCE_COOLDOWN_MS` | `online.js` | 30 min | The least time between online announcements in one server. |
| `TRIVIA_REWARDS` / `TRIVIA_PER_DAY` / `TRIVIA_AI_PER_DAY` | `siteArcade.js` | 10, 15, 25 coins / 50 / 400 | Arcade trivia on the family site: what a right answer pays, questions per person a day, and how many Gemini writes a day for everyone together. |
| `MIN_MEMORY_MB` / `LONG_SIDE` | `videoHelper.js` | `900` / `1920` | How much memory the service needs before it converts videos, and the size of the copies. |

**Making it your own.** A few strings mention the original owner and are worth changing: the system prompt, the support-ticket messages, the `/weather` help text, and the `/help` embed footer. Search the `src/` folder for `TriLiCiT` (for example `grep -rn TriLiCiT src/`).

---

## Project layout

`index.js` only starts the bot. Each feature lives in its own file under `src/`:

```text
index.js                 startup: loads .env, error handlers, ready event, login
src/
├── client.js            the Discord client (intents, safe default mentions), shared by every file
├── storage.js           data folder, safe JSON read/write, userData (XP, levels, coins)
├── utils.js             small helpers: message splitting, cooldowns, durations
├── ai.js                Gemini settings, image input, conversation memory, askGemini()
├── answers.js           answer threads in #kaleia-answers (+ follow-ups)
├── askKaleia.js         right-click Explain / Fact-check / Translate / Ask
├── economy.js           daily + streaks, /work, /weekly, /gift, rank card
├── birthdays.js         birthdays and the daily announcement
├── reminders.js         reminders
├── summaries.js         /summarize
├── threads.js           /thread
├── moderation.js        mod log, warnings, timeouts, kicks, bans, /say
├── staff.js             staff roles: who's staff, staff pings
├── tickets.js           DM support tickets (threads, claim/close, transcripts, blocks)
├── suggestions.js       /suggest with vote buttons + staff review
├── roles.js             button role pickers
├── weather.js           weather from wttr.in
├── automod.js           /automod: Discord AutoMod rules, spam check, raid alerts
├── scheduler.js         /schedule: times, repeats, and the posting loop
├── autoContent.js       what scheduled posts say: leaderboard, trivia, recap, weather
├── feeds.js             /feed: YouTube and Twitch announcements
├── autoResponders.js    /autoresponder: replies to trigger words
├── online.js            /online: the hello (with a ping) when Kaleia comes online
├── familySite.js        family site bridge: posts from trilicit.live, and alerts if the site goes down
├── siteBridge.js        Kaleia in the family site's chat and feed: answers, games, Discord mirror, front-page bubble
├── siteArcade.js        the games on the family site's Arcade page
├── siteCalendar.js      the family calendar, for her answers on the site
├── videoHelper.js       copies of the family site's iPhone videos that play everywhere (ffmpeg)
├── help.js              the /help embed
├── welcome.js           welcome DM for new members (or #welcome if DMs are closed)
├── games/               blackjack.js, slots.js, trivia.js, guess.js
└── commands/
    ├── definitions.js   every slash command and right-click action Discord shows
    ├── slash.js         slash command handlers + the interactionCreate listener
    └── prefix.js        ! commands, DM handling, passive XP (the messageCreate listener)
```

**Adding a command:** put the logic in the feature's file (or a new one in `src/`), add the definition to `commands/definitions.js`, and add a handler with the same name to `slashHandlers` in `commands/slash.js`. For a `!` version, add an `if (command === '!name')` block in `commands/prefix.js`.

---

## Data storage

| File | Contents | Location |
| --- | --- | --- |
| `userData.json` | XP, levels, coin balances, daily-claim times, and streaks | Railway volume (or the project folder, next to `index.js`, locally) |
| `reminders.json` | Pending reminders | Same folder as above |
| `threads.json` | Who asked Kaleia to create each thread | Same folder as above |
| `answers.json` | Which threads are answer threads, who asked, the question, last activity (for the idle timer), and who closed them | Same folder as above |
| `warnings.json` | Moderation warnings, per server | Same folder as above |
| `birthdays.json` | Saved birthdays and the last announcement date | Same folder as above |
| `tickets.json` | Open support tickets (thread, card, who claimed it) and members blocked from tickets | Same folder as above |
| `suggestions.json` | Every suggestion, its votes, and its status | Same folder as above |
| `automod.json` | AutoMod settings, blocked words, and the IDs of Kaleia's AutoMod rules, per server | Same folder as above |
| `schedules.json` | Scheduled posts and when each one posts next | Same folder as above |
| `feeds.json` | YouTube and Twitch feeds, and which videos and streams were already announced | Same folder as above |
| `autoresponders.json` | Auto-responders and how often each fired | Same folder as above |
| `online.json` | The online announcement's channel, ping, message, and when it last posted, per server | Same folder as above |
| `familysite.json` | The family site bridge: the last item posted and whether the site is down | Same folder as above |
| `sitechat.json` | Kaleia on the family site: her place in the chat, answer threads, linked accounts, and the coins of people who aren't on Discord | Same folder as above |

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
answers.json
warnings.json
birthdays.json
tickets.json
suggestions.json
automod.json
schedules.json
feeds.json
autoresponders.json
online.json
familysite.json
```

These files change constantly while the bot runs, so keep them out of git. Otherwise `git pull` can conflict or overwrite live data. Consider backing up `userData.json` occasionally, since it holds your whole economy.

---

## Known limitations

- **The shop is display-only.** `/shop` lists items and prices but there's no `/buy` command yet.
- **Blackjack is a single hand, no splits or insurance.** Your bet is held while you play, so if the bot restarts in the middle of a hand, that bet is lost.
- **Gemini memory is temporary.** It resets on restart or redeploy and after 30 idle minutes. Images aren't remembered, only a note that one was attached.
- **Support tickets** go to the first server the bot is in, so they're designed for a single-server bot. Attachments over 8 MB are only linked, and those DM links expire after a while, so download anything important. Birthdays are also saved once per person (for the server where they set it).
- **Ticket staff replies go through `/reply` or `!reply`.** Typing normally in a ticket thread is staff-only chat and isn't sent to the member.
- **Transcripts** read the last 2000 messages of a ticket. Tickets opened before the Claim/Close update don't have buttons, but `/ticket close` still works on them.
- **Birthdays need the bot online at announcement time.** If the bot is down for the whole day, that day's announcement is skipped. If it comes back later the same day, it announces then.
- **Scheduled trivia lives in memory.** If the bot restarts during the 60-minute round, that round ends without a winner.
- **Feeds poll.** YouTube announcements can take up to 10 minutes (plus YouTube's own delay), and Twitch up to 2 minutes. Twitch feeds pause while `TWITCH_CLIENT_ID` / `TWITCH_CLIENT_SECRET` are missing.
- **Recaps** read up to 300 messages from each of the 15 busiest channels, so a very busy week is recapped from its most recent part.
- **Trivia and right-click actions use Gemini,** so each round or click is one API request. Cooldowns keep that in check.
- **Google Search grounding:** Google's terms for grounding include displaying Search Suggestions, a widget a Discord bot can't render. The bot shows the searches and source links instead. Review Google's current terms if you use search beyond a personal server.
- **Privacy:** `/summarize`, scheduled recaps, and AI questions send message text to Google's Gemini API. Avoid using them in private channels.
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
