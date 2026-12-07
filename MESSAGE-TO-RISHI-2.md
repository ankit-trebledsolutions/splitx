Hi Rishi, all 3 are done. Details and examples are in API.md (`DELETE /users/me` and `POST /auth/apple`).

**1. Delete account: `DELETE /api/v1/users/me`** (logged-in user, no body needed)
- Returns `{ "success": true }`.
- Deleted: profile (name, email, phones, username, photo, bio), push tokens, personal expenses, budgets, personal tasks, tasks assigned only to them, reminders they set, notifications, credits, face tags, and the Google / Apple / Firebase links.
- Removed from all groups. A group with nobody else in it is deleted. If they were admin, the creator (or the oldest member) takes over.
- Shared expenses and payments keep their amounts, so balances don't change. Their name shows as "Deleted user".
- Apple: the sign-in is revoked with Apple's `/auth/revoke`.
- Firebase: a phone account's Firebase user is deleted too.
- Afterwards, the old token gets `401 { "code": "ACCOUNT_DELETED" }`: please sign the user out on that. The same email, phone, Google or Apple ID can sign up fresh.

**2. Sign in with Apple: `POST /api/v1/auth/apple`**
- Takes your body: `{ identityToken, fullName, email }`. `fullName` can be text or Apple's object (`{ givenName, familyName }`).
- Checked against `https://appleid.apple.com/auth/keys`, issuer `https://appleid.apple.com`, audience `com.daizo.app`. The token's `sub` is the Apple user ID.
- Name is saved on the first login. If the email matches an existing account, it is linked.
- Same response as `/auth/google`: `{ success, data: { user, token } }`.
- Two notes:
  - `email` from the app is not used: we take the email from Apple's token only, so nobody can claim someone else's address.
  - **Please also send `authorizationCode`** (`credential.authorizationCode`) on every Apple sign-in. Apple only lets us revoke with a token, and we get that token from this code. Without it we can't revoke on delete.
- Apple accounts with no email now work too.

**3. Google login on iPhone**
- iOS client ID (bundle com.daizo.app): `767903745715-drmqg33t25j26vt5prfjtrkjeiqi75k9.apps.googleusercontent.com`
- URL scheme: `com.googleusercontent.apps.767903745715-drmqg33t25j26vt5prfjtrkjeiqi75k9`
- Web client ID (keep as `webClientId`): `767903745715-rt5tekcspo8sqelt02qhc5ivrrmgjmms.apps.googleusercontent.com`
- The server also accepts the CLIENT_ID from GoogleService-Info.plist.

**One thing I need from you:** to revoke with Apple, the server needs a key with **"Sign in with Apple"** ticked (Apple Developer → Keys). Is it ticked on our key 5QJMAWT5T2? If not, please make one (primary App ID com.daizo.app) and send me the .p8, Key ID and Team ID privately.

**Real responses** (from our server code on a test database; a real Apple token needs an iPhone, so Apple's check was simulated there):

First Apple sign-in, `POST /api/v1/auth/apple`, HTTP 200 (dates and empty lists left out here):
```json
{
  "success": true,
  "data": {
    "user": {
      "_id": "6b16cb0c465d6ddc628b814d",
      "name": "Riya Sen",
      "email": "riya.sen@icloud.com",
      "appleId": "001234.5f6a7b8c9d.0123",
      "avatar": null,
      "bio": "",
      "emailVerified": true,
      "role": "user",
      "isActive": true,
      "verifiedPhone": null,
      "needsName": false,
      "profileComplete": false
    },
    "token": "eyJhbGciOiJIUzI1NiIs..."
  }
}
```

Fake or expired Apple token, HTTP 401:
```json
{ "success": false, "message": "Apple sign-in could not be verified. Please try again." }
```

Delete account, `DELETE /api/v1/users/me`, HTTP 200:
```json
{ "success": true }
```

Same token afterwards, `GET /api/v1/auth/me`, HTTP 401:
```json
{ "success": false, "message": "This account has been deleted.", "code": "ACCOUNT_DELETED" }
```

The other member's balances afterwards (`GET /groups/:id/balances`, part of it), with the amount unchanged:
```json
{ "user": { "_id": "6b16cb0c465d6ddc628b814d", "name": "Deleted user", "email": null }, "net": 600 }
```

Also: what is the MSG91 link for? This morning you said Firebase does the SMS now.
