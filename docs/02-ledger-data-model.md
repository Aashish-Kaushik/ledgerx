accounts
- id             UUID PK
- owner_user_id  UUID NULL        -- NULL for system accounts (e.g., gateway clearing)
- type           TEXT NOT NULL    -- 'USER_WALLET' | 'GATEWAY_CLEARING'
- currency       CHAR(3) NOT NULL DEFAULT 'INR'
- balance        BIGINT NOT NULL DEFAULT 0     -- paise
- status         TEXT NOT NULL    -- 'ACTIVE' | 'SUSPENDED'
- created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
Constraints:
- CHECK (type IN ('USER_WALLET', 'GATEWAY_CLEARING'))
- CHECK (status IN ('ACTIVE', 'SUSPENDED'))
- CHECK (type <> 'USER_WALLET' OR balance >= 0)      -- INV-5, only for user wallets
- CHECK (type <> 'USER_WALLET' OR owner_user_id IS NOT NULL)
- UNIQUE (id, currency)          -- target of the composite FK from ledger_entries (INV-10)
Indexes:
- (owner_user_id)  -- "list my wallets"
- UNIQUE (currency) WHERE type = 'GATEWAY_CLEARING'  -- exactly one clearing account per currency
Locking rule (all operations):
- Every operation that changes balances (transfer, top-up, adjustment, or any added later) locks all
  the account rows it will touch with SELECT ... FOR UPDATE in ascending id order, before reading a
  balance or writing an entry, so no two operations can ever wait on each other in a cycle (FS-7).

ledger_transactions
- id                       UUID PK
- type                     TEXT NOT NULL    -- 'TOPUP' | 'TRANSFER' | 'ADJUSTMENT'
- currency                 CHAR(3) NOT NULL -- every entry must match (INV-10)
- topup_id                 UUID NULL REFERENCES topups(id)              -- cause when type = 'TOPUP'
- transfer_id              UUID NULL REFERENCES transfers(id)           -- cause when type = 'TRANSFER'
- corrects_transaction_id  UUID NULL REFERENCES ledger_transactions(id) -- ADJUSTMENT: the posting it corrects (INV-3)
- reconciliation_item_id   UUID NULL REFERENCES reconciliation_items(id) -- ADJUSTMENT: the report item that found it
- created_by_user_id       UUID NULL REFERENCES users(id)               -- the admin, for ADJUSTMENT
- reason                   TEXT NULL        -- required for ADJUSTMENT: the admin's explanation
- correlation_id           TEXT NULL        -- request/trace ID, to find the logs and spans (NFR-6)
- created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
Constraints:
- CHECK (type IN ('TOPUP', 'TRANSFER', 'ADJUSTMENT'))
- CHECK ((type = 'TOPUP')      = (topup_id IS NOT NULL))       -- exactly one cause, and it matches the type
- CHECK ((type = 'TRANSFER')   = (transfer_id IS NOT NULL))
- CHECK (type = 'ADJUSTMENT'                                       -- justification only on adjustments
         OR (corrects_transaction_id IS NULL AND reconciliation_item_id IS NULL))
- CHECK (type <> 'ADJUSTMENT'                                      -- an adjustment needs at least one:
         OR corrects_transaction_id IS NOT NULL                    --   the posting it corrects, or
         OR reconciliation_item_id IS NOT NULL)                    --   the finding (e.g., missing on our side)
- CHECK (type <> 'ADJUSTMENT' OR (created_by_user_id IS NOT NULL AND reason IS NOT NULL))
- UNIQUE (topup_id)              -- a top-up posts to the ledger at most once (backstop for INV-8)
- UNIQUE (transfer_id)           -- a transfer posts to the ledger at most once (backstop for INV-7)
- UNIQUE (id, currency)          -- target of the composite FK from ledger_entries (INV-10)
- Append-only: BEFORE UPDATE OR DELETE trigger raises; app role has no UPDATE/DELETE grant (INV-3)
Indexes:
- (corrects_transaction_id)      -- "show every adjustment made to this transaction"
- (reconciliation_item_id)       -- "was this reconciliation finding resolved, and how?"
- (created_at)                   -- nightly reconciliation scans one day's postings
Notes:
- No status column. A ledger transaction is written only when money actually moves, in the same DB
  transaction that marks the top-up/transfer SUCCESS. PENDING and FAILED live on topups/transfers.
- The idempotency key and the gateway event ID are not copied here. They live on transfers and topups,
  each with its own unique constraint; this row reaches them through the FK. Trace path:
  ledger_entries -> ledger_transactions -> topups (payment reference, gateway event ID)
                                        -> transfers (user_id + idempotency key, request hash)

