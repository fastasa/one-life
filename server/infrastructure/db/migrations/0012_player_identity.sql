ALTER TABLE "identity_users" DROP CONSTRAINT "identity_users_kind_check";
ALTER TABLE "identity_users"
  ADD CONSTRAINT "identity_users_kind_check"
  CHECK ("identity_kind" IN ('developer', 'player'));
