# LedgerX

> A wallet and payments ledger service, built to stay correct under concurrency, retries and failure.

![Status](https://img.shields.io/badge/status-in%20active%20development-orange)
![Contributions welcome](https://img.shields.io/badge/contributions-welcome-brightgreen)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

> **🚧 Work in progress.** I am actively designing and building LedgerX. The project is currently in the **design phase**: requirements and the data model are being written before implementation begins. Expect frequent changes. Feedback, suggestions and contributions are very welcome. See [Contributing](#contributing).

---

## Overview

LedgerX is a wallet and payments ledger service. Users hold INR wallets, top them up through a (simulated) payment gateway, and transfer money to other users' wallets. Every money movement is recorded in an **append-only, double-entry ledger** in PostgreSQL.

The features themselves are simple. The hard part is keeping them **correct when things go wrong**: client retries, duplicate or replayed webhooks, simultaneous transfers from the same wallet, crashes between steps, and an unavailable message broker. LedgerX must never lose money, create money, or apply the same operation twice.

> LedgerX is a learning and portfolio project. It is **not** a bank and does not handle real money.

## Key features (MVP)

- **Authentication**: JWT-based login with `USER` and `ADMIN` roles
- **INR wallets**: balance and paginated, filterable transaction history
- **Top-ups**: payment gateway flow with HMAC-signed, timestamped webhooks
- **Peer-to-peer transfers**: idempotent through an `Idempotency-Key` header
- **Double-entry ledger**: append-only, with integer amounts in paise (no floating point)
- **Transactional outbox**: domain events published to Kafka; idempotent consumers with a dead-letter topic
- **Nightly reconciliation**: compares ledger records with gateway records and stores a report for each run
- **Audit log and basic admin tools**: suspend or reactivate wallets, review reconciliation reports

## Design principles

| Concern               | Approach                                                                          |
| --------------------- | --------------------------------------------------------------------------------- |
| Duplicate requests    | Database unique constraints on `(user, idempotency_key)` and gateway event ID      |
| Concurrent transfers  | Row locks (`SELECT ... FOR UPDATE`) acquired in a consistent order to avoid deadlocks |
| Partial failures      | Debit, credit, ledger entries and outbox event are written in one DB transaction   |
| Lost events           | Transactional outbox pattern, with at-least-once delivery to Kafka                 |
| Webhook replay        | HMAC over raw body and timestamp, a replay window, and constant-time comparison    |
| Accounting drift      | Invariant: wallet balance always equals the sum of its ledger entries              |

## Planned tech stack

- **API and workers:** NestJS (modular monolith: API process and worker process)
- **Database:** PostgreSQL, the single source of truth
- **Messaging:** Kafka (domain events), Redis and BullMQ (scheduled jobs)
- **Observability:** structured JSON logs, OpenTelemetry, Prometheus and Grafana
- **Load testing:** k6

## Documentation

| Document                                                     | Description                                              |
| ------------------------------------------------------------ | -------------------------------------------------------- |
| [Requirements](docs/01-requirements.md)                      | Functional and non-functional requirements, invariants, failure scenarios |
| [Ledger data model](docs/02-ledger-data-model.md)           | Tables, constraints and indexes (in progress)            |

## Roadmap

- [x] Requirements and invariants
- [ ] Ledger data model and schema
- [ ] Project scaffolding (NestJS, PostgreSQL, Docker Compose)
- [ ] Auth and wallets
- [ ] Top-ups and webhook handling
- [ ] Idempotent P2P transfers
- [ ] Transactional outbox and Kafka consumers
- [ ] Reconciliation job
- [ ] Concurrency tests, load tests and observability

## Contributing

LedgerX is under active development and I am **open to contributions, ideas and suggestions**. Because the project is still in the design phase, design feedback is especially valuable right now.

You can help by:

- **Reviewing the design.** Read the [requirements](docs/01-requirements.md) and point out gaps, edge cases or failure scenarios I may have missed.
- **Suggesting improvements.** Better approaches to ledger modelling, idempotency, concurrency or reconciliation are welcome.
- **Opening issues.** Report problems or propose features through [GitHub Issues](https://github.com/Aashish-Kaushik/ledgerx/issues).
- **Submitting pull requests.** For anything non-trivial, please open an issue first so we can agree on the approach.

### Pull request workflow

1. Fork the repository.
2. Create a branch: `git checkout -b feature/your-feature-name`
3. Commit your changes with clear, descriptive messages.
4. Push the branch and open a pull request that explains what you changed and why.

All constructive feedback is appreciated, whether it is a single comment or a full design review.

## License

This project is licensed under the [MIT License](LICENSE).

## Author

**Aashish Kaushik**: [GitHub](https://github.com/Aashish-Kaushik)

If you find this project interesting, consider giving it a ⭐. It helps others discover it.
