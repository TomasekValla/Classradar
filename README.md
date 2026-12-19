# Classradar

Tests, homework and the timetable of a school class in one calm place. Made for students who would rather not install anything and for teachers who may never log in.

![Closed beta](https://img.shields.io/badge/status-closed%20beta-2547B5?style=flat-square) [![Vibecoded with Claude](https://img.shields.io/badge/vibecoded%20with-Claude-D97757?style=flat-square)](https://claude.ai)

## Status: closed beta

Classradar is about to start a closed pilot with one school class. It is still changing, and the hosted pilot is not open for sign-ups. You are welcome to read the code, run your own copy and report problems in the issues.

## Disclaimer

Classradar is a hobby project, made in free time, for fun and largely with the help of AI. It has not had any independent security audit and may contain bugs, including security bugs. It is not an official app of any school and is not affiliated with any school, school information system or other project.

It is provided as is, without any warranty (see sections 15 and 16 of the [licence](LICENSE)). Whoever runs a copy is responsible for it and for the personal data in it. Every account has to accept a notice saying this before using the app (own risk; 18 or older, or a legal guardian agrees), and the app has its own terms and privacy pages. Use a password you use nowhere else.

## What it does

- **What is coming up**: one list of tests, homework, presentations and make-up sessions, sorted by day, with a strip of the next five school days.
- **Adding takes seconds**: pick the type and the subject, the app offers the next lessons from the timetable. Duplicates get a gentle "is it the same one?".
- **The class keeps it right together**: everyone can confirm or dispute an entry. Too many "no" votes mark it as disputed for the class admin. Every change is in the history, the latest change can be undone, and deleted entries can be brought back.
- **Groups**: ANJ1, ANJ2, FRJ... everyone ticks their own and sees only what concerns them.
- **Timetable** with odd/even weeks, several groups in one slot, holidays, and notes about oral examinations (volunteers, "no examining today").
- **Recurring tests** that skip holidays, and "maybe a test" tips for teachers who test unannounced but regularly.
- **Teachers** see the classes that allow them, can add and confirm tests. Hidden entries and tips stay hidden from them in the app.
- **Reminders** the evening before: a private calendar link (Google, Apple, Outlook) and browser notifications.
- **Send to WhatsApp** button with a ready message. No bot.
- **E-mail** (optional, plain SMTP): confirming the address at registration, "forgot password" and password links from admins.
- Phone, tablet and PC layouts, light and dark mode.

## Roles

| Role | Can |
|---|---|
| Student | See and add entries in their class, vote, tick groups |
| Class admin / deputy | Approve classmates, groups, subjects, timetable, password links. The class admin alone allows teachers to see the class |
| Teacher | Dashboard of allowed classes, add tests in any class, confirm tests they can see |
| School admin | Classes, class admins, teacher and student accounts (switch off, password links), holidays, lesson times. Does not see class entries |
| Owner | Everything a school admin can, plus naming school admins |

## Install

One Docker container, one database file, one config file. See [INSTALLATION.md](INSTALLATION.md) and [UPDATING.md](UPDATING.md).

## Tech

Node.js 24 with no npm dependencies (built-in HTTP server, `node:sqlite`, scrypt), plain HTML, CSS and JavaScript in the browser. No build step, no tracking, nothing loaded from other servers.

## Licence

AGPL-3.0-or-later with an additional term that the author attribution in the app footer must be kept. See [LICENSE](LICENSE).

Made by [TomasekValla](https://tomasekvalla.cz) with Claude Code.
