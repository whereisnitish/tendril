# Security policy

Tendril runs browsers on untrusted websites, stores people's LLM API keys, and lets AI agents act on
their behalf, so security reports are very welcome.

## Reporting a vulnerability

**Please don't open a public issue.** Report it privately through GitHub:
**Security → Report a vulnerability** on this repository
([private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)).

Please include:

- what an attacker can do, and what they need first (an account? a malicious web page? network access?)
- steps to reproduce, or a proof of concept
- the commit or version you tested

We aim to acknowledge reports within a few days and to agree on a fix and disclosure timeline with you.
Tendril is maintained by volunteers, so there's no bug bounty, but we're glad to credit you in the advisory.

## Supported versions

Only the latest commit on `master` gets security fixes until the first stable release.

## Scope

Especially interesting:

- crossing workspace boundaries (seeing or changing another workspace's data)
- reading stored API keys, or keys showing up in responses or logs
- escaping a browser container, or reaching internal services or private networks from a browser
  (SSRF through the egress proxy or navigation checks)
- using the live view without a valid token, or controlling a browser you don't own
- prompt injection that makes an agent skip approval for sensitive actions, or use tools it wasn't given
- authentication or session flaws (token reuse, password reset, CSRF)
- getting past two-factor authentication, or signing in as someone else through single sign-on

Out of scope: problems that need a compromised host or Docker daemon, attacks on your own instance's
deliberately weakened settings (for example `OLLAMA_ALLOW_PRIVATE_NETWORKS=true`), and websites blocking or
rate-limiting automated browsers.

## Hardening your deployment

See [Security summary](backend/README.md#security-summary) and
[Production deployment notes](backend/README.md#production-deployment-notes). In short: serve over HTTPS
with `COOKIE_SECURE=true`, keep `infrastructure/.env` secret, run browsers on a separate Docker host for
untrusted users, and keep the images up to date.
