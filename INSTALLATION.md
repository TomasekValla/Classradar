# Installing Classradar

Classradar runs as **one Docker container** with **one database file** and **one config file**. One installation serves one school. It does not phone home, has no analytics and needs no outside services. What can leave the server, and only when a person chooses it, is listed under [Privacy](#privacy-in-plain-words).

Time needed: about 20 minutes on a fresh Linux server.

## What you need

- A Linux server (any small VPS or a school server, 1 CPU and 512 MB RAM is plenty). Ubuntu 24.04 is the tested choice.
- A domain or subdomain for the app, for example `classradar.myschool.cz`.
- HTTPS in front of the app (step 4). Browsers need HTTPS for logins to be safe and for notifications to work.

## 1. Install Docker

If `docker --version` and `docker compose version` already work, skip this.

On Ubuntu 24.04:

```bash
sudo apt update
sudo apt install -y docker.io docker-compose-v2 git
sudo usermod -aG docker $USER
```

On Debian and other systems, install Docker Engine with the Compose plugin from Docker's own guide (docs.docker.com/engine/install). The old separate `docker-compose` (version 1) is not supported.

Log out and back in, so your user may use Docker without `sudo`.

## 2. Get Classradar

```bash
cd /opt
sudo git clone https://github.com/TomasekValla/Classradar.git
sudo chown -R $USER:$USER classradar
cd classradar
```

No git? Download the release ZIP from GitHub, unpack it to `/opt/classradar` and continue.

## 3. Run the installer

```bash
bash classradar.sh install
```

It asks for:

1. **The public address**, starting with `https://`, for example `https://classradar.myschool.cz`. Links in notifications and calendar feeds use it.
2. **School name** (optional).
3. **Allowed e-mail domain** (optional). If you fill in `myschool.cz`, students can only register with `@myschool.cz` addresses. The class admin still approves everyone by hand; the e-mail alone proves nothing (nobody checks that the address works).
4. **What stands in front of the app**: Cloudflare Tunnel, or nginx/Caddy on this server. The app limits logins per visitor and has to know where the visitor's address comes from (see step 4). Answer truthfully; a wrong answer weakens those limits.
5. **Classes** to create, e.g. `1.A,2.A,3.A,4.A,1.B,2.B`. You can add more later in the app.
6. **Your e-mail and name.** This creates the first account with full rights and prints a one-time link, valid for 72 hours. **Keep the link: it starts working once HTTPS is in place (step 4).** Lost or expired? `bash classradar.sh admin reset-link --email you@school.cz` prints a new one.

If the installer says the app did not start, run `bash classradar.sh logs`, fix the cause and run `bash classradar.sh install` again. It keeps what it already created.

What it creates, all inside the Classradar folder:

| Path | What it is |
|---|---|
| `config.json` | Your settings. Edit it and run `bash classradar.sh update --no-pull` to apply. |
| `.env` | Address and port on this server where the container listens (default `127.0.0.1:8080`). |
| `data/classradar.db` | The database. Everything lives here. |
| `data/vapid.json` | The key for push notifications. Keep it with the database. |
| `backups/` | Copies of the database: one every night (the newest `backupKeep`, 14 by default), plus manual and before-update copies (the newest 10, each deleted after `backupKeep` days). Copy anything you want to keep longer off the server. |

`data/` and `backups/` belong to user id 1000 (the user the app runs as inside the container) and nobody else can read them. If your own user has another id (`id -u`), use `sudo` to look into them (`sudo ls backups/`).

### config.json options

| Key | Default | Meaning |
|---|---|---|
| `publicUrl` | (required) | Address people open in the browser. With `https://` the login cookies work only over HTTPS and browsers are told to always use HTTPS (HSTS). |
| `schoolName` | `""` | Shown on the login page. The name inside the app is set in Škola > Nastavení. |
| `allowedEmailDomains` | `[]` | List of allowed domains for registration. Empty = any. Without `mail` this does not prove that a person owns the address: the class admin approval is the real gate (the admin sees the address and should know the person). With `mail`, a student confirms the address by a link before the class sees the request. |
| `mail` | none | Sending e-mail: address confirmation at registration, "Zapomněl jsi heslo?" and password or setup links made by admins. See [E-mail](#e-mail) below. Without it the app sends no e-mail and links are passed on by hand. |
| `clientIpHeader` | `"cf-connecting-ip"` | Header with the visitor's address, set by what stands in front: `"cf-connecting-ip"` for Cloudflare Tunnel, `"x-forwarded-for"` for nginx or Caddy. The installer writes it. |
| `trustedProxies` | private addresses | Only requests coming from these addresses may set that header. If the proxy runs on another machine, put its exact address here, e.g. `["192.168.1.10"]`. |
| `beta` | `false` | `"closed"` or `"open"` marks a pilot: a CLOSED/OPEN BETA badge beside the logo and a notice every account confirms once (again when the stage changes). |
| `hosting` | `"school"` | Where the data lives, as the privacy texts tell users: `"school"` (a school server) or `"private"` (someone's own server; the texts then say that its administrator, a third party, can technically reach the data, and that the app is not connected to any school). |
| `operator` | none | `{ "name": "...", "contact": "..." }`: who runs this copy and is responsible for the personal data, shown on the terms and privacy pages (`#/podminky`, `#/soukromi`). `contact` is an e-mail address or an `https://` page. Without it the pages say "the operator of this server". |
| `push` | `true` | `false` turns browser push notifications off completely. |
| `backupKeep` | `14` | How many nightly backups to keep (1 to 365). |
| `backupHour` | `3` | Hour (Prague time, 0 to 23) of the nightly backup. |
| `backupDir` | `"backups"` | `null` turns backups off. Not recommended: `update` then refuses to run without `--no-backup`. |
| `limits` | see below | Ceilings against floods. Leave them alone unless you hit one. |

The port and the address the container listens on are set in `.env`, not here. To change the public address later, edit `publicUrl` and run `bash classradar.sh update --no-pull`; everyone then has to add their calendar address again.

`limits` (all optional, shown with their defaults):

```json
"limits": {
  "registrationsPerHour": 60,
  "loginsPer10Min": 300,
  "loginFailsPer10Min": 60,
  "writesPerMinute": 90,
  "writesPerDay": 2500,
  "readsPerMinute": 600,
  "statsCacheSeconds": 20
}
```

### E-mail

Any mailbox that allows SMTP works (a mailbox on your own domain at a mail provider, a school mail server). Use a separate mailbox only for this, for example `noreply@yourdomain`, not a personal one.

```json
"mail": { "host": "smtp.example.cz", "port": 465, "user": "noreply@example.cz", "fromName": "Classradar", "provider": "Example Mail" }
```

- `port`: `465` (encrypted from the start) or `587` (STARTTLS). The password is never sent unencrypted, and the server's certificate must be valid.
- `from`: the sender address, if it differs from `user`. `provider` is named in the privacy texts ("e-mails leave through ...").
- The **password** goes into `.env` next to `docker-compose.yml`, never into `config.json`: `CLASSRADAR_SMTP_PASSWORD=...`. Then `bash classradar.sh update --no-pull`.
- Check it: `bash classradar.sh admin mail-test --to you@example.cz`. The server log also says at start whether e-mail is on.
- For good delivery the sending domain needs the provider's SPF and DKIM DNS records (the provider's setup guide lists them).

What changes with e-mail on:
- A self-registered **student** gets a confirmation link (valid 48 hours). Until it is opened, the class sees no request; the student can resend it or fix a typo in the address. Accounts never confirmed are removed after 7 days. Teachers, admins and accounts made on the server are never asked to confirm.
- **Forgotten password:** the login page offers it. The answer is the same whether the account exists or not; at most 3 e-mails per address per hour. The link is valid 2 hours.
- **Links made by admins** (password links, teacher setup) also go straight to the person's address; the admin still sees the link in case the e-mail does not arrive.

The first three count **per network address** (IPv6 by its /64 network). A school usually shares one public address, so a whole class registering in one lesson comes from the same place: if you introduce the app to several classes in the same hour, raise `registrationsPerHour` for that day. `loginFailsPer10Min` counts only wrong passwords.

The next three count **per account**: every change writes a history line, so they stop a script from filling the disk while staying far above what a person does by hand. A change of a whole series counts once per entry.

How wrong passwords are handled (not configurable): 8 wrong passwords per address and account in 10 minutes; 10 tries in 10 minutes when confirming with the current password. An account that gets more than 100 wrong passwords in an hour is **not locked**: further attempts on it are let through one per 15 seconds. A browser that has logged in to an account before is recognised by a signed cookie and is not slowed by other people's attempts, neither on that account nor on a shared school address.

## 4. HTTPS in front

The container listens only on `127.0.0.1:8080` by default, so nothing reaches it from outside until you put a web server or tunnel in front. **Only that proxy or tunnel may reach the port.** Do not open the port to the internet or to the school network: there is no HTTPS on it, and anything that can reach it directly could pretend to be any visitor address.

Pick one. Each needs the matching `clientIpHeader` in `config.json` (the installer asked; check it).

**Caddy** (simplest, gets the certificate by itself). `config.json`: `"clientIpHeader": "x-forwarded-for"`. Put this in `/etc/caddy/Caddyfile` and run `sudo systemctl reload caddy`:

```
classradar.myschool.cz {
    reverse_proxy 127.0.0.1:8080
}
```

**nginx** with a certificate you already have. `config.json`: `"clientIpHeader": "x-forwarded-for"`.

```nginx
server {
    listen 443 ssl;
    server_name classradar.myschool.cz;
    ssl_certificate     /path/fullchain.pem;
    ssl_certificate_key /path/privkey.pem;
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
    }
}
```

**Cloudflare Tunnel.** `config.json`: `"clientIpHeader": "cf-connecting-ip"`. Add a public hostname that points to `http://<address>:<port>` from `.env`. If `cloudflared` runs in Docker, set `CLASSRADAR_BIND` in `.env` to the Docker bridge address (usually `172.17.0.1`) and run `bash classradar.sh update --no-pull`.

Why the header matters: with the wrong one, either everybody looks like one visitor (one pupil's wrong passwords slow the whole school), or a visitor can choose their own "address" and the limits per address stop working. The header is believed only from the addresses in `trustedProxies`. Any other container on the same host can reach the port too, so keep the containers on that host trustworthy.

After changing `config.json` or `.env`: `bash classradar.sh update --no-pull`.

## 5. First steps in the app

1. Open the link from step 3 and set your password. You see the **Škola** (school) section.
2. **Škola > Nastavení školy**: check whether this week is odd or even (lichý/sudý), set the evening reminder hour and lesson times.
3. **Škola > Prázdniny**: Czech holidays for 2026/27 are pre-filled. Add your district's spring holidays, and next year's holidays when they are known.
4. **Škola > Lidé a role > Přidat vyučujícího**: add teachers. Each gets a one-time link to set a password. Send it any way you like (the app offers WhatsApp).
5. Ask one student per class to register. Approve them in **Škola > Třídy > Spravovat** and make them **class admin** (správce třídy) and a second one **deputy** (zástupce). From then on the class admin approves classmates, creates groups and fills in the timetable.

As the owner you see at the top of **Škola** when the last nightly backup was written, and a warning if backups stopped working.

## Who manages whom

| Role | Can | Created by |
|---|---|---|
| **Owner** (hlavní správce) | Everything a school admin can, plus naming and removing school admins | Only on the server: `admin create-owner` / `admin set-role` |
| **School admin** | Classes; class admins and deputies (can name, demote or remove them at any time, and remove anyone from a class; adding a new person to a class that has an admin needs that class admin's approval); teacher accounts; switching accounts off and logging them out; holidays, lesson times; password links for teachers and students. **Does not see class entries.** | The owner, in Škola > Lidé a role |
| **Teacher** | Sees the classes that allow them, adds tests to any class, confirms tests they can see | A school admin (Škola > Lidé a role > Přidat vyučujícího) |
| **Class admin / deputy** | Lets classmates in, groups, timetable, subject teachers. Password links: a class admin for members and deputies, a deputy for members. **Only the class admin** (not a deputy, not a school admin) decides which teachers see the class's entries | A school admin or the class admin |
| **Student** | Registers, the class admin lets them in | Themselves |

Rules the app enforces: nobody changes their own role or account here; nobody acts on someone of the same or a higher rank (inside a class: a deputy manages members, a class admin manages members and deputies, other class admins are handled by the school admin); teachers and school admins can never be class members.

**What a school admin could do, so give the role only to people you trust:** create a password link for a student and so log in as that student; replace a class admin with another member (who could then let a teacher see the class). Every such step is announced to the people concerned and written into the history, but the app does not prevent it. When a self-registered account gets more rights, it changes hands: its old password, sessions, votes and notes are dropped, what it wrote is detached from it, and only the new setup link opens it (so nobody can pre-register a teacher's address and keep anything).

**Škola > Lidé a role** lists every account with its roles and last login, with filters (owners, school admins, teachers, class admins, waiting, without password, disabled). **Škola > Historie správy** records every change of roles, accounts, classes and settings: who, whom, what, when. It cannot be edited from the app.

## Everyday admin commands

```bash
bash classradar.sh status                              # is it running? when was the last backup?
bash classradar.sh logs                                # live log (Ctrl+C to quit)
bash classradar.sh backup                              # backup now (never overwrites; expires like the others)
bash classradar.sh admin people                        # who has which role (--all: every account)
bash classradar.sh admin set-role --email x@y.cz --role owner   # the only way to add or hand over an owner
bash classradar.sh admin reset-link --email x@y.cz     # password link for anyone (also the owner)
bash classradar.sh admin delete-user --email x@y.cz --yes      # erase a person's personal data
bash classradar.sh admin add-classes --names "1.D,2.D" # more classes
bash classradar.sh admin help                          # all admin commands
```

A mistyped command or option changes nothing and says so. The last owner who can act cannot be demoted or erased.

## Trying the app with made-up people

On a **fresh installation with no real accounts**, this fills it with 16 classes, a few test accounts and a sample class 3.B:

```bash
bash classradar.sh admin seed-demo --print --with-owner
```

`--print` shows the generated passwords once. The accounts live on `@classradar.test`, a domain nobody can own. Never use your school's domain for the demo: the command refuses a domain that could be real, refuses when real accounts exist, and never takes over an account somebody else registered.

Before real use, create your own owner and remove the demo:

```bash
bash classradar.sh admin create-owner --email you@school.cz --name "Your Name"
bash classradar.sh admin wipe-demo          # lists what would be removed
bash classradar.sh admin wipe-demo --yes    # writes a backup, then removes exactly those accounts
```

`wipe-demo` removes the accounts `seed-demo` created (it keeps their list), their entries in the demo class and its sample timetable. Entries a demo teacher added to other classes stay for those classes.

## Privacy, in plain words

- **What is stored:** name (and earlier names after a rename), e-mail, password hash, class and group memberships, the entries people add, votes, sign-ups for make-up sessions and presentations, oral-examination notes, history of changes (entries and administration), notifications, push subscriptions, the private calendar address, login sessions (when created and last used), last login, the statistics choice and, with consent, today's usage time. **IP addresses are not stored** (the limits against floods keep them only in memory).
- **Cookies:** two, both necessary: the login session, and a "known device" marker that keeps other people's wrong passwords from locking you out. The browser also remembers the look (colours, dark mode), the last opened class and that the notice was read. Logging out removes the session and the marker from that browser, and stops notifications on it.
- **What is collected with consent:** after the first login, each account is asked once (and can change it in Nastavení). "Statistics" counts the minutes the app is open and in use, plus the operating system and browser family. The choice belongs to the account, not to the browser, so sharing a computer never passes it on. Per-person rows exist only for the current day and are rolled up the next night. **A day is counted only if at least 5 people with consent used the app that day, and a system or browser is named only if at least 5 of them used it that day**; anything smaller is dropped. The statistics page therefore never shows one person, and today's use appears only tomorrow.
- **Who sees what:** classmates see entries, votes and the class history. Allowed teachers see entries (not tips, not hidden ones) without the names of the students who wrote them; their own subjects are highlighted, the rest in grey. For a make-up session a teacher entered or confirmed, the teacher sees how many students come, never who. School admins see accounts and roles, not entries. Everyone sees the statistics totals; the school-wide totals leave out entries a class hides from teachers, so they cannot give away that such an entry exists.
- **The server operator** can read the database. "Hidden from teachers" means hidden **in the app**, and the app tells students so.
- **Password links:** school admins can create them for teachers and students; inside a class strictly downward (class admin for members and deputies, deputy for members), never for someone who is also in another class. For every link made in the app the account holder gets a notification; links made on the server (`admin reset-link`) are only recorded in the history. At most 6 links per account per hour.
- **Passwords** are stored as scrypt hashes (N=2^15, r=8, p=3, per OWASP). Nobody, including the operator, can read them. A password change or link cancels all other sessions.
- **Sessions** last at most 180 days and end after 60 days without use. Everyone can log out all devices in their account settings.
- **Backups** contain everything. They are written with owner-only permissions; keep the server and `backups/` private.
- **Leaving the server:**
  - Browser push notifications travel end-to-end encrypted through the browser vendor's push service (Google, Mozilla, Apple, Microsoft). Turn them off with `"push": false`.
  - **Calendar link:** if someone adds their private calendar address to Google, Apple or Outlook calendar, that provider downloads their upcoming entries every few hours and keeps a copy.
  - **Send to WhatsApp** passes the message text to WhatsApp.
  - **E-mail** (only with `mail` set): the mail provider receives the recipient's address and the text of the e-mails the app sends (confirmation, password links). The app tells people so.
  - Calendar and WhatsApp happen only when the person chooses it. Nothing else leaves: no fonts, scripts or images are loaded from other servers (the Figtree font is bundled, SIL Open Font License).
- **Your own data:** everyone can download their data (Nastavení > Soukromí > Stáhnout moje data, JSON) and delete their account there. The export contains what the app stores about the person; notification texts and history lines in it can name other people (who confirmed or changed what). Deleting needs the password and blocks the account at once: the person can only log in to cancel it (one click) or download their data. After 14 days the account is erased. **From the request on, other people no longer see the person's name**: entries, history, votes and notes show "Smazaný uživatel", the person leaves member lists, and notifications naming them are held back. Nothing is rewritten yet, so cancelling the request brings the name back. School management (Škola > Lidé a role) still lists the account, marked as waiting for deletion.
- **Deleting a person:** self-deletion after 14 days and `admin delete-user` remove name, e-mail, access, votes, sign-ups, notes and devices. The name is replaced in the person's own history lines (under every name the account ever had) and where someone else's line quotes them; other people's notifications about the person are removed. The app finds these by the person's id, never by searching texts for a name, so nobody else's lines are touched. Entries the person wrote stay for the class, without their name. What the app cannot clean is free text other people typed themselves (a note saying "ask Jan", a teacher's name typed into a timetable); the class admin can edit that by hand.
- **Backups and restores keep older data:** backups (nightly and tagged ones, including the one `delete-user` writes just before) still hold erased data until they expire after `backupKeep` days (14 by default). Restoring a backup brings back everybody who was erased after it was made: run `delete-user` for them again (see UPDATING.md).
- **Retention:** the school decides. A sensible rule is to run `delete-user` for graduates and to archive classes at the end of the school year.

Updating later: see [UPDATING.md](UPDATING.md).
