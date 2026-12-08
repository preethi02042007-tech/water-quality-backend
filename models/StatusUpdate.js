const mongoose = require("mongoose");
const { STATUSES } = require("./Complaint");

const statusUpdateSchema = new mongoose.Schema(
  {
    complaint: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Complaint",
      required: true,
      index: true,
    },
    status: { type: String, enum: STATUSES, required: true },
    remark: { type: String, trim: true, maxlength: 500 },
    proofPhoto: { type: String },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: { createdAt: "timestamp", updatedAt: false } }
);

module.exports = mongoose.model("StatusUpdate", statusUpdateSchema);
