
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json());

app.get("/", (req, res) => {
  res.send("DOC AI is online!");
});

app.post("/chat", (req, res) => {
  const message = req.body.message;

  res.json({
    reply: "سلام! من DOC هستم. پیام تو را دریافت کردم: " + message
  });
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log("DOC AI is running on port " + PORT);
});
