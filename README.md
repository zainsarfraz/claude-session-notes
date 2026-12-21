# Session notes

A short notepad for each Claude Code session, written for you rather than for the agent.

When you work on a long task, it is easy to lose track of where it stands. Session notes keeps a few plain lines up to date as you work: where you are now, what is next, what was decided and why, and what is still open. You read it at a glance instead of asking Claude to remind you.

## How it works

- One line sits above the message box in every session. It is off until you press **Turn on**. Once on, it shows where you are and what is next; click it to see every note.
- Once on, a note-taker reads each finished turn and updates the notepad. It writes in short, plain words and skips routine steps.
- Next steps and open questions are ticked off when the conversation shows they are done.
- Turn notes on partway through a session and the notepad is built from what is already known: the conversation, plus any logbook, pull request or Lark doc the conversation links.
- Notes are saved on your computer in `~/.claude/session-notes/<session id>.json`, beside a small `debug.log` of when updates ran.

## What is sent to Claude

To write the notes, the mod sends Claude the recent conversation, through the account your session already uses. When you turn notes on partway, it also sends the text of the logbook, pull request and Lark links it finds (see Optional sources). It sends nothing to any other service, and nothing at all while notes are off.

## What it tracks

| Note | Holds |
|---|---|
| Now | One line, rewritten each time: where the work stands |
| Next | Next steps, ticked off when done |
| Reviewer asks | What a reviewer asked, in simple words, with why |
| Decided | Decisions, with why |
| To decide | Open decisions, with the current lean |
| Sure / Not sure | What is settled and what is not |
| Numbers | Key numbers, before and after |
| In scope / Out of scope | What the task covers and leaves out |
| Tried, didn't work | Dead ends, with why |
| Answers | Your questions about the task and their short answers |

Terms and requirements are noted only when they come up. You can add your own notes too.

## Controls

- `/notes` opens all your notes. `/notes on` and `/notes off` switch notes for this session.
- `/notes catch-up` writes a three-line summary for when you come back from a break.
- `/notes tidy`, or **Tidy** in the pane, rewrites the notes shorter: related notes merged, finished ones dropped. It also runs by itself when the notes pass 15. Your own and pinned notes are kept as they are.
- `/notes undo` reverts the last automatic update.
- In the pane, select a note to edit, pin, tick off or delete it. A note you edit becomes yours, and the note-taker leaves it alone.

## Optional sources

When you turn notes on partway, these are read if they are available, and skipped quietly if not:

- **Logbook**: a `logbooks/*.md` file the conversation mentions.
- **Pull request**: a GitHub PR link in the conversation, or the PR for the current branch, read with `gh`.
- **Lark**: Lark doc and record links in the conversation, read with `lark-cli`.

## Install

Needs Claude Code 2.1.335 or newer.

In a terminal session:

```
/plugin install session-notes --marketplace zainsarfraz/claude-session-notes
```

Or from a shell:

```
claude plugin install session-notes --marketplace zainsarfraz/claude-session-notes
```

In the desktop app, click + next to the prompt box, then Plugins, then Add marketplace with `zainsarfraz/claude-session-notes`, then Add plugin.

## Cost

One Sonnet call after each turn, only in sessions where notes are on. Turning notes on partway makes one larger call to read the history.
