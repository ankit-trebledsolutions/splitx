Hi Rishi, your 9 Dec asks are built on the server: Tell Daizo on OpenAI only, bill scan, and editing group expenses. Full details are in API.md. They go live with our next server update; I'll tell you when.

**1. Tell Daizo now runs on OpenAI only**
- No Sarvam and no Claude. It uses the same OpenAI key as the trip planner.
- Nothing changes for the app: the same 3 endpoints, the same fields (`transcript`, `language`, `drafts`, `question`, `spoken`, `draftId`, `kind`, `summary`), `via` / `setBy`, notifications, 10-minute drafts, every error code and 50 free a day. Two Amans and "not understood" work as before.
- Speech to text: the group's member names (or the user's own name for Just me) go in `prompt`. The language is detected, not set.
- Understanding: Structured Outputs (a strict JSON schema) on both `/voice` and `/text`. The model gets today's date and time in the user's `tz`, the members with ids, and the group's lists.
- No OpenAI key on the server: `503 ASSISTANT_UNAVAILABLE`, as before.
- **One change from your spec, the models:** OpenAI switches `gpt-5-mini` off on **11 Dec 2026** (in 2 days) and `gpt-4o-mini-transcribe` off on **26 Feb 2027**. So we use the replacements OpenAI names: **`gpt-6.1-terra`** (understanding) and **`gpt-transcribe`** (speech). Both can be changed in our admin panel without a server release.
- **Audio:** the recording is only ever in the server's memory. It is sent to OpenAI and dropped, never written to disk or storage. We also ask OpenAI not to store the request (`store: false`). OpenAI can still keep API data for up to 30 days for abuse checks and does not train on it. Please add a line about this to the privacy policy.
- **Cost:** my estimate is about **Rs 0.3 to 0.5 per command** (OpenAI list prices; a spoken command adds about Rs 0.05). The real answers to your 4 commands and the measured average come right after the server update.

**2. Bill scan: `POST /api/v1/expenses/receipt/scan`**
- Multipart, field `photo`, like `/expenses/receipt`. The photo is **not saved**.
- Answer: `{ "data": { "amount": 1180, "title": "Cafe Coffee Day", "date": "2026-12-08", "category": "food" } }`
  - `amount`: the grand total in rupees, a number
  - `title`: a short shop name
  - `date`: `YYYY-MM-DD`
  - `category`: one of `food`, `shopping`, `travel`, `utilities`, `fun`, `health`, `education`, `stay`, `general`
- Anything not found is `null`. A bill in another currency gives `amount: null`. A photo that is not a bill gives all four `null` with `200`, so just let the user type it in.
- Errors:
  - `400`: no photo, or the file is not a picture
  - `429 SCAN_LIMIT`: 30 scans per person per day (the answer has `limit`; we can change it in the admin panel)
  - `503 SCAN_UNAVAILABLE`: OpenAI is not reachable
- Cost: my estimate is about **Rs 0.3 per scan**. The real figure comes with the Tell Daizo one.

**3. Editing a group expense: `PATCH /api/v1/expenses/:id`**
- The same body as creating one: `description`, `amount`, `paidBy`, `splitType`, `participants` or `splits`, `category`, `date`. It is checked the same way. `category` and `date` left out stay as they were.
- Only the person who added it or the payer can edit it. Anyone else gets `403`.
- The shares are worked out again and balances follow. Answer: `{ "data": { "expense" } }` with `paidBy` and `splits[].user` filled in, as on create.
- Its chat card updates (open chats get `message:updated`). Someone taken off the expense loses their "you owe" notification.
- **One rule I added, please check:** once someone other than the payer has paid their share, the amount, payer and shares can't change: `409 EXPENSE_HAS_PAYMENTS`. Their payment was for those numbers. The description, category and date can still change. To change the money, undo the payment first ("Mark unpaid", `POST /expenses/:id/reopen`) or add a new expense for the difference.
- Just me expenses are edited the same way as before.

**4. `createdBy` in `GET /groups/:id/expenses`**
- Already there: each expense has `createdBy` (the user id of whoever added it). Nothing to wait for; "My expenses" can use it now.

**5. Phone login names**
- Both sets work: `/auth/phone/send` + `/auth/phone/verify` (your spec) and `/auth/phone/send-code` + `/auth/phone`. `/auth/phone/link` is the same.

**6. Daizo Plus (RevenueCat subscription + free limits)**
- Ready when you send the details: product IDs, what Plus unlocks, and the free limits.
