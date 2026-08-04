-- Frosty AI Super Admin Auth Hardening Migration
-- Generated on: 2026-03-19

-- ========================================
-- PRE-CHECKS & SETUP
-- ========================================

-- Ensure this script is run by a user with appropriate permissions (e.g., postgres or a superuser)
-- We recommend you backup your database before applying this migration.

BEGIN;

-- ========================================
-- 1. Harden public.admin_users Table
-- ========================================

-- Add a role ENUM type for better type safety and consistency.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'admin_role_type') THEN
        CREATE TYPE public.admin_role_type AS ENUM ('super_admin', 'admin', 'viewer');
    END IF;
END$$;

-- Alter the table to enforce new constraints.
-- This assumes the columns exist. If not, you might need to add them first.
ALTER TABLE public.admin_users
    -- Ensure user_id is a UUID and references auth.users
    ALTER COLUMN user_id SET DATA TYPE UUID USING user_id::uuid,
    ADD CONSTRAINT admin_users_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
    ADD CONSTRAINT admin_users_user_id_unique UNIQUE (user_id),

    -- Ensure email is unique and not null
    ALTER COLUMN email SET NOT NULL,
    ADD CONSTRAINT admin_users_email_unique UNIQUE (email),

    -- Use the new ENUM type for the role
    ALTER COLUMN role SET DATA TYPE public.admin_role_type USING role::admin_role_type,
    ALTER COLUMN role SET NOT NULL,

    -- Ensure is_active is a boolean with a default
    ALTER COLUMN is_active SET DATA TYPE BOOLEAN,
    ALTER COLUMN is_active SET NOT NULL,
    ALTER COLUMN is_active SET DEFAULT true,

    -- Add created_at and updated_at if they don't exist
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Add useful indexes for performance
CREATE INDEX IF NOT EXISTS idx_admin_users_user_id ON public.admin_users(user_id);
CREATE INDEX IF NOT EXISTS idx_admin_users_email ON public.admin_users(email);
CREATE INDEX IF NOT EXISTS idx_admin_users_role ON public.admin_users(role);
CREATE INDEX IF NOT EXISTS idx_admin_users_is_active ON public.admin_users(is_active);

-- ========================================
-- 2. Add updated_at Trigger
-- ========================================

-- Create a reusable function to update the updated_at column
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Drop existing trigger if it exists, then create the new one
DROP TRIGGER IF EXISTS on_admin_users_update ON public.admin_users;
CREATE TRIGGER on_admin_users_update
    BEFORE UPDATE ON public.admin_users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- ========================================
-- 3. Prevent Duplicate Admin Mappings
-- ========================================
-- This is handled by the UNIQUE constraints on user_id and email added in step 1.

-- ========================================
-- 4. Add Useful Check Constraints
-- ========================================
-- The ENUM type for 'role' provides a strong constraint.
-- Other constraints like NOT NULL have been added.

-- ========================================
-- 5. Add Safe Seed/Verification Support
-- ========================================
-- These queries are for verification and can be run after the migration.
-- They are included in the verification section at the end.

-- ========================================
-- 6. Add RLS Policies
-- ========================================

-- Enable RLS on the admin_users table
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;

-- Drop existing policies to avoid conflicts
DROP POLICY IF EXISTS "Allow authenticated admin to read their own row" ON public.admin_users;
DROP POLICY IF EXISTS "Allow super_admin to manage all admin rows" ON public.admin_users;
DROP POLICY IF EXISTS "Prevent non-super_admins from promoting users" ON public.admin_users;

-- Policy 1: Authenticated admin users can read their own row
CREATE POLICY "Allow authenticated admin to read their own row"
ON public.admin_users FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

-- Policy 2: Super admins can read/write all admin rows
CREATE POLICY "Allow super_admin to manage all admin rows"
ON public.admin_users FOR ALL
TO authenticated
USING (
    (SELECT role FROM public.admin_users WHERE user_id = auth.uid()) = 'super_admin'
)
WITH CHECK (
    (SELECT role FROM public.admin_users WHERE user_id = auth.uid()) = 'super_admin'
);

