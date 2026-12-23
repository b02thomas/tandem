# Privacy

Effective date: 10 November 2026

Tandem is an open-source desktop app, built from Jarvis (by EricTechPro), a modified version of Roamies by Ken Kai. This page says, in plain words, what
data Tandem handles and where it goes.

## The short version

- The developer runs no servers and collects nothing from you.
- There is no analytics or telemetry.
- Data leaves your computer only to services you choose to use, listed below.

## What leaves your computer, and where it goes

**Connected Apps (Outlook, Gmail, Calendar, Drive via Composio BYOK)** use your own Composio API key stored in
your macOS Keychain (`Settings → Connected Apps`). You may connect multiple accounts per service (`allow_multiple`).
Composio holds the OAuth tokens for the accounts you link. Tandem sends a random local installation ID, the connected
account ID, and allowlisted read/write actions (`composio-slugs.json`). Mail previews, thread bodies, and calendar
events are cached locally in `~/Tandem/Data/tandem.db`. Every external send, invite, create, or share action requires
your explicit click on an Approval-Card and a single-use grant token — nothing is sent automatically. Local Apple
Calendar and Second Brain file search stay 100% on your Mac (`sources/` is always read-only).

The morning briefing in the style "with assessment" sends your chat model today's events, tasks, open cards, open loops
and training figures, and the senders and subjects of unread mail. With "facts only" no model takes part in making it. In
both styles the finished briefing is part of what Tandem's main agent and the voice know on that day.

**The AI provider you sign in to** (Anthropic via Claude Code, OpenAI/ChatGPT, or a provider you add with an API
key) receives:

- your messages and the conversation so far
- a "live state" block: the date and time, your time zone, the name or title of the app and window in front,
  and the facts and commitments Tandem has saved in memory
- screenshots or window text, when Tandem looks at your screen to answer
- the text of new personal mail (up to 6,000 characters, plus parts of earlier messages you have not answered), your
  `owner.md`, your style notes and, for mail about a project, that project's context, when Tandem drafts a reply.
  Newsletters and other automated mail are left out. This runs on its own for connected mail accounts; you can turn it
  off in the Inbox settings

**Fish Audio** or **Google** (Gemini), whichever you pick as the voice, receives the text of each reply to speak it, only if spoken replies are on. It uses your own key for that service (for Gemini, the Gemini key you added for the AI is used unless you save a separate one for the voice).

**GitHub** is used to download a skill when you ask Tandem to install one
(the link you gave, or the page it found for it).

**Hugging Face** is used once, on Windows and Linux, to download the speech model.

**Wikipedia** is used to fetch photos for photo cards, and websites' `favicon.ico` is fetched for source cards.

**Websites** that you or the agent open or fetch (for example with its `web_fetch` tool) receive the usual
request a browser would send. For the newspaper in Updates, Tandem reads the feeds you set up, opens the chosen
articles and loads their photos from the publishers' websites. If you turn on "Kurz gesagt", the text of the main
stories also goes to your chat model, which writes the summary.

**Search engines**: when the agent searches the web (its `web_search` tool) on a model from Anthropic, Anthropic
runs the search. On other providers, or when that search fails, the search words go to DuckDuckGo and, if it
doesn't answer, to Brave, Bing or Google.

**Connected apps and services (MCP servers)**: only the ones you ask Tandem to connect, and only after you say yes.
When the agent uses one, it receives what that call needs (for example the text of an issue to create, or the
words to search for), plus any key you gave it. A remote server is run by that service; one that runs on your
computer can reach the internet like any program. Tandem itself never sends your conversation, memory or files
to them on its own.

Each provider's own privacy policy applies to what is sent to it.

## Speech, microphone and screen

- **macOS:** speech is turned into text on your Mac by Apple's on-device recognizer. On Macs where on-device
  recognition isn't available, Apple's recognizer may use Apple's servers, under Apple's terms.
- **Windows and Linux:** speech is turned into text on your computer (Parakeet).
- The microphone is used only while you hold the talk keys (or, on Linux with Wayland, from your talk shortcut
  until you press it again or pause).
