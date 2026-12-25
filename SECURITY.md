# Security Policy

## Supported versions

Security fixes are applied to the latest commit on `master` and the deployed app
at [leadernelson.github.io/Riftbound](https://leadernelson.github.io/Riftbound/).
Older commits and forks are not supported.

## Reporting a vulnerability

**Do not report security vulnerabilities in public issues or discussions.**

Report them privately through GitHub's private vulnerability reporting:

- **[Open a private security advisory](https://github.com/Leadernelson/Riftbound/security/advisories/new)**

Please include:

- A clear description of the issue and its impact
- Steps to reproduce or a proof of concept
- Affected browser, OS, and whether the app was installed as a PWA
- Any suggested fix or mitigation, if you have one

There is no email fallback and no bug bounty program. Reports are handled on a
best-effort basis by the solo maintainer.

## Scope

In scope:

- The application source code in this repository
- The GitHub Pages deployment and PWA/service worker behavior
- Client-side data handling in IndexedDB and card data fetching

Out of scope:

- Vulnerabilities in GitHub, Riot Games, or third-party image/data hosts
- Social engineering and denial-of-service attacks
- Self-XSS or issues requiring a compromised device/browser
- Scanner accuracy or deck-rule correctness (report those as normal bugs)

## Safe harbor

Good-faith security research that respects user privacy, avoids privacy
violations, and does not degrade the service is welcome. Please give the
maintainer a reasonable opportunity to fix an issue before public disclosure.
