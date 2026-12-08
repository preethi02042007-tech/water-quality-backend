const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: {
      type: String,
      required: true,
      unique: true,
      match: [/^[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number"],
    },
    // Optional: not needed if you switch to phone + OTP login later
    password: { type: String, minlength: 6, select: false },
    role: {
      type: String,
      enum: ["citizen", "officer", "technician", "admin"],
      default: "citizen",
    },
    ward: { type: mongoose.Schema.Types.ObjectId, ref: "Ward" },
    isActive: { type: Boolean, default: true },
    // Notification preference: citizens, officers and technicians can switch SMS off (in-app alerts always stay on)
    smsEnabled: { type: Boolean, default: true },
  },
  { timestamps: true }
);

// Hash password before saving
userSchema.pre("save", async function (next) {
  if (!this.isModified("password") || !this.password) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

userSchema.methods.comparePassword = function (plain) {
  return bcrypt.compare(plain, this.password);
};

module.exports = mongoose.model("User", userSchema);
