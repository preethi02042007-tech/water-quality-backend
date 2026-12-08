const mongoose = require("mongoose");

// none = in-app only | pending = being sent | sent = provider accepted it | logged = console provider (dev)
// failed = provider refused / unreachable | disabled = user switched SMS off | skipped_limit = daily SMS cap reached
const SMS_STATUSES = ["none", "pending", "sent", "logged", "failed", "disabled", "skipped_limit"];

const notificationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, required: true }, // e.g. complaint_received, task_assigned
    title: { type: String, required: true, maxlength: 120 },
    message: { type: String, required: true, maxlength: 500 }, // shown in the app
    complaint: { type: mongoose.Schema.Types.ObjectId, ref: "Complaint" },
    readAt: { type: Date },
    // Delivery details of the SMS version of this notification (only admins ever see these)
    sms: {
      status: { type: String, enum: SMS_STATUSES, default: "none" },
      template: String, // key from utils/smsTemplates.js, so a failed SMS can be re-sent
      vars: [String],
      text: String, // the exact text that was sent
      to: String,
      provider: String,
      messageId: String,
      error: String,
      attempts: { type: Number, default: 0 },
      sentAt: Date,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

notificationSchema.index({ user: 1, createdAt: -1 });
notificationSchema.index({ user: 1, readAt: 1 });
notificationSchema.index({ "sms.status": 1, createdAt: -1 });
// keep the history for 90 days, then let MongoDB clean it up
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

module.exports = mongoose.model("Notification", notificationSchema);
module.exports.SMS_STATUSES = SMS_STATUSES;