-- Policy 3: Prevent non-super_admins from promoting users to super_admin or changing roles of super_admins
-- This is a more robust check to prevent privilege escalation.
CREATE POLICY "Prevent non-super_admins from promoting users"
ON public.admin_users FOR UPDATE
TO authenticated
USING (true) -- Applies to all updates attempted by authenticated users
WITH CHECK (
    -- A super_admin can make any change
    (SELECT role FROM public.admin_users WHERE user_id = auth.uid()) = 'super_admin'
    OR
    -- A non-super_admin cannot promote anyone to super_admin
    (NEW.role <> 'super_admin' AND OLD.role <> 'super_admin')
);


-- ========================================
-- 7. Add Audit Support Recommendation
-- ========================================

-- SQL COMMENT: For auditing, we recommend creating a separate `admin_audit_logs` table.
-- You can create a trigger on `public.admin_users` to log significant events.
--
-- Example audit trigger function:
/*
CREATE OR REPLACE FUNCTION public.log_admin_changes()
RETURNS TRIGGER AS $$
DECLARE
    audit_log jsonb;
BEGIN
    audit_log = jsonb_build_object(
        'timestamp', NOW(),
        'admin_user_id', NEW.id,
        'changed_by', auth.uid(),
        'event_type', TG_OP
    );

    IF TG_OP = 'UPDATE' THEN
        IF OLD.role IS DISTINCT FROM NEW.role THEN
            audit_log = audit_log || jsonb_build_object('change_details', jsonb_build_object('field', 'role', 'old_value', OLD.role, 'new_value', NEW.role));
            INSERT INTO public.admin_audit_logs (user_id, details) VALUES (NEW.user_id, audit_log);
        END IF;
        IF OLD.is_active IS DISTINCT FROM NEW.is_active THEN
            audit_log = audit_log || jsonb_build_object('change_details', jsonb_build_object('field', 'is_active', 'old_value', OLD.is_active, 'new_value', NEW.is_active));
            INSERT INTO public.admin_audit_logs (user_id, details) VALUES (NEW.user_id, audit_log);
        END IF;
    ELSIF TG_OP = 'INSERT' THEN
        audit_log = audit_log || jsonb_build_object('change_details', 'Admin user created', 'new_data', to_jsonb(NEW));
        INSERT INTO public.admin_audit_logs (user_id, details) VALUES (NEW.user_id, audit_log);
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_admin_changes
AFTER INSERT OR UPDATE ON public.admin_users
FOR EACH ROW EXECUTE FUNCTION public.log_admin_changes();
*/

-- ========================================
-- END OF MIGRATION
-- ========================================

COMMIT;

-- ========================================
-- 8. HELPFUL VERIFICATION QUERIES
-- ========================================

-- Run these queries after the migration to verify the state of your data.

-- Query 1: List all admins
-- SELECT id, user_id, email, role, is_active, created_at, updated_at FROM public.admin_users ORDER BY created_at DESC;

-- Query 2: Verify super admins
-- SELECT email, user_id, role FROM public.admin_users WHERE role = 'super_admin';

-- Query 3: Detect orphaned admin_users rows (user_id not in auth.users)
-- SELECT au.id, au.user_id, au.email FROM public.admin_users au LEFT JOIN auth.users u ON au.user_id = u.id WHERE u.id IS NULL;

-- Query 4: Detect auth users that should be admins but have no admin_users row
-- This query is more conceptual. You need a source of truth for who *should* be an admin.
-- If all users in auth.users should be admins, you can use this:
-- SELECT u.id, u.email FROM auth.users u LEFT JOIN public.admin_users au ON u.id = au.user_id WHERE au.id IS NULL;

-- Query 5: List inactive admin users
-- SELECT id, email, user_id, is_active FROM public.admin_users WHERE is_active = false;

-- Query 6: Detect duplicate emails in admin_users (should be prevented by constraint)
-- SELECT email, COUNT(*) FROM public.admin_users GROUP BY email HAVING COUNT(*) > 1;

-- Query 7: Detect duplicate user_id values in admin_users (should be prevented by constraint)
-- SELECT user_id, COUNT(*) FROM public.admin_users GROUP BY user_id HAVING COUNT(*) > 1;

-- Query 8: Detect roles outside expected values (should be prevented by ENUM)
-- SELECT role, COUNT(*) FROM public.admin_users WHERE role::text NOT IN ('super_admin', 'admin', 'viewer') GROUP BY role;

-- Query 9: Verify auth/admin email mismatches
-- SELECT au.email as admin_email, u.email as auth_email, au.user_id
-- FROM public.admin_users au
-- JOIN auth.users u ON au.user_id = u.id
-- WHERE au.email <> u.email;
