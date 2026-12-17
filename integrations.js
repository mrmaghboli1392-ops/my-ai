const crypto = require("crypto");

const PROVIDERS = [
  "github", "render", "google-drive", "gmail", "google-calendar", "telegram",
  "notion", "api", "mcp", "slack", "discord", "microsoft-onedrive", "outlook",
  "dropbox", "trello", "jira", "supabase", "firebase", "vercel", "netlify",
  "wordpress", "shopify", "airtable", "figma", "linear", "zapier", "make",
  "stripe", "postgresql"
];

const ACTIONS = ["read", "download", "upload", "create", "edit", "delete", "send", "share", "manage"];

module.exports = function registerIntegrations(app, { db, requireLogin, requirePremium }) {
  if (!db) return;

  app.get("/integrations/catalog", requireLogin, (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ providers: PROVIDERS, actions: ACTIONS });
  });

  app.get("/integrations", requireLogin, async (req, res) => {
    try {
      const result = await db.query(
        `SELECT a.id, a.provider, a.provider_account_id, a.email, a.display_name,
                a.status, a.created_at,
                COALESCE(json_agg(json_build_object(
                  'action', p.action, 'granted', p.granted, 'updatedAt', p.updated_at
                )) FILTER (WHERE p.id IS NOT NULL), '[]'::json) AS permissions
         FROM doc_integrations a
         LEFT JOIN doc_integration_permissions p ON p.account_id = a.id
         WHERE a.username = $1
         GROUP BY a.id
         ORDER BY a.created_at DESC`,
        [req.username]
      );
      res.set("Cache-Control", "no-store");
      res.json({ accounts: result.rows });
    } catch (error) {
      console.error("Integration list failed:", error.message);
      res.status(500).json({ error: "خواندن اتصال‌ها ناموفق بود." });
    }
  });

  app.post("/integrations/:accountId/permissions", requireLogin, async (req, res) => {
    const accountId = String(req.params.accountId || "");
    const action = String(req.body?.action || "");
    const granted = req.body?.granted;
    if (!/^\\d+$/.test(accountId) || !ACTIONS.includes(action) || typeof granted !== "boolean") {
      return res.status(400).json({ error: "درخواست مجوز معتبر نیست." });
    }
    try {
      const owned = await db.query(
        "SELECT id FROM doc_integrations WHERE id = $1 AND username = $2 AND status = 'connected'",
        [accountId, req.username]
      );
      if (!owned.rows.length) return res.status(404).json({ error: "حساب متصل‌شده پیدا نشد." });
      await db.query(
        `INSERT INTO doc_integration_permissions (account_id, action, granted, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (account_id, action)
         DO UPDATE SET granted = EXCLUDED.granted, updated_at = NOW()`,
        [accountId, action, granted]
      );
      await db.query(
        "INSERT INTO doc_integration_audit (username, account_id, action, outcome, details) VALUES ($1, $2, $3, $4, $5)",
        [req.username, accountId, action, granted ? "permission_granted" : "permission_revoked", JSON.stringify({ source: "user_settings" })]
      );
      res.json({ success: true, accountId, action, granted });
    } catch (error) {
      console.error("Integration permission update failed:", error.message);
      res.status(500).json({ error: "ذخیره مجوز ناموفق بود." });
    }
  });

  // One-time approval endpoint: each operation must present a fresh affirmative decision.
  app.post("/integrations/:accountId/authorize-operation", requireLogin, async (req, res) => {
    const accountId = String(req.params.accountId || "");
    const action = String(req.body?.action || "");
    const approved = req.body?.approved;
    if (!/^\\d+$/.test(accountId) || !ACTIONS.includes(action) || typeof approved !== "boolean") {
      return res.status(400).json({ error: "درخواست تأیید عملیات معتبر نیست." });
    }
    try {
      const owned = await db.query(
        "SELECT id, provider FROM doc_integrations WHERE id = $1 AND username = $2 AND status = 'connected'",
        [accountId, req.username]
      );
      if (!owned.rows.length) return res.status(404).json({ error: "حساب متصل‌شده پیدا نشد." });
      await db.query(
        "INSERT INTO doc_integration_audit (username, account_id, action, outcome, details) VALUES ($1, $2, $3, $4, $5)",
        [req.username, accountId, action, approved ? "operation_approved" : "operation_denied", JSON.stringify({ oneTime: true })]
      );
      if (!approved) return res.status(403).json({ authorized: false, error: "کاربر این عملیات را تأیید نکرد." });
      const approvalId = crypto.randomUUID();
      await db.query(
        "INSERT INTO doc_integration_approvals (id, username, account_id, action, expires_at) VALUES ($1, $2, $3, $4, NOW() + INTERVAL '2 minutes')",
        [approvalId, req.username, accountId, action]
      );
      res.json({ authorized: true, approvalId, expiresInSeconds: 120 });
    } catch (error) {
      console.error("Integration operation authorization failed:", error.message);
      res.status(500).json({ error: "ثبت تأیید عملیات ناموفق بود." });
    }
  });

  app.delete("/integrations/:accountId", requireLogin, async (req, res) => {
    const accountId = String(req.params.accountId || "");
    if (!/^\\d+$/.test(accountId)) return res.status(400).json({ error: "شناسه حساب معتبر نیست." });
    try {
      const result = await db.query(
        "DELETE FROM doc_integrations WHERE id = $1 AND username = $2 RETURNING id",
        [accountId, req.username]
      );
      if (!result.rows.length) return res.status(404).json({ error: "حساب متصل‌شده پیدا نشد." });
      res.json({ success: true, disconnected: true });
    } catch (error) {
      console.error("Integration disconnect failed:", error.message);
      res.status(500).json({ error: "قطع اتصال ناموفق بود." });
    }
  });
};

module.exports.initialize = async function initializeIntegrations(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS doc_integrations (
      id BIGSERIAL PRIMARY KEY,
      username TEXT NOT NULL REFERENCES doc_users(username) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      provider_account_id TEXT NOT NULL,
      email TEXT,
      display_name TEXT,
      encrypted_access_token TEXT,
      encrypted_refresh_token TEXT,
      scopes TEXT[] NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'revoked', 'error')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (username, provider, provider_account_id)
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS doc_integration_permissions (
      id BIGSERIAL PRIMARY KEY,
      account_id BIGINT NOT NULL REFERENCES doc_integrations(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      granted BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (account_id, action)
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS doc_integration_audit (
      id BIGSERIAL PRIMARY KEY,
      username TEXT NOT NULL,
      account_id BIGINT,
      action TEXT NOT NULL,
      outcome TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS doc_integration_approvals (
      id UUID PRIMARY KEY,
      username TEXT NOT NULL,
      account_id BIGINT NOT NULL REFERENCES doc_integrations(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      consumed_at TIMESTAMPTZ
    )
  `);
  await db.query("CREATE INDEX IF NOT EXISTS doc_integrations_user_idx ON doc_integrations (username, created_at DESC)");
  await db.query("CREATE INDEX IF NOT EXISTS doc_integration_audit_user_idx ON doc_integration_audit (username, created_at DESC)");
};
