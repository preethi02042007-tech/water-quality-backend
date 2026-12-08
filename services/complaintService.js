const { Complaint, StatusUpdate } = require("../models");
const AppError = require("../utils/AppError");
const notifications = require("./notificationService");

// Which status can move to which. Keeps the workflow clean.
const ALLOWED_TRANSITIONS = {
  Submitted: ["Under Review"],
  "Under Review": ["Assigned"],
  Assigned: ["In Progress"],
  "In Progress": ["Resolved"],
  Resolved: ["Reopened"],
  Reopened: ["Under Review", "Assigned"],
};

/**
 * Change a complaint's status AND log it in StatusUpdate.
 * `set` lets the caller change other trusted fields in the same save (e.g. assignedTo).
 * `silent` skips the notifications (used for the automatic "Under Review" step when assigning).
 */
async function changeStatus(complaintId, newStatus, userId, { remark, proofPhoto, set, silent } = {}) {
  const complaint = await Complaint.findById(complaintId);
  if (!complaint) throw new AppError("Complaint not found", 404);

  const allowed = ALLOWED_TRANSITIONS[complaint.status] || [];
  if (!allowed.includes(newStatus)) {
    throw new AppError(`Cannot move from "${complaint.status}" to "${newStatus}"`, 400);
  }

  const previousStatus = complaint.status;
  if (set) Object.assign(complaint, set);
  complaint.status = newStatus;
  if (newStatus === "Resolved") complaint.resolvedAt = new Date();
  if (newStatus === "Reopened") complaint.resolvedAt = undefined;
  await complaint.save();

  await StatusUpdate.create({
    complaint: complaint._id,
    status: newStatus,
    remark,
    proofPhoto,
    updatedBy: userId,
  });

  if (!silent) notifications.statusChanged(complaint._id, previousStatus, newStatus, userId, { remark });
  return complaint;
}

// Create a complaint and log the first "Submitted" entry
async function createComplaint(data, userId) {
  const complaint = await Complaint.create({ ...data, user: userId });
  await StatusUpdate.create({
    complaint: complaint._id,
    status: "Submitted",
    remark: "Complaint submitted by citizen",
    updatedBy: userId,
  });
  notifications.complaintCreated(complaint._id, userId);
  return complaint;
}

/**
 * Assign (or re-assign) a technician.
 *  - Submitted          -> auto-moves through "Under Review" then "Assigned"
 *  - Under Review/Reopened -> "Assigned"
 *  - Assigned           -> technician swapped, logged in the timeline
 *  - In Progress/Resolved  -> not allowed
 */
async function assignTechnician(complaintId, technician, byUserId, remark) {
  let complaint = await Complaint.findById(complaintId);
  if (!complaint) throw new AppError("Complaint not found", 404);

  if (["In Progress", "Resolved"].includes(complaint.status)) {
    throw new AppError(`Cannot assign a complaint that is "${complaint.status}"`, 400);
  }

  if (complaint.status === "Submitted") {
    await changeStatus(complaintId, "Under Review", byUserId, {
      remark: "Moved to review when assigned",
      silent: true, // the citizen is told "technician assigned" right after; one message is enough
    });
  }

  complaint = await Complaint.findById(complaintId);

  if (complaint.status === "Assigned") {
    const previousTechnician = complaint.assignedTo;
    complaint.assignedTo = technician._id;
    await complaint.save();
    await StatusUpdate.create({
      complaint: complaint._id,
      status: "Assigned",
      remark: remark || `Reassigned to ${technician.name}`,
      updatedBy: byUserId,
    });
    notifications.technicianReassigned(complaint._id, technician._id, previousTechnician, byUserId);
    return complaint;
  }

  return changeStatus(complaintId, "Assigned", byUserId, {
    remark: remark || `Assigned to ${technician.name}`,
    set: { assignedTo: technician._id },
  });
}

// Timeline for the citizen's detail page
function getTimeline(complaintId) {
  return StatusUpdate.find({ complaint: complaintId })
    .sort({ timestamp: 1 })
    .populate("updatedBy", "name role");
}

module.exports = { changeStatus, createComplaint, assignTechnician, getTimeline, ALLOWED_TRANSITIONS };
