# Updating Classradar

An update keeps all data. The database upgrades itself on start, and a backup is written right before every update.

## The normal way

```bash
cd /opt/classradar
bash classradar.sh update
```

This does, in order:

1. Writes a backup to `backups/classradar-<date>-<time>-before-update.db`. This also works when the app is stopped or keeps crashing (the backup is then made by a one-off container). **If no backup can be written, the update stops and changes nothing.** To update without one anyway: `bash classradar.sh update --no-backup`.
2. Downloads the new version (`git pull`).
3. Rebuilds and restarts the container (a few seconds of downtime).
4. Checks that the app answers.

Users do not need to do anything. Open pages pick up the new version on the next reload.

## Without git

If you installed from a ZIP: unpack the new release over the old folder (your `config.json`, `.env`, `data/` and `backups/` are not in the ZIP and stay untouched), then:

```bash
bash classradar.sh update --no-pull
```

Use `--no-pull` also after you edit `config.json` or `.env`, to apply the change.

## Before a big update

Read the release notes on GitHub. Anything that needs your attention is listed at the top under **Before you update**.

## Updating a very old installation

If your installation is many versions behind (or was set up by hand), make your own copy first, so you do not depend on the old version's backup tool:

```bash
cd /opt/classradar
bash classradar.sh stop
sudo cp -a data "../classradar-data-$(date +%F)"        # a full copy, owners and all, outside the folder
ls -l data/classradar.db                                 # the database must be here, not somewhere else
```

If `data/classradar.db` is missing, your old setup kept the database elsewhere: copy that file to `data/classradar.db` first, or the new version starts with an empty database. Also check with `docker ps -a` that no container called `classradar` from another folder is still running; stop and remove it before you go on.

Then update as usual (`bash classradar.sh update`, or `--no-pull` after unpacking a ZIP). The backup is then written by the new version. If anything goes wrong, stop the app, put your copy back (`sudo rm -rf data && sudo cp -a ../classradar-data-<date> data`), check out the older version and start it.

## If something goes wrong

1. Look at the log: `bash classradar.sh logs`
2. Often the fix is a newer version: `bash classradar.sh update` again.
3. To go back to the version you had before, you need **both** the older code and the backup written before the update, because the update may have upgraded the database:
   ```bash
   git log --oneline -5                         # find the previous version
   git checkout <previous-commit>
   ls backups/                                  # (sudo ls backups/ if your user id is not 1000)
   bash classradar.sh restore backups/classradar-<date>-<time>-before-update.db
   ```
   `restore` builds the version that is in the folder, puts the backup in and starts it.
   Pick the `before-update` file from **before the update you are undoing** (check the time in its name). Everything entered since that backup is lost.

   An older version refuses to start on a database a newer version has already upgraded, and the log says so. That is the sign that you need the restore above, not just the older code.

   When a fixed version is out, return to normal updates with `git checkout main` and `bash classradar.sh update`.

## Putting a backup back

```bash
bash classradar.sh restore backups/classradar-2026-11-10.db
```

(With `sudo` if your user id is not 1000, see INSTALLATION.md.) The command:

- refuses files that are not a database before it stops anything, and puts the previous database back if the file turns out not to be a Classradar one;
- keeps a copy of the current database and prints the exact command to go back to it;
- cancels every login, open password link and calendar address in the restored copy before the app starts, so everyone logs in again and adds their calendar address again.

What a restore cannot know: **passwords changed, accounts switched off and people erased after that backup was made are back in their old state.** After a restore, run `bash classradar.sh admin delete-user --email ... --yes` again for everyone erased since, and ask people who changed a leaked password to change it again.

## Moving to another server

1. On the old server: `bash classradar.sh backup` and `bash classradar.sh stop`.
2. Copy the whole folder **as root, keeping the owners** (the data folders belong to user id 1000):
   ```bash
   sudo rsync -a /opt/classradar/ newserver:/opt/classradar/
   ```
3. On the new server, install Docker (INSTALLATION.md, step 1) and run `bash classradar.sh install`. It keeps your `config.json`, `.env` and data, repairs the folder ownership and starts the app.
4. Point the domain to the new server.

`data/vapid.json` must move together with the database, otherwise everyone has to turn notifications on again.
