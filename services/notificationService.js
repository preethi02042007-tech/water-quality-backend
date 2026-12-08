/**
 * Who is told what, and when.
 *
 * Every event creates an IN-APP notification (always) and, for the important ones, an SMS.
 * Everything runs in the background: a slow or broken SMS provider can never delay or fail
 * the complaint workflow. Failures are recorded on the notification (admins can see and retry them).
 *
 *   citizen    SMS: received, technician assigned, fixed            in-app: also under review, work started
 *   technician SMS: new task                                        in-app: task moved, citizen reopened it
 *   officer    SMS: new High/Critical complaint, reopened           in-app: every new complaint, resolved
 *
 * The person who performed an action is never notified about their own action.
 */
const { Notification, User, Complaint } = require("../models");
const sms = require("../utils/sms");

// ---------- background work tracking (lets tests and shutdown wait for it) ----------
const pending = new Set();
function track(promise) {
  const p = promise.catch((err) => console.error("[notifications] failed:", err.message));
  pending.add(p);
  p.finally(() => pending.delete(p));
  return p;
}
async function flush() {
  while (pending.size) await Promise.allSettled([...pending]);
}
const enabled = () => process.env.NOTIFY_DISABLED !== "1";

// ---------- sending ----------
async function sendFor(n, user, template, vars) {
  n.sms.template = template;
  n.sms.vars = vars.map(String);
  n.sms.to = user.phone;

  if (!user.smsEnabled) {
    n.sms.status = "disabled";
    return n.save();
  }
  const limit = parseInt(process.env.SMS_DAILY_LIMIT || "20", 10); // protects against runaway SMS cost
  if (limit > 0) {
    const used = await Notification.countDocuments({
      user: user._id,
      "sms.status": { $in: ["sent", "logged"] },
      createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    });
    if (used >= limit) {
      n.sms.status = "skipped_limit";
      return n.save();
    }
  }

  n.sms.status = "pending";
  await n.save();
  try {
    const r = await sms.sendSms({ phone: user.phone, template, vars });
    Object.assign(n.sms, { status: r.status, provider: r.provider, messageId: r.messageId, text: r.text, attempts: r.attempts, sentAt: new Date(), error: undefined });
  } catch (e) {
    Object.assign(n.sms, { status: "failed", provider: e.provider, text: e.text, attempts: e.attempts || 1, error: String(e.message).slice(0, 300) });
  }
  return n.save();
}

// spec: { userId, type, title, message, complaintId, sms?: { template, vars } }
async function deliver(spec) {
  const user = await User.findOne({ _id: spec.userId, isActive: true }).select("name phone role smsEnabled");
  if (!user) return null;
  const n = await Notification.create({
    user: user._id,
    type: spec.type,
    title: spec.title,
    message: spec.message.slice(0, 500),
    complaint: spec.complaintId,
    sms: spec.sms
      ? { status: "pending", template: spec.sms.template, vars: spec.sms.vars.map(String), to: user.phone } // on its way until sendFor() records the outcome
      : { status: "none" },
  });
  if (spec.sms) await sendFor(n, user, spec.sms.template, spec.sms.vars);
  return n;
}

