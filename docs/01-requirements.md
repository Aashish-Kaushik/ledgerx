# LedgerX — Requirements

> Status: v2 (reviewed). All numbers in this document are **targets**, not measured results.

## 1. Problem statement

LedgerX is a wallet and payments ledger service. Users hold INR wallets, add money to them through a payment gateway, and transfer money to other users' wallets. Every money movement is recorded in an append-only, double-entry ledger in PostgreSQL.

The core difficulty is not the features themselves but **staying correct under concurrency and failure**: client retries, duplicate or replayed webhooks, simultaneous transfers from the same wallet, crashes between steps, and an unavailable message broker. LedgerX must never lose money, create money, or apply the same operation twice.

LedgerX is **not** a bank. It does not hold real bank accounts, does not connect to core banking systems, and does not pay out to bank accounts in the MVP.

## 2. Actors

| Actor                       | Description                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| End user                    | Registers, owns wallets, starts top-ups, sends transfers, views balance and history.                                            |
| Payment gateway (simulated) | Collects payment for top-ups and notifies LedgerX through HMAC-signed webhooks. Holds its own records, used for reconciliation. |
| Admin / ops                 | Views wallets and transactions, suspends wallets, reviews reconciliation reports. Basic functionality only.                     |
| Internal consumers          | Notification and analytics services that consume domain events from Kafka. They never change financial data.                    |

## 3. Functional requirements (MVP)

### FR-1: Authentication and authorization

- Users register and log in; the API issues a JWT.
- All wallet and transaction endpoints require a valid JWT.
- Roles: `USER`, `ADMIN`.
- Acceptance:
  - Missing or invalid token → 401.
  - Accessing another user's wallet → 404 (do not reveal that it exists).
  - Passwords are stored only as a slow, salted hash (e.g., argon2 or bcrypt).

### FR-2: Create wallet

- An authenticated user can create a wallet. Currency is INR (the only supported currency in the MVP, but stored as a column).
- Acceptance:
  - New wallet has balance 0 and status `ACTIVE`.
  - Each wallet has a unique ID.
  - Any currency other than INR is rejected with a validation error.

### FR-3: Top-up via payment gateway

Flow:

1. The user requests a top-up of amount X. LedgerX creates a **top-up record** with status `PENDING`, the expected amount, and a unique payment reference.
2. The user pays at the (simulated) gateway using that reference.
3. The gateway sends a signed webhook (`payment.succeeded` or `payment.failed`).
4. LedgerX verifies the signature and timestamp, matches the webhook to the top-up record, and checks that the amount equals the expected amount.
5. On success, in **one database transaction**: write balanced ledger entries, update the wallet balance, mark the top-up `SUCCESS`, record the gateway event ID, and write an outbox event.

- Acceptance:
  - A successful payment credits the wallet **exactly once**, no matter how many times the webhook is delivered.
  - A failed payment marks the top-up `FAILED` and does not change the balance.
  - A webhook whose amount differs from the top-up record is rejected and flagged; the wallet is not credited.
  - Amount must be a positive integer number of paise, within configured limits.

### FR-4: Peer-to-peer transfer

- A user transfers an amount from their own wallet to another wallet.
- The request must include an `Idempotency-Key` header.
- Acceptance:
  - Sender has sufficient balance; otherwise 422 `INSUFFICIENT_FUNDS`.
  - Both wallets exist, are `ACTIVE`, and are INR; sender ≠ recipient wallet.
  - Amount is a positive integer number of paise, within configured limits.
  - Debit, credit, ledger entries, transaction record, and outbox event are written in **one database transaction**.
  - Same idempotency key + same request body → return the original result; no second transfer.
  - Same idempotency key + different request body → reject (422).

### FR-5: Balance and transaction history

- A user can view the balance of their own wallets and a paginated transaction history.
- History can be filtered by date range, type (`TOPUP`, `TRANSFER_IN`, `TRANSFER_OUT`), and status.
- Acceptance:
  - Balance reflects all `SUCCESS` transactions and nothing else.
  - Each history item shows transaction ID, type, amount, status, counterparty (if any), and timestamp.
  - A user can only see their own wallets and transactions.

### FR-6: Domain events and notifications

- Every completed top-up and transfer produces a domain event through the transactional outbox, published to Kafka.
- A notification consumer sends a (simulated) notification; an analytics consumer records aggregate stats.
- Acceptance:
  - Consumers are idempotent: processing the same event twice has the same effect as processing it once.
  - Events that keep failing go to a dead-letter topic.
  - A notification failure never reverses or blocks a financial transaction.

### FR-7: Reconciliation

