#!/bin/sh
# Runs `pnpm backup` when it starts and then once a day, for the backup service
# of the Docker Compose setup.
#
# Each backup is due a day after the last one began, however long that one
# took. A backup whose copy elsewhere takes three hours must not put the next
# one 27 hours later: that is longer than a backup, or its copy, is given before
# it is reported overdue. One that takes longer than a day is followed by the
# next at once. There is never more than one at a time.
#
#   sh scripts/daily-backup.sh [seconds between the start of one and the next]
every=${1:-86400}
while true; do
  began=$(date +%s)
  # A backup or a copy that fails is reported by the application. The next is still due.
  pnpm backup
  rest=$((every - ($(date +%s) - began)))
  if [ "$rest" -gt 0 ]; then sleep "$rest"; fi
done
