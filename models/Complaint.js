const mongoose = require("mongoose");

const STATUSES = [
  "Submitted",
  "Under Review",
  "Assigned",
  "In Progress",
  "Resolved",
  "Reopened",
];

const CATEGORIES = [
  "Muddy / Discolored Water",
  "Foul Smell",
  "Pipe Leak",
  "Chemical Contamination",
  "No Water Supply",
  "Other",
];

const complaintSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    category: { type: String, enum: CATEGORIES, required: true },
    description: { type: String, required: true, trim: true, maxlength: 1000 },
    photoUrl: { type: String },
    location: {
      lat: { type: Number, min: -90, max: 90 },
      lng: { type: Number, min: -180, max: 180 },
      address: { type: String, trim: true },
    },
    ward: { type: mongoose.Schema.Types.ObjectId, ref: "Ward", required: true },
    severity: {
      type: String,
      enum: ["Low", "Medium", "High", "Critical"],
      default: "Medium",
    },
    status: { type: String, enum: STATUSES, default: "Submitted" },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    resolvedAt: { type: Date },
  },
  { timestamps: true } // adds createdAt and updatedAt
);

// Indexes for the dashboard filters
complaintSchema.index({ ward: 1, status: 1, createdAt: -1 });
complaintSchema.index({ user: 1, createdAt: -1 });
complaintSchema.index({ assignedTo: 1, status: 1 });

module.exports = mongoose.model("Complaint", complaintSchema);
module.exports.STATUSES = STATUSES;
module.exports.CATEGORIES = CATEGORIES;