- A nightly job compares LedgerX's top-up records and ledger entries with the gateway's records.
- Acceptance:
  - Detects: missing on our side, missing on the gateway side, duplicates, amount mismatches.
  - Produces a stored report per run (reconciliation history).
  - Never modifies financial records automatically. Corrections, if any, are made later through new, audited adjustment transactions.

### FR-8: Admin operations (basic)

- Admins can view any wallet and its transactions, suspend or reactivate a wallet, and view reconciliation reports.
- Acceptance:
  - Only `ADMIN` role can access these endpoints.
  - Every admin action is written to the audit log (who, what, when, before/after).
  - A suspended wallet cannot send or receive transfers or top-ups.

## 4. Non-functional requirements

### NFR-1: Correctness (highest priority)

- No operation is applied more than once; no money is created or lost.
- Wallet balances always equal the sum of their ledger entries.
- Target: **0** accounting drift after a 1,000-parallel-transfer test (to be verified, not assumed).

### NFR-2: Security

- JWT auth on all non-public endpoints; role checks on admin endpoints.
- Webhooks verified with HMAC over the raw body **and** timestamp, using a constant-time comparison.
- Secrets come from environment/secret manager, never from source code.
- Input validated at the API boundary (DTO validation).
- CSRF is not a primary concern because auth uses bearer tokens in headers, not cookies.

### NFR-3: Auditability

- Every financial transaction has a unique ID and a traceable reference (idempotency key or gateway event ID).
- Ledger entries are append-only.
- Admin actions and webhook outcomes (accepted, duplicate, rejected) are written to the audit log.

### NFR-4: Performance (targets, to be measured with k6)

- Balance read: p95 < 200 ms.
- Transfer: p95 < 500 ms under target load.
- Throughput target: 100 transfers/second on a single API instance and database.

### NFR-5: Reliability

- A crash at any point never leaves a half-applied transfer (guaranteed by DB transactions).
- A crash after commit never loses the domain event (guaranteed by the outbox).
- Kafka being down does not block transfers; events are published once it recovers.

### NFR-6: Observability

- Structured JSON logs with a correlation ID on every request.
- OpenTelemetry traces; Prometheus metrics (request latency, transfer count, outbox lag, job failures); Grafana dashboards.

### NFR-7: Maintainability

- Modular NestJS structure; business logic separated from controllers and infrastructure.
- Database changes only through versioned migrations.
- Critical money paths covered by integration and concurrency tests.

## 5. Invariants (must ALWAYS hold)