ledger_entries
- id              BIGINT GENERATED ALWAYS AS IDENTITY PK
                    -- Keep the sequence at CACHE 1 (the default). The running-balance check and
                    -- history order rely on ids being handed out in insert order; with CACHE > 1
                    -- each session takes its own block of ids and that order breaks.
- transaction_id  UUID NOT NULL
- account_id      UUID NOT NULL
- currency        CHAR(3) NOT NULL
- direction       TEXT NOT NULL    -- 'DEBIT' | 'CREDIT'
- amount          BIGINT NOT NULL  -- paise, always positive (INV-2, INV-9)
- signed_amount   BIGINT GENERATED ALWAYS AS
                    (CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END) STORED
- balance_after   BIGINT NOT NULL  -- account balance right after this entry
- created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
Constraints:
- CHECK (direction IN ('DEBIT', 'CREDIT'))
- CHECK (amount > 0)                                                        -- INV-9
- FOREIGN KEY (transaction_id, currency) REFERENCES ledger_transactions (id, currency)
- FOREIGN KEY (account_id, currency)     REFERENCES accounts (id, currency)  -- together: INV-10
- UNIQUE (transaction_id, account_id)    -- one leg per account per transaction; blocks a doubled leg
- Balanced: DEFERRABLE INITIALLY DEFERRED constraint trigger; at commit, for each transaction_id
  written, SUM(signed_amount) = 0 and COUNT(*) >= 2, else the commit fails (INV-1)
- Append-only: same trigger and grants as ledger_transactions (INV-3)
Indexes:
- (account_id, created_at DESC, id DESC) INCLUDE (signed_amount)
      -- history page: one wallet, date range, newest first, keyset cursor (created_at, id)
      -- balance check: SUM(signed_amount) per account as an index-only scan
- UNIQUE (transaction_id, account_id) above also serves "all legs of a transaction" and the
  counterparty lookup (the other leg of a TRANSFER)
Notes:
- Sign convention, for every account type: balance = SUM(credits) - SUM(debits).
  Top-up ₹500: DEBIT gateway clearing 50000, CREDIT user wallet 50000. Clearing runs negative,
  which accounts already allows for non-wallet types.
- balance_after is safe to compute because the account row is locked (FOR UPDATE, FS-3) before the
  entry is written. It lets the history page show a running balance and lets the check below find
  the first broken entry, not only that an account is wrong. Cost: the clearing account is a hot row
  for top-ups, but its balance update already serializes on that row.
- History type is derived, not stored: TOPUP = tx.type 'TOPUP'; TRANSFER_IN / TRANSFER_OUT =
  tx.type 'TRANSFER' + direction CREDIT / DEBIT. Every entry is SUCCESS by construction, so a status
  filter of PENDING or FAILED has to read topups/transfers, not this table.
Verification queries (nightly, and after the 1,000-parallel-transfer test):
- INV-4, stored balance = ledger:
    SELECT a.id, a.type, a.balance AS stored_balance,
           COALESCE(e.ledger_balance, 0)             AS ledger_balance,
           a.balance - COALESCE(e.ledger_balance, 0) AS drift
    FROM accounts a
    LEFT JOIN (
      SELECT account_id, SUM(signed_amount) AS ledger_balance
      FROM ledger_entries
      GROUP BY account_id
    ) e ON e.account_id = a.id
    WHERE a.balance <> COALESCE(e.ledger_balance, 0)
    ORDER BY abs(a.balance - COALESCE(e.ledger_balance, 0)) DESC;
    -- One statement = one snapshot: balances and sums are read at the same instant, so an
    -- in-flight transfer can't show up as false drift. Zero rows = INV-4 holds.
- INV-1, every transaction balances (re-checks the trigger):
    SELECT transaction_id FROM ledger_entries
    GROUP BY transaction_id HAVING SUM(signed_amount) <> 0 OR COUNT(*) < 2;
- Running balance is continuous:
    SELECT * FROM (
      SELECT id, account_id, balance_after,
             LAG(balance_after, 1, 0) OVER w + signed_amount AS expected
      FROM ledger_entries WINDOW w AS (PARTITION BY account_id ORDER BY id)
    ) x WHERE balance_after <> expected;
    -- ORDER BY id, not created_at: now() is the DB transaction's start time, so a transfer that
    -- waited on the wallet lock can carry an earlier created_at than the one that held it. id is
    -- taken at INSERT, after the lock, so per account it follows the real posting order.

