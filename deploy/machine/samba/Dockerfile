# The site's file share: the order files the line's machines read, over SMB.
FROM alpine:3.20
RUN apk add --no-cache samba-server samba-common-tools
COPY smb.conf /etc/samba/smb.base.conf
COPY entrypoint.sh /entrypoint.sh
RUN chmod 0755 /entrypoint.sh
EXPOSE 445
ENTRYPOINT ["/entrypoint.sh"]