- **INV-1 Double entry:** for every financial transaction, sum of debits = sum of credits.
- **INV-2 Integer money:** all amounts are integers in paise, stored as `BIGINT`. No floating-point values in any money path.
- **INV-3 Append-only ledger:** ledger entries are never updated or deleted. Corrections are new transactions that reference the original.
- **INV-4 Balance = ledger:** every wallet's stored balance equals the sum of its ledger entries.
- **INV-5 No negative balance:** a user wallet balance never goes below 0.
- **INV-6 Atomicity:** a transfer's debit and credit both happen or neither happens.
- **INV-7 Client-request idempotency:** a client request with a given `(user, idempotency key)` is applied at most once, enforced by a database unique constraint.
- **INV-8 Webhook idempotency:** a gateway event / payment reference credits a wallet at most once, enforced by a database unique constraint. (A different mechanism from INV-7: webhooks do not carry the client's idempotency key.)
- **INV-9 Valid amounts:** every amount is > 0 and within configured limits.
- **INV-10 Single currency per transaction:** both sides of a transfer use the same currency (INR in the MVP).
- **INV-11 Status transitions:** `PENDING → SUCCESS` or `PENDING → FAILED` only. A `SUCCESS` transaction never moves back.

## 6. Failure scenarios

### FS-1: Client sends a transfer, times out, and retries

- The idempotency key and a hash of the request body are stored in the same DB transaction as the transfer.
- Retry with the same key and same body → return the stored result; nothing new is written.
- Same key, different body → 422.
- Two identical retries arriving at the same moment → the unique constraint on `(user_id, idempotency_key)` lets only one insert succeed; the other waits, then gets the stored result. The guarantee comes from the database, not from a "check then insert" in code.
- **Result:** sender debited once, recipient credited once.

### FS-2: Gateway delivers the same `payment.succeeded` webhook 3 times

- Dedupe by gateway event ID / payment reference, backed by a unique constraint.
- First delivery credits the wallet. Later deliveries hit the constraint (or find the top-up already `SUCCESS`), are logged as duplicates, and return 200 so the gateway stops retrying.
- **Result:** ₹500 payment → wallet credited ₹500 once.

### FS-3: Two transfers from the same wallet at the same moment; balance covers only one

- The sender wallet row is locked (`SELECT ... FOR UPDATE`) inside the transaction, and the balance is checked after acquiring the lock.
- The second transaction waits for the lock, then sees the reduced balance and fails with `INSUFFICIENT_FUNDS`.
- **Result:** one success, one rejection, balance never negative.

### FS-4: DB commits, then the app crashes before publishing to Kafka

- The event is written to an outbox table in the same DB transaction as the money movement.
- A separate relay publishes unpublished outbox rows to Kafka and marks them published.
- If the relay crashes after publishing but before marking, the event is published again → consumers must be idempotent (at-least-once delivery).
- **Result:** no committed transaction is missing from the event stream.

### FS-5: A captured, validly signed webhook is replayed 3 days later

- The timestamp is part of the signed payload, so it cannot be changed without breaking the signature.
- Webhooks with a timestamp outside the allowed window (e.g., 5 minutes) are rejected.
- Even inside the window, INV-8 prevents a second credit.
- **Result:** replay rejected, balance unchanged, attempt recorded in the audit log.

### FS-6: Reconciliation finds gateway = ₹500, ledger = ₹50

- **Prevention:** the webhook amount is checked against the stored top-up amount before crediting, so this should be stopped at FR-3 step 4.
- **Detection:** if it still appears, reconciliation records a `AMOUNT_MISMATCH` item in the report.
- **Resolution:** an ops person investigates; any correction is a new, audited adjustment transaction. Existing entries are never edited.

### FS-7: A sends to B while B sends to A at the same moment

- If both transfers start simultaneously, transaction 1 locks wallet A first and waits to lock wallet B, while transaction 2 locks wallet B first and waits to lock wallet A. This creates a deadlock, because each transaction is waiting for a lock held by the other.
- LedgerX should prevent this by acquiring wallet locks in a consistent global order, such as ascending wallet ID, regardless of who is sending or receiving.
- For example, if wallet A has a lower ID than wallet B, both transactions must lock A first and then B. This prevents circular lock dependencies.
- If a database deadlock still occurs for another reason, LedgerX should roll back the affected transaction and retry it safely using the same idempotency key.
  Expected result: No permanent deadlock, no duplicate transfers, and wallet balances remain correct.

1. When a top-up credits ₹500 to a wallet, which account is debited?
   When a customer tops up ₹500, the Payment Gateway Clearing Account is debited by ₹500, and the customer's Wallet Account is credited by ₹500. This follows the double-entry accounting principle, where total debits must always equal total credits.
2. Why is a unique constraint safer than checking for the idempotency key in code first?
   A code-level check can fail when two identical requests arrive simultaneously because both requests might check the database before either inserts the transaction. A database-level unique constraint guarantees that only one record with the same idempotency key can be inserted, even under concurrent requests.
3. Why not publish to Kafka directly in the request handler after the commit?
   If the database transaction commits successfully but the application crashes before publishing the event to Kafka, the financial transaction will be saved but its event will be lost. The Transactional Outbox Pattern solves this by saving the transaction and its event record in the same database transaction, then publishing the event asynchronously to Kafka.

## 7. Scope decisions and assumptions

### Decisions

- **Currency:** INR only. Wallets still have a `currency` column so multi-currency can be added later without a schema rewrite.
- **Negative balances:** not allowed for user wallets.
- **Architecture:** modular monolith (one NestJS codebase, API process + worker process). PostgreSQL is the single source of truth; Kafka and Redis only carry copies and side effects.

### Included in MVP

User registration/login (JWT) · INR wallets · balance and history · gateway top-ups with signed webhooks · P2P transfers with idempotency · double-entry append-only ledger · transactional outbox → Kafka · idempotent consumers with DLQ · nightly BullMQ reconciliation · audit log · basic admin.

### Future scope (not in MVP)

| Feature                                  | Reason deferred                                     |
| ---------------------------------------- | --------------------------------------------------- |
| Withdrawals to bank                      | Needs payout integration and hold/release flows     |
| Refunds and reversals initiated by users | Extra workflow; ledger design will support it later |
| KYC / AML                                | Needs identity and compliance providers             |
| OTP / MFA                                | Needs SMS/authenticator integration                 |
| Multi-currency and FX                    | Needs rate sources and conversion accounts          |
| Transaction limits per KYC tier          | Depends on KYC                                      |

### Assumptions

1. Every user is authenticated before touching any wallet.
2. A user may own multiple INR wallets.
3. A wallet is credited only after a verified, successful gateway webhook.
4. The gateway is simulated by us but behaves like a real one: it retries webhooks and may deliver them more than once or out of order.
5. The PostgreSQL ledger is the authoritative record of all money in LedgerX.
