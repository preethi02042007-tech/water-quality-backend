require("dotenv").config();
process.env.NOTIFY_DISABLED = "1"; // seeding should not send any SMS
const mongoose = require("mongoose");
const connectDB = require("./config/db");
const { User, Ward, Complaint, StatusUpdate } = require("./models");
const { createComplaint, changeStatus, getTimeline, assignTechnician: service_assign } = require("./services/complaintService");

async function seed() {
  await connectDB();

  // Clean slate
  await Promise.all([User.deleteMany(), Ward.deleteMany(), Complaint.deleteMany(), StatusUpdate.deleteMany()]);

  // Wards
  const [ward1, ward2] = await Ward.create([{ name: "Ward 1 - Lakeview" }, { name: "Ward 2 - Market Road" }]);

  // Users (save() individually so password hashing runs)
  const admin = await User.create({ name: "Admin", phone: "9000000001", password: "admin123", role: "admin" });
  const officer = await User.create({ name: "Ravi Officer", phone: "9000000002", password: "officer123", role: "officer", ward: ward1._id });
  const tech = await User.create({ name: "Suresh Technician", phone: "9000000003", password: "tech123", role: "technician", ward: ward1._id });
  const citizen = await User.create({ name: "Lakshmi", phone: "9000000004", password: "citizen123", role: "citizen", ward: ward1._id });

  ward1.officerInCharge = officer._id;
  await ward1.save();

  // One complaint taken through the full flow
  const c1 = await createComplaint(
    {
      category: "Muddy / Discolored Water",
      description: "Tap water has been brown since yesterday morning.",
      location: { lat: 12.9716, lng: 77.5946, address: "3rd Cross, Lakeview" },
      ward: ward1._id,
      severity: "High",
    },
    citizen._id
  );
  await changeStatus(c1._id, "Under Review", officer._id, { remark: "Reviewing report" });
  await Complaint.findByIdAndUpdate(c1._id, { assignedTo: tech._id });
  await changeStatus(c1._id, "Assigned", officer._id, { remark: "Assigned to Suresh" });
  await changeStatus(c1._id, "In Progress", tech._id, { remark: "On site" });
  await changeStatus(c1._id, "Resolved", tech._id, { remark: "Pipe flushed and cleaned" });

  // A fresh complaint
  await createComplaint(
    {
      category: "Foul Smell",
      description: "Water from the public tap smells like sewage.",
      location: { lat: 12.9352, lng: 77.6245, address: "Market Road tap" },
      ward: ward2._id,
      severity: "Medium",
    },
    citizen._id
  );

  // ---- extra demo data so the dashboard, charts and map look alive ----
  const DAY = 24 * 60 * 60 * 1000;
  const tech2 = await User.create({ name: "Mahesh Technician", phone: "9000000005", password: "tech123", role: "technician", ward: ward2._id });
  const officer2 = await User.create({ name: "Anita Officer", phone: "9000000006", password: "officer123", role: "officer", ward: ward2._id });
  ward2.officerInCharge = officer2._id;
  await ward2.save();
  const citizen2 = await User.create({ name: "Ramesh", phone: "9000000007", password: "citizen123", role: "citizen", ward: ward2._id });

  const demo = [
    // [daysAgo, category, severity, ward, citizen, progress, address, lat, lng]
    [28, "Pipe Leak", "Medium", ward1, citizen, "Resolved", "1st Main, Lakeview", 12.9721, 77.5933],
    [26, "Muddy / Discolored Water", "High", ward2, citizen2, "Resolved", "Bus stand tap", 12.9361, 77.6101],
    [22, "Foul Smell", "Medium", ward1, citizen, "Resolved", "Temple street", 12.9755, 77.5972],
    [19, "No Water Supply", "High", ward2, citizen2, "Resolved", "Market Road, 2nd lane", 12.9342, 77.6212],
    [15, "Chemical Contamination", "Critical", ward1, citizen, "In Progress", "Near the tannery road", 12.9688, 77.6011],
    [12, "Pipe Leak", "Low", ward2, citizen2, "Assigned", "School compound wall", 12.9401, 77.6177],
    [10, "Muddy / Discolored Water", "Medium", ward1, citizen, "Under Review", "5th Cross", 12.9739, 77.5921],
    [9, "Foul Smell", "High", ward2, citizen2, "Submitted", "Public well, north side", 12.9388, 77.6254],
    [6, "No Water Supply", "Medium", ward1, citizen, "Resolved", "Lakeview apartments", 12.9702, 77.5959],
    [4, "Pipe Leak", "High", ward2, citizen2, "In Progress", "Main pipeline near PHC", 12.9355, 77.6139],
    [3, "Muddy / Discolored Water", "Medium", ward1, citizen, "Submitted", "3rd Cross", 12.9731, 77.5948],
    [2, "Foul Smell", "Low", ward2, citizen2, "Submitted", null, null, null],
    [1, "Chemical Contamination", "High", ward1, citizen, "Assigned", "Borewell near factory gate", 12.9669, 77.5987],
    [0, "No Water Supply", "Medium", ward2, citizen2, "Submitted", "Ward 2 colony", 12.9412, 77.6228],
  ];
  for (const [ago, category, severity, ward, who, progress, address, lat, lng] of demo) {
    const created = new Date(Date.now() - ago * DAY - 3600000);
    const c = await createComplaint(
      { category, severity, ward: ward._id, description: `${category} reported${address ? " at " + address : ""}.`, createdAt: created, location: { lat, lng, address } },
      who._id
    );
    const off = ward === ward1 ? officer : officer2;
    const tec = ward === ward1 ? tech : tech2;
    const order = ["Under Review", "Assigned", "In Progress", "Resolved"];
    const upto = order.indexOf(progress);
    if (upto >= 0) await changeStatus(c._id, "Under Review", off._id, { remark: "Reviewing" });
    if (upto >= 1) await service_assign(c._id, tec, off._id);
    if (upto >= 2) await changeStatus(c._id, "In Progress", tec._id, { remark: "On site" });
    if (upto >= 3) {
      await changeStatus(c._id, "Resolved", tec._id, { remark: "Fixed" });
      // make resolution times realistic (6 to 60 hours after reporting)
      await Complaint.updateOne({ _id: c._id }, { resolvedAt: new Date(created.getTime() + (6 + ((ago * 7) % 54)) * 3600000) });
    }
  }

  // Show the timeline
  const timeline = await getTimeline(c1._id);
  console.log("\nTimeline for complaint 1:");
  timeline.forEach((t) => console.log(` - ${t.status} (${t.updatedBy.name}): ${t.remark}`));

  console.log("\nSeed complete.");
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
