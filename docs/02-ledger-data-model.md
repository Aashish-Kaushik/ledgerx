accounts
- id             UUID PK
- owner_user_id  UUID NULL        -- NULL for system accounts (e.g., gateway clearing)
- type           TEXT NOT NULL    -- 'USER_WALLET' | 'GATEWAY_CLEARING'
- currency       CHAR(3) NOT NULL DEFAULT 'INR'
- balance        BIGINT NOT NULL DEFAULT 0     -- paise
- status         TEXT NOT NULL    -- 'ACTIVE' | 'SUSPENDED'
- created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
Constraints:
- CHECK (type <> 'USER_WALLET' OR balance >= 0)      -- INV-5, only for user wallets
- CHECK (type <> 'USER_WALLET' OR owner_user_id IS NOT NULL)
Indexes:
- (owner_user_id)  -- "list my wallets"