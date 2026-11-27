# Egress proxy for browser containers. Squid resolves DNS itself and checks the
# *resolved* destination, so redirects and DNS rebinding to private ranges fail.
FROM alpine:3.22
RUN apk add --no-cache squid
COPY squid.conf /etc/squid/squid.conf
RUN mkdir -p /var/cache/squid /var/log/squid && chown -R squid:squid /var/cache/squid /var/log/squid
EXPOSE 3128
USER squid
CMD ["squid", "-N", "-f", "/etc/squid/squid.conf"]