Worked example: ₹500 top-up to Alice, then Alice sends ₹200 to Bob
- Placeholder IDs instead of UUIDs; amounts in paise; every row is currency INR.
- The three accounts exist before anything is posted, with balance 0. The ledger tables start empty.
- TU-1 and TR-1 stand for the rows in topups and transfers.

Start

accounts
| id        | owner_user_id | type             | balance | status |
| --------- | ------------- | ---------------- | ------- | ------ |
| ACC-CLR   | NULL          | GATEWAY_CLEARING | 0       | ACTIVE |
| ACC-ALICE | U-ALICE       | USER_WALLET      | 0       | ACTIVE |
| ACC-BOB   | U-BOB         | USER_WALLET      | 0       | ACTIVE |

Step 1: Alice's wallet gets a ₹500 top-up
(The verified webhook marks TU-1 SUCCESS; these rows are written in the same DB transaction.)

ledger_transactions
| id  | type  | topup_id | transfer_id | corrects_transaction_id | created_by_user_id | reason | correlation_id | created_at |
| --- | ----- | -------- | ----------- | ----------------------- | ------------------ | ------ | -------------- | ---------- |
| T-1 | TOPUP | TU-1     | NULL        | NULL                    | NULL               | NULL   | req-a1         | 10:00:00   |

ledger_entries
| id  | transaction_id | account_id | direction | amount | signed_amount | balance_after | created_at |
| --- | -------------- | ---------- | --------- | ------ | ------------- | ------------- | ---------- |
| 1   | T-1            | ACC-CLR    | DEBIT     | 50000  | -50000        | -50000        | 10:00:00   |
| 2   | T-1            | ACC-ALICE  | CREDIT    | 50000  | 50000         | 50000         | 10:00:00   |

Balances: ACC-CLR -50000 · ACC-ALICE 50000 · ACC-BOB 0 · sum 0

Step 2: Alice transfers ₹200 to Bob
(Transfer TR-1 is written with Alice's idempotency key; both wallets are locked in ascending ID
order; Alice's 50000 covers the 20000.)

ledger_transactions (all rows)
| id  | type     | topup_id | transfer_id | corrects_transaction_id | created_by_user_id | reason | correlation_id | created_at |
| --- | -------- | -------- | ----------- | ----------------------- | ------------------ | ------ | -------------- | ---------- |
| T-1 | TOPUP    | TU-1     | NULL        | NULL                    | NULL               | NULL   | req-a1         | 10:00:00   |
| T-2 | TRANSFER | NULL     | TR-1        | NULL                    | NULL               | NULL   | req-b7         | 10:05:00   |

ledger_entries (all rows)
| id  | transaction_id | account_id | direction | amount | signed_amount | balance_after | created_at |
| --- | -------------- | ---------- | --------- | ------ | ------------- | ------------- | ---------- |
| 1   | T-1            | ACC-CLR    | DEBIT     | 50000  | -50000        | -50000        | 10:00:00   |
| 2   | T-1            | ACC-ALICE  | CREDIT    | 50000  | 50000         | 50000         | 10:00:00   |
| 3   | T-2            | ACC-ALICE  | DEBIT     | 20000  | -20000        | 30000         | 10:05:00   |
| 4   | T-2            | ACC-BOB    | CREDIT    | 20000  | 20000         | 20000         | 10:05:00   |

accounts (all rows)
| id        | owner_user_id | type             | balance | status |
| --------- | ------------- | ---------------- | ------- | ------ |
| ACC-CLR   | NULL          | GATEWAY_CLEARING | -50000  | ACTIVE |
| ACC-ALICE | U-ALICE       | USER_WALLET      | 30000   | ACTIVE |
| ACC-BOB   | U-BOB         | USER_WALLET      | 20000   | ACTIVE |

Balances: ACC-CLR -50000 · ACC-ALICE 30000 · ACC-BOB 20000 · sum 0

Checks against these rows
- INV-1: T-1 sums to -50000 + 50000 = 0 and T-2 to -20000 + 20000 = 0, each with 2 legs, so the
  deferred trigger lets both commit.
- INV-4: Alice's entries sum to 50000 - 20000 = 30000 = accounts.balance; Bob 20000; clearing -50000.
- Running balance: Alice in id order goes 0 -> 50000 (entry 2) -> 30000 (entry 3); each step is the
  previous balance plus signed_amount.
- INV-5: only the clearing account is negative, which non-wallet accounts allow. It is the ₹500 the
  gateway owes LedgerX.
- History: Alice sees TOPUP +₹500 (entry 2) and TRANSFER_OUT -₹200 to Bob (entry 3); Bob sees
  TRANSFER_IN +₹200 from Alice (entry 4). The counterparty comes from the other leg of T-2.