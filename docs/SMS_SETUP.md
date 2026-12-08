# SMS setup guide (Phase 8)

## 1. What gets sent, and to whom

Every event creates an **in-app notification** (the bell icon). The important ones also send an **SMS**.
Nobody is notified about their own action.

| Event | Citizen | Technician | Ward officer |
|---|---|---|---|
| Complaint submitted | SMS `complaint_received` | | in-app; **SMS** `new_complaint_priority` only if High / Critical |
| Under review | in-app | | |
| Technician assigned | SMS `technician_assigned` | SMS `new_task` | |
| Technician swapped | in-app | SMS `new_task` (new one); in-app (old one) | |
| Work started | in-app | | |
| Fixed | SMS `complaint_resolved` | | in-app |
| Reopened by citizen | | in-app | SMS `complaint_reopened` |

Rules built in:
- A person can switch SMS off (Notifications page). In-app alerts always stay on.
- `SMS_DAILY_LIMIT` (default 20) caps SMS per person per 24 hours, to protect you from runaway cost.
- SMS are sent in the background. A slow or broken provider can never delay or fail a complaint. Failures are
  recorded and shown to admins (Messages screen) with a Retry button.
- On server restart the app finishes SMS that are mid-send (up to 8 seconds) before exiting.
- Every SMS quotes a 6-character code (for example `#AB12CD`). The same code is shown on every complaint screen,
  and officers can type it in the Complaints search box.

## 2. Choose a provider (`SMS_PROVIDER` in `.env`)

### `console` (default, development)
Nothing is sent. The SMS text is printed in the server log and shown as "Logged (dev)" on the Messages screen.
Use this while building and demonstrating.

### `fast2sms` (India)
Set `FAST2SMS_API_KEY` and a route in `FAST2SMS_ROUTE`:

| Route | Use | Extra settings |
|---|---|---|
| `q` | Quick route. Free text, no DLT registration. Fast2SMS describes it as a way to test the API and for internal alerts, and it must be switched on in your Fast2SMS account. | none |
| `dlt` | Real use. Sends your approved DLT template by its Message ID and fills the variables. | `FAST2SMS_SENDER_ID`, `FAST2SMS_MESSAGE_IDS` |
| `dlt_manual` | Real use. Sends the full text together with the DLT entity and template IDs. | `FAST2SMS_SENDER_ID`, `FAST2SMS_ENTITY_ID`, `FAST2SMS_TEMPLATE_IDS` |

`FAST2SMS_MESSAGE_IDS` / `FAST2SMS_TEMPLATE_IDS` are JSON objects keyed by the template names in section 3, for example:
`{"complaint_received":"10001","technician_assigned":"10002","complaint_resolved":"10003","new_task":"10004","new_complaint_priority":"10005","complaint_reopened":"10006"}`

### `twilio`
Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM` (or `TWILIO_MESSAGING_SERVICE_SID`).
Check Twilio's current rules for sending SMS to India (sender registration) before relying on it.

## 3. Templates to register (India / DLT)

In India, SMS to the public must use templates registered on a DLT portal through your telecom operator.
Each SMS in this app is a fixed sentence with `{#var#}` slots, so you can register them exactly as written.
Keep the wording identical, or the operator may reject the message. Each variable is cut at 40 characters.

| Template name | Text to register | Variables, in order |
|---|---|---|
| `complaint_received` | `Water Watch: Your complaint #{#var#} ({#var#}) has been received. We will update you on its progress.` | complaint code, problem type |
| `technician_assigned` | `Water Watch: Technician {#var#} has been assigned to your complaint #{#var#}.` | technician name, complaint code |
| `complaint_resolved` | `Water Watch: Your complaint #{#var#} has been marked as fixed. If the problem remains, please reopen it in the app.` | complaint code |
| `new_task` | `Water Watch: New task #{#var#}: {#var#} at {#var#}. Please open the app for details.` | complaint code, problem type, place |
| `new_complaint_priority` | `Water Watch: New {#var#} priority complaint #{#var#} ({#var#}) in {#var#}. Please review it.` | seriousness, complaint code, problem type, ward |
| `complaint_reopened` | `Water Watch: Complaint #{#var#} was reopened by the citizen. Please review it in the app.` | complaint code |

Templates are defined in `utils/smsTemplates.js`. If you change a sentence, register the new one.
SMS never contain phone numbers or the citizen's description.

## 4. Check that it works
1. Admin login, open **Messages**. The top card shows which provider is active and whether it is set up.
2. Submit a complaint as a citizen. Within a few seconds the row appears as **Sent** (or **Logged** in console mode).
3. A **Failed** row shows the provider's reason. Fix the cause (key, balance, number), then press **Retry**.

## 5. Not included
- Web push notifications (Firebase Cloud Messaging). They need your own Firebase project and keys.
  The in-app bell is the always-on channel for now.
- Kannada / Hindi message text (Phase 9, with the other multi-language work).
