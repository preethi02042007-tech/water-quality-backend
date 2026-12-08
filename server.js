require("dotenv").config();
const connectDB = require("./config/db");
const app = require("./app");
const { flush } = require("./services/notificationService");

if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is missing in .env");
  process.exit(1);
}

const PORT = process.env.PORT || 5000;

connectDB().then(() => {
  const server = app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));

  // On restart / deploy: stop taking new requests, let any SMS that is mid-send finish (max 8 s), then exit
  let stopping = false;
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.on(signal, async () => {
      if (stopping) return;
      stopping = true;
      console.log(`${signal} received: finishing pending notifications...`);
      server.close();
      await Promise.race([flush(), new Promise((r) => setTimeout(r, 8000))]);
      process.exit(0);
    });
  }
});
