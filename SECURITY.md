# Security Policy

Yesson takes the security of self-hosted workspaces, user content, and open-source supply chains seriously. This document describes how to report security vulnerabilities, our response commitments, supported versions, coordinated disclosure policy, and baseline hardening controls.

---

## Supported Versions

Security patches and advisories are actively maintained for the following versions:

| Version / Branch         | Supported | Notes                                                 |
| ------------------------ | --------- | ----------------------------------------------------- |
| `main` (latest)          | Yes       | Active security hardening (`MS-13`–`MS-15` and newer) |
| `1.x` (`>= v1.0.0`)      | Yes       | Security backports and patch releases                 |
| `< v1.0.0` (pre-release) | No        | Upgrade to `v1.0.0+` or latest `main`                 |

---

## Reporting a Vulnerability

**Please do NOT open a public GitHub issue, discussion, or pull request for an undisclosed security vulnerability.**

Use our private reporting channel:

- **Primary Channel — GitHub Private Vulnerability Reporting:**
  Submit a confidential report at [https://github.com/patthecat2x3/Yesson/security/advisories/new](https://github.com/patthecat2x3/Yesson/security/advisories/new).

### What to Include in Your Report

To help us triage and resolve the issue quickly, please include:

1. **Affected Component & Surface:** Package/app (`@yesson/server`, `@yesson/web`, `@yesson/mcp`, `@yesson/desktop`, `@yesson/contracts`, Docker images, etc.), route/tool/room name, and commit SHA or release tag.
2. **Vulnerability Class & Impact:** What an attacker can achieve (e.g., cross-workspace IDOR, ACL bypass, SSRF, XSS/sandbox escape, authentication bypass, cryptographic weakness, DoS).
3. **Minimal Reproduction / Proof of Concept:** Exact HTTP requests, payloads, configuration flags (e.g., `REQUIRE_AUTH`, `YESSON_SECURITY_PRESET`, `YESSON_SECURITY_POLICY_FILE`), or test scripts demonstrating the flaw.
4. **Suggested Remediation (Optional):** Any recommended fix, hardening control, or compensating mitigation.

---

## Response SLAs

We commit to the following response and remediation targets for valid security reports:

| Milestone                                              | Target SLA                  |
| ------------------------------------------------------ | --------------------------- |
| Initial acknowledgement of report                      | Within **48 hours**         |
| Triage, reproduction & CVSS v3.1 severity confirmation | Within **5 business days**  |
| Remediation — **Critical** (`CVSS 9.0–10.0`)           | Within **7 calendar days**  |
| Remediation — **High** (`CVSS 7.0–8.9`)                | Within **14 calendar days** |
| Remediation — **Medium** (`CVSS 4.0–6.9`)              | Within **30 calendar days** |
| Remediation — **Low** (`CVSS 0.1–3.9`)                 | Within **90 calendar days** |

Status updates are posted directly inside the private GitHub Security Advisory thread at least once every **7 days** until resolved.

---

## Coordinated CVE Disclosure Policy

1. **90-Day Coordinated Disclosure Window:** We follow a standard **90-day** coordinated disclosure timeline from initial triage confirmation. If a fix is released earlier, we coordinate public disclosure with the reporter after giving self-hosted operators reasonable time to upgrade (typically **7–14 days** for High/Critical issues, or immediately upon active exploitation).
2. **CVE Assignment:** Confirmed vulnerabilities affecting production deployments receive a **CVE identifier** issued through GitHub Security Advisories (CNA), published alongside release notes, affected/patched versions, and upgrade guidance.
3. **Researcher Credit:** Reporters who follow coordinated disclosure are credited in the GitHub Security Advisory and release notes unless they prefer to remain anonymous.
4. **Safe Harbor:** We will not pursue legal action against security researchers who conduct good-faith vulnerability research exclusively against their own self-hosted Yesson instances or local test environments, avoid accessing or exfiltrating third-party data, avoid service disruption against third-party deployments, and report findings privately under this policy.

---

## Hardening & Operational Security Baseline

When deploying Yesson in production or on an untrusted network:

- **Fail-Closed Authentication:** Keep `REQUIRE_AUTH=true` (the default) and provide a unique, high-entropy `AUTH_SECRET` (`>= 32` bytes). Complete the one-time First-Admin Bootstrap immediately on initial deployment.
- **Security Profiles & Policy-as-Code:** Select the `High` or `Extreme` workspace security profile (or `Local-only` strictly on `127.0.0.1`/`::1` loopback hosts). Enterprise operators can enforce immutable host-level policies via `YESSON_SECURITY_POLICY_FILE` and validate them offline with `yesson security validate-policy --file <path>`.
- **Network & Origin Isolation:** Configure explicit `CORS_ALLOWED_ORIGINS` (wildcards are rejected), set `TRUST_PROXY` accurately behind reverse proxies, configure `USERCONTENT_ORIGIN` for HMAC-signed isolated blob delivery, and restrict outbound webhooks/unfurls with `EGRESS_ALLOWED_DOMAINS` / `EGRESS_DENIED_DOMAINS`.
- **Key Rotation & Audit Integrity:** Rotate application encryption keys with zero downtime using `yesson security rotate-keys` and verify tamper-evident hash-chained audit logs via `GET /api/workspaces/:workspaceId/audit/verify`.
- **Least-Privilege Containers:** Deploy using `infra/docker/Dockerfile.server` and `infra/docker/Dockerfile.mcp` with non-root `UID 10001`, `--read-only` root filesystems, `--cap-drop=ALL`, and `--security-opt=no-new-privileges:true`.
- **Continuous Supply-Chain Verification:** Every push and pull request runs CodeQL SAST, `pnpm audit` + `cargo audit`, CycloneDX SBOM generation, full git-history secret scanning (`gitleaks` + `pnpm check:secrets`), OSI license enforcement (`pnpm check:licenses`), runtime Fastify/WebSocket/MCP ACL inventory checks, and our automated Adversarial Red-Team suite.
