-- Migrate all tenants off OpenAI → Gemini 3.5 Flash default
UPDATE bot_config
SET
  model_provider = 'gemini',
  active_model = 'gemini-3.5-flash',
  active_model_name = 'Gemini 3.5 Flash',
  updated_at = NOW()
WHERE
  COALESCE(model_provider, '') IN ('openai', 'google', '')
  OR COALESCE(active_model, '') LIKE 'gpt-%'
  OR COALESCE(active_model, '') IN ('openai', 'o1', 'o3', 'gpt-4o-mini', 'gpt-4o', 'gpt-4-turbo')
  OR active_model IS NULL;
