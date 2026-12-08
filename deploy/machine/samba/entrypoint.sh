#!/bin/sh
# One read-only share over /share for one user, named by the environment.
set -eu
: "${SHARE_NAME:?}" "${SHARE_USER:?}" "${SHARE_PASSWORD:?}"

id "$SHARE_USER" >/dev/null 2>&1 || adduser -D -H -s /sbin/nologin "$SHARE_USER"
printf '%s\n%s\n' "$SHARE_PASSWORD" "$SHARE_PASSWORD" | smbpasswd -a -s "$SHARE_USER" >/dev/null

cp /etc/samba/smb.base.conf /etc/samba/smb.conf
cat >> /etc/samba/smb.conf <<CONF
[${SHARE_NAME}]
  path = /share
  read only = yes
  browseable = yes
  valid users = ${SHARE_USER}
CONF

exec smbd --foreground --no-process-group --debug-stdout
