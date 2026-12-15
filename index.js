
const express = require("express");
const cors = require("cors");
const path = require("path");
const crypto = require("crypto");

const app = express();

app.use(cors());
app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;

const USERNAME = process.env.DOC_USERNAME;
const PASSWORD = process.env.DOC_PASSWORD;
const SESSION_SECRET = process.env.DOC_SESSION_SECRET;
const GROQ_API_KEY = process.env.GROQ_API_KEY;

const COOKIE_NAME = "doc_session";
const SESSION_DURATION = 7 * 24 * 60 * 60 * 1000;

function sign(value) {
  return crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(value)
    .digest("hex");
}

function createSession(username) {
  const expires = Date.now() + SESSION_DURATION;
  const payload = `${username}.${expires}`;
  return `${payload}.${sign(payload)}`;
}

function isAuthenticated(req) {
  const cookie = req.headers.cookie || "";
  const match = cookie.match(/(?:^|;\s*)doc_session=([^;]+)/);

  if (!match) return false;

  const parts = decodeURIComponent(match[1]).split(".");
  if (parts.length !== 3) return false;

  const [username, expires, signature] = parts;
  const payload = `${username}.${expires}`;

  if (username !== USERNAME) return false;
  if (!Number.isFinite(Number(expires))) return false;
  if (Number(expires) < Date.now()) return false;

  const expected = sign(payload);

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);

  return a.length === b.length &&
    crypto.timingSafeEqual(a, b);
}

function requireLogin(req, res, next) {
  if (!isAuthenticated(req)) {
    return res.status(401).json({
      error: "ابتدا وارد حساب DOC شو."
    });
  }

  next();
}

// بررسی تنظیمات ضروری
app.get("/status", (req, res) => {
  res.json({ ready: true });
});

// ورود
app.post("/login", (req, res) => {
  if (!USERNAME || !PASSWORD || !SESSION_SECRET) {
    return res.status(500).json({
      error: "تنظیمات امنیتی سرور کامل نیست."
    });
  }

  const { username, password } = req.body || {};

  if (
    typeof username !== "string" ||
    typeof password !== "string" ||
    username.length > 100 ||
    password.length > 200
  ) {
    return res.status(400).json({
      error: "اطلاعات ورود معتبر نیست."
    });
  }

  const userOK = username === USERNAME;

  const submitted = Buffer.from(password);
  const correct = Buffer.from(PASSWORD);

  const passwordOK =
    submitted.length === correct.length &&
    crypto.timingSafeEqual(submitted, correct);

  if (!userOK || !passwordOK) {
    return res.status(401).json({
      error: "نام کاربری یا رمز عبور اشتباه است."
    });
  }

  const token = createSession(USERNAME);

  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: SESSION_DURATION,
    path: "/"
  });

  res.json({ success: true });
});

// بررسی وضعیت ورود
app.get("/me", requireLogin, (req, res) => {
  res.json({ authenticated: true });
});

// خروج
app.post("/logout", (req, res) => {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/"
  });

  res.json({ success: true });
});

// گفت‌وگو با هوش مصنوعی
app.post("/chat", requireLogin, async (req, res) => {
  try {
    const message = req.body?.message;

    if (
      typeof message !== "string" ||
      !message.trim() ||
      message.length > 4000
    ) {
      return res.status(400).json({
        error: "پیام معتبر نیست یا بیش از حد طولانی است."
      });
    }

    if (!GROQ_API_KEY) {
      return res.status(500).json({
        error: "کلید هوش مصنوعی در سرور تنظیم نشده است."
      });
    }

    const response = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${GROQ_API_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: "openai/gpt-oss-120b",
          messages: [
            {
              role: "system",
              content: "تو DOC هستی؛ یک دستیار هوش مصنوعی فارسی‌زبان، دقیق و مفید."
            },
            {
              role: "user",
              content: message.trim()
            }
          ],
          temperature: 0.7
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Groq API error:", response.status);

      return res.status(502).json({
        error: "ارتباط با هوش مصنوعی با خطا روبه‌رو شد."
      });
    }

    const reply = data.choices?.[0]?.message?.content;

    if (!reply) {
      return res.status(502).json({
        error: "پاسخی از هوش مصنوعی دریافت نشد."
      });
    }

    res.json({ reply });

  } catch (error) {
    console.error("Chat error:", error.message);

    res.status(500).json({
      error: "خطای داخلی سرور رخ داد."
    });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`DOC AI is running on port ${PORT}`);
});
