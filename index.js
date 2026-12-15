
const express = require("express");
const cors = require("cors");
const path = require("path");

const app = express();

// تنظیمات سرور
app.use(cors());
app.use(express.json());

// نمایش صفحه وب
app.use(express.static(path.join(__dirname, "public")));

// صفحه اصلی
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ارتباط با هوش مصنوعی
app.post("/chat", async (req, res) => {
  try {
    const message = req.body.message;

    if (!message || typeof message !== "string") {
      return res.status(400).json({
        error: "پیام معتبر نیست."
      });
    }

    res.json({
      reply: "سلام! من DOC هستم. پیام تو را دریافت کردم: " + message
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "خطای داخلی سرور"
    });
  }
});

// اجرای سرور
const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  console.log("DOC AI is running on port " + PORT);
});
