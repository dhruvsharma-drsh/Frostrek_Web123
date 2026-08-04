-- Migration: Add 'burn' and 'signup_bonus' to credit_transactions CHECK constraint
-- Created: 2026-05-04
-- Reason:
--   wallet burn queries WHERE transaction_type = 'burn'
--   app.py         inserts  transaction_type = 'signup_bonus'  (lines 860, 1132, 4747)
--   Both were missing from the original CHECK constraint, causing silent failures
--   or incorrect filtering.
--
-- Safe to run on live DB: DROP CONSTRAINT + ADD CONSTRAINT is a DDL-only op;
-- it does NOT touch existing rows or lock the table for long.
-- Existing values (purchase, allocation, deallocation, consumption,
--                  refund, adjustment, scraper) are all preserved.

BEGIN;

-- Step 1: Drop the old constraint
ALTER TABLE credit_transactions
    DROP CONSTRAINT IF EXISTS credit_transactions_transaction_type_check;

-- Step 2: Re-add it with burn + signup_bonus included
ALTER TABLE credit_transactions
    ADD CONSTRAINT credit_transactions_transaction_type_check
    CHECK (transaction_type = ANY (ARRAY[
        'purchase'::text,
        'allocation'::text,
        'deallocation'::text,
        'consumption'::text,
        'refund'::text,
        'adjustment'::text,
        'scraper'::text,
        'burn'::text,
        'signup_bonus'::text
    ]));

COMMIT;

-- Verify
SELECT c.conname, pg_get_constraintdef(c.oid)
FROM pg_constraint c
JOIN pg_class t ON c.conrelid = t.oid
WHERE t.relname = 'credit_transactions' AND c.contype = 'c';
