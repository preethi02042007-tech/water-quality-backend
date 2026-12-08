const express = require("express");
const cors = require("cors");
const authRoutes = require("./routes/authRoutes");
const complaintRoutes = require("./routes/complaintRoutes");
const lookupRoutes = require("./routes/lookupRoutes");
const reportRoutes = require("./routes/reportRoutes");
const adminRoutes = require("./routes/adminRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const errorHandler = require("./middleware/errorHandler");
const { UPLOAD_DIR } = require("./utils/uploadImage");

const app = express();

app.set("trust proxy", 1); // correct client IP behind Render/Railway proxies
app.use(cors({ origin: process.env.CLIENT_URL || "*", exposedHeaders: ["Content-Disposition"] }));
app.use(express.json({ limit: "1mb" }));

// Locally stored photos (only used when Cloudinary is not configured)
app.use("/uploads", express.static(UPLOAD_DIR, { setHeaders: (res) => res.setHeader("X-Content-Type-Options", "nosniff") }));

app.get("/api/health", (req, res) => res.json({ success: true, message: "API is running" }));
app.use("/api/auth", authRoutes);
app.use("/api/complaints", complaintRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api", lookupRoutes);

app.use((req, res) => res.status(404).json({ success: false, message: "Route not found" }));
app.use(errorHandler);

module.exports = app;
