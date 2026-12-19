# Security policy

## Reporting a vulnerability
Please do not open a public issue. Use GitHub's private vulnerability reporting on this repository
(Security tab, "Report a vulnerability"). You will get an answer within a few days.

## What is in scope
PulseWatch makes outbound HTTP requests on behalf of users, which is the main risk. The design choices that
matter for security:

- **SSRF protection.** Targets are resolved by the service, and every resolved address must be public.
  Loopback, private, link-local, CGNAT, multicast, cloud metadata and the IPv6 equivalents (including
  IPv4-mapped, NAT64 and 6to4) are rejected. The socket is pinned to the validated address, redirects are
  followed manually (max 3) and re-validated on each hop.
- **Credentials.** Passwords are hashed with Argon2id. Sessions are JWTs in httpOnly, SameSite=Lax cookies.
- **Abuse limits.** Rate limits on authentication and writes, 20 monitors per account, 10 s check timeout.
- **Data exposure.** The public status endpoint returns only names, statuses, uptime and incidents, never
  monitor URLs, ids or account data.
- **Supply chain.** CI runs CodeQL, Trivy (filesystem and images) and gitleaks; Dependabot keeps
  dependencies and base images current. Containers run as non-root.

`ALLOW_PRIVATE_TARGETS=true` disables the SSRF guard. It exists for tests and local development only.
