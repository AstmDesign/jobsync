#!/bin/sh
set -e

# Auto-generate AUTH_SECRET if not provided
if [ -z "$AUTH_SECRET" ]; then
  export AUTH_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")
  echo "AUTH_SECRET was not set — generated a temporary secret for this container."
fi

# Run migrations as root (before switching users)
npx -y prisma@6.19.0 migrate deploy

# SQLite needs write access to the *directory* holding the database, not just
# to dev.db: it creates dev.db-wal, dev.db-shm and dev.db-journal alongside it.
# /data is a bind mount in the shipped compose file, so its ownership comes
# from the host, not from the image.
#
# Neither command is allowed to abort the boot (hence `|| true`): on a host
# filesystem that doesn't implement POSIX ownership they fail, and the check
# below reports that far better than `set -e` killing the script here would.
chown -R nextjs:nodejs /data 2>/dev/null || true
chmod -R u+rwX,g+rwX /data 2>/dev/null || true

# Then prove it actually took, as the user that will really be writing.
#
# Why this check exists: on a non-POSIX host filesystem — NTFS, exFAT, vfat, or
# a network share — chown is a silent no-op, because ownership there is fixed by
# mount options rather than stored per file. /data stays owned by the host user,
# and the unprivileged app user can read dev.db but not write it. SQLite then
# fails every INSERT with SQLITE_READONLY ("attempt to write a readonly
# database") while every SELECT keeps working, so the app serves pages, passes
# its healthcheck, and looks completely fine while silently recording nothing:
# scheduled automations fail at the first statement of every run, create no run
# row, and so leave no trace in the UI either. That state is survivable for
# days without anyone noticing, which is exactly why this refuses to start.
if su -s /bin/sh nextjs -c 'touch /data/.write-test' 2>/dev/null; then
  rm -f /data/.write-test
else
  cat >&2 <<EOF
FATAL: /data is not writable by the app user (nextjs, uid 1001).

The database at \$DATABASE_URL lives here, and SQLite needs to write both the
database file and its journal, so the app cannot run. It would otherwise start,
serve pages normally, and fail every single write.

The usual cause is the host directory bind-mounted at /data sitting on a
filesystem that ignores chown (NTFS, exFAT, vfat, or a network share), or being
owned by a different uid.

On the host, from the directory holding docker-compose.yml, either:

  sudo chown -R 1001:1001 ./jobsyncdb/data   # POSIX filesystem (ext4, xfs, btrfs)

or, if that has no effect because the filesystem ignores ownership, move the
database onto one that doesn't — a Docker named volume:

  volumes:
    - jobsyncdb:/data

  volumes:
    jobsyncdb:

or mount the filesystem with uid=1001,gid=1001 in /etc/fstab.
EOF
  exit 1
fi

export HOME=/home/nextjs
exec su -s /bin/sh nextjs -c "HOSTNAME=0.0.0.0 PORT=${PORT:-3737} node server.js"