async function deliverAll(specs, actorId, { includeActor = false } = {}) {
  const seen = new Set();
  const todo = specs.filter((s) => {
    if (!s.userId) return false;
    const id = String(s.userId);
    if (!includeActor && actorId && id === String(actorId)) return false; // not about their own action
    const key = id + s.type;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  await Promise.all(todo.map((s) => deliver(s).catch((e) => console.error("[notifications] could not notify:", e.message))));
}

// ---------- helpers ----------
const refOf = (id) => String(id).slice(-6).toUpperCase(); // short code people can quote on the phone
const place = (c) => c.location?.address || c.ward?.name || "see the app";
const loadComplaint = (id) =>
  Complaint.findById(id).populate([{ path: "user", select: "name phone" }, { path: "ward", select: "name" }, { path: "assignedTo", select: "name" }]);
const officersOf = async (wardId) => (await User.find({ role: "officer", ward: wardId, isActive: true }).select("_id")).map((u) => u._id);

// ---------- events ----------

// a citizen submitted a complaint
function complaintCreated(complaintId, actorId) {
  if (!enabled()) return Promise.resolve();
  return track((async () => {
    const c = await loadComplaint(complaintId);
    if (!c) return;
    const ref = refOf(c._id);
    const priority = ["High", "Critical"].includes(c.severity);
    const specs = [
      {
        userId: c.user._id, type: "complaint_received", complaintId: c._id,
        title: "Complaint received",
        message: `Your complaint #${ref} (${c.category}) was received. We will keep you updated.`,
        sms: { template: "complaint_received", vars: [ref, c.category] },
      },
    ];
    for (const officerId of await officersOf(c.ward._id)) {
      specs.push({
        userId: officerId, type: "new_complaint", complaintId: c._id,
        title: `New complaint in ${c.ward.name}`,
        message: `${c.severity} priority: ${c.category} at ${place(c)} (#${ref}).`,
        sms: priority ? { template: "new_complaint_priority", vars: [c.severity, ref, c.category, c.ward.name] } : undefined,
      });
    }
    await deliverAll(specs, actorId, { includeActor: true }); // the citizen should get their own confirmation
  })());
}

// the status of a complaint changed
function statusChanged(complaintId, fromStatus, toStatus, actorId, { remark } = {}) {
  if (!enabled()) return Promise.resolve();
  return track((async () => {
    const c = await loadComplaint(complaintId);
    if (!c) return;
    const ref = refOf(c._id);
    const citizen = c.user._id;
    const specs = [];
    const actor = actorId ? await User.findById(actorId).select("name role") : null;

    switch (toStatus) {
      case "Under Review":
        specs.push({ userId: citizen, type: "status_under_review", complaintId: c._id, title: "Complaint under review", message: `An officer is reviewing your complaint #${ref}.` });
        break;
      case "Assigned":
        if (!c.assignedTo) break;
        specs.push({
          userId: citizen, type: "technician_assigned", complaintId: c._id,
          title: "Technician assigned", message: `${c.assignedTo.name} has been assigned to your complaint #${ref}.`,
          sms: { template: "technician_assigned", vars: [c.assignedTo.name, ref] },
        });
        specs.push({
          userId: c.assignedTo._id, type: "task_assigned", complaintId: c._id,
          title: "New task", message: `${c.category} at ${place(c)} (#${ref}). ${c.severity} priority.`,
          sms: { template: "new_task", vars: [ref, c.category, place(c)] },
        });
        break;
      case "In Progress":
        specs.push({ userId: citizen, type: "status_in_progress", complaintId: c._id, title: "Work has started", message: `Work has started on your complaint #${ref}.` });
        break;
      case "Resolved":
        specs.push({
          userId: citizen, type: "complaint_resolved", complaintId: c._id,
          title: "Complaint fixed", message: `Your complaint #${ref} was marked as fixed. If the problem remains, you can reopen it.`,
          sms: { template: "complaint_resolved", vars: [ref] },
        });
        for (const officerId of await officersOf(c.ward._id)) {
          specs.push({ userId: officerId, type: "complaint_resolved_staff", complaintId: c._id, title: "Complaint fixed", message: `#${ref} (${c.category}) was marked fixed${actor ? ` by ${actor.name}` : ""}.` });
        }
        break;
      case "Reopened": {
        const why = remark ? ` Reason: ${remark}` : "";
        for (const officerId of await officersOf(c.ward._id)) {
          specs.push({
            userId: officerId, type: "complaint_reopened", complaintId: c._id,
            title: "Complaint reopened", message: `The citizen says #${ref} (${c.category}) is not fixed.${why}`,
            sms: { template: "complaint_reopened", vars: [ref] },
          });
        }
        if (c.assignedTo) {
          specs.push({ userId: c.assignedTo._id, type: "complaint_reopened_tech", complaintId: c._id, title: "Citizen says not fixed", message: `#${ref} (${c.category}) was reopened.${why} The officer will decide what happens next.` });
        }
        break;
      }
      default:
        break;
    }
    await deliverAll(specs, actorId);
  })());
}

// a technician was swapped while the complaint was already "Assigned"
function technicianReassigned(complaintId, newTechId, oldTechId, actorId) {
  if (!enabled()) return Promise.resolve();
  return track((async () => {
    const c = await loadComplaint(complaintId);
    if (!c) return;
    const ref = refOf(c._id);
    const specs = [
      {
        userId: newTechId, type: "task_assigned", complaintId: c._id,
        title: "New task", message: `${c.category} at ${place(c)} (#${ref}). ${c.severity} priority.`,
        sms: { template: "new_task", vars: [ref, c.category, place(c)] },
      },
      { userId: c.user._id, type: "technician_changed", complaintId: c._id, title: "Technician changed", message: `${c.assignedTo?.name || "A different technician"} will now handle your complaint #${ref}.` },
    ];
    if (oldTechId && String(oldTechId) !== String(newTechId)) {
      specs.push({ userId: oldTechId, type: "task_removed", complaintId: c._id, title: "Task moved", message: `Task #${ref} (${c.category}) was given to another technician.` });
    }
    await deliverAll(specs, actorId);
  })());
}

// admin "retry" button for a failed SMS
async function retrySms(notificationId) {
  const n = await Notification.findById(notificationId);
  if (!n) return { error: "Notification not found", status: 404 };
  // "pending" for over 5 minutes means the server stopped mid-send (crash/restart): safe to try again
  const stuck = n.sms.status === "pending" && Date.now() - new Date(n.createdAt).getTime() > 5 * 60 * 1000;
  if (n.sms.status !== "failed" && !stuck) return { error: "Only failed or stuck messages can be retried", status: 400 };
  const user = await User.findOne({ _id: n.user, isActive: true }).select("name phone role smsEnabled");
  if (!user) return { error: "That user no longer exists or is deactivated", status: 400 };
  if (!n.sms.template) return { error: "This message has no SMS to re-send", status: 400 };
  await sendFor(n, user, n.sms.template, n.sms.vars || []);
  return { notification: n };
}

module.exports = { complaintCreated, statusChanged, technicianReassigned, retrySms, flush, refOf };