- **Wake word (macOS, off by default):** when you turn it on, the microphone stays open so Tandem can hear
  "Hey Tandem", and macOS shows its microphone dot the whole time. That audio is turned into text only on your Mac
  (it never starts on a Mac that would need Apple's servers). Nothing is kept or sent anywhere until you say the phrase;
  the log notes only when it heard speech and how close that came to the phrase, never what was said.
- **Memory sync (off by default):** if you choose a sync folder, Tandem writes your reminders, commitments and
  remembered facts to `Jarvis Sync/<random id>.json` in it, so your other computer can read them. Everything in that
  folder is encrypted (AES-256-GCM) with a key made from a passphrase you type on each computer; the key is kept in
  your Keychain (macOS), with DPAPI (Windows) or in your keyring (Linux), and the passphrase itself isn't stored. Your
  sync service sees only encrypted files and random file names. Conversations, sign-ins and keys are never written
  there. Stop syncing in the panel to remove the key from this computer; the folder copy stays until you delete it.
- The screen is captured only when Tandem answers something about your screen, or when you mark an area. On Linux
  with Wayland it's taken through your desktop's screenshot portal; the copy the portal saves is deleted right away.

## What's stored on your computer

Everything lives in one **Tandem** folder in your home folder (`~/Tandem`, on Windows `%USERPROFILE%\Tandem`)
and stays on your computer:

| File or folder           | What's in it                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------- |
| `Data/settings.json`     | your settings                                                                       |
| `Data/memory.json`       | facts Tandem learned and your commitments                                          |
| `Data/sessions/`         | conversations (the newest 60 are kept)                                              |
| `Data/logs/`             | activity logs: tool names, timings, errors and short snippets of tool results (such as a line of window or page text); text you type into apps or files is reduced to its length; kept 7 days. The app's own logs (`sidekick.log`, `sidekick-voice.log`, `sidekick-guide.log`) are here too |
| `Data/usage.jsonl`       | token counts and timings only, never content                                       |
| `Data/jobs.json`         | your scheduled jobs (never synced to another computer)                             |
| `Data/mcp.json`          | your connections; their keys and tokens are kept with your other keys, not here   |
| `Data/models/`           | the speech model, on Linux (on Windows it's in `%LOCALAPPDATA%\Tandem\models`)    |
| `Skills/`                | the skills Tandem learned or you installed, one folder each with its `SKILL.md`   |
| `Agents/`                | what background agents made                                                         |

Your AI sign-ins are in `~/.gg/auth.json` (on Windows, `%USERPROFILE%\.gg\auth.json`), shared with GG Coder.

Older versions of Jarvis kept their data in `~/.gg/sidekick` and `~/.gg/sidekick.json`. The first launch after
updating copies it into `~/Tandem/Data` and leaves the old copy where it was, with a `MOVED.txt` note. You can
delete the old copy once you're happy everything came across. A folder from before the rename (`~/Jarvis`, or the
older `~/Roamies`) is renamed to `~/Tandem` on the first launch; if both exist, `~/Jarvis` is used and `~/Roamies` is
left alone.

**Save Diagnostics** (the panel's General page under Help, or the tray icon's menu) writes one `tandem-diagnostics-….log` file to
your Downloads folder, only when you ask. It holds the logs above, your system and screen details, your microphones and
permission states, and your settings. Keys, tokens, email addresses, names, your home folder and user name are removed
first. Nothing is uploaded: it stays on your computer unless you choose to send it (for example by attaching it to a
GitHub issue).

Your Fish Audio key, your Gemini voice key and the keys for your connections are kept in the macOS Keychain, encrypted with DPAPI on Windows, or in your desktop's keyring
(through the Secret Service) on Linux.

You can see what Tandem remembers on the panel's **Memory** page, and remove it with **Forget** or
**Forget Everything**. Learned skills, connections and scheduled jobs are on the **Abilities** page, under its
**Skills**, **Connections** and **Routines** tabs, each with **Remove**.

## Deleting everything

Follow the [Uninstall](README.md#uninstall) steps in the README.

## Children

Tandem isn't made for children under 13 (or the minimum age in their country), and it doesn't ask about age.
Parents should supervise any use by children.

## Changes

Changes to this notice are made in this file on GitHub, so its history shows what changed and when.

## Questions

[Open an issue](https://github.com/b02thomas/tandem/issues).
