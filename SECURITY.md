# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them privately through
[GitHub's private vulnerability reporting](../../security/advisories/new) on this repository.

Include what you found, how to reproduce it and the impact you expect. You will get an answer
as soon as possible; fixes are released on `main` and noted in the advisory.

## Supported versions

Only the latest commit on `main` is supported. If you run your own instance, redeploy from
`main` to get security fixes.

## Scope

In scope: the Worker API (`src/`), the web app (`public/`), the database migrations and the
CI/CD workflow. Out of scope: your own Cloudflare account configuration and the secrets you
choose (`APP_PASSWORD`, `CAPTURE_TOKEN`). Use a long random value for both.
