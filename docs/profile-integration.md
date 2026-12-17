# Manage Profile — CH-101 (UC03)

Profile page and API for **Customer, Distributor and Administrator**, following UCS v1.2 section 2.3:
view and edit the profile, avatar stored on the server, preferred genres (Customer, input of UC23)
and change password. Depends on CH-53 / SCRUM-70 (accounts, sessions) and CH-65 / SCRUM-82 (design tokens,
shared components).

## HTTP contract (mounted at `/api/v1/profile`)

Every route needs the session cookie. Unsafe methods also need an allowed `Origin` and the
`X-CSRF-Token` header (same rules as `/auth`). Errors are `{ error: { code } }`; validation errors
add `fields` and never echo submitted values.

- `GET /` → 200 `{ profile }`
- `PATCH /` → 200 `{ profile }` · 400 `VALIDATION_FAILED` / `INVALID_GENRE`
- `PUT /avatar` (raw image body: jpeg, png or webp) → 200 `{ avatarVersion }` · 400 `INVALID_IMAGE` · 413 `PAYLOAD_TOO_LARGE` · 415 `UNSUPPORTED_MEDIA_TYPE` · 502 `AVATAR_STORAGE_UNAVAILABLE` · 504 `AVATAR_STORAGE_TIMEOUT` (file store failed or timed out; the web app also scales the image down to 512 px before upload)
- `DELETE /avatar` → 204 (idempotent)
- `GET /avatar` → the caller's own image, or 404 `AVATAR_NOT_FOUND`
- `POST /password` → 204 · 400 `CURRENT_PASSWORD_INCORRECT` / `PASSWORD_UNCHANGED` / `VALIDATION_FAILED` (new password must follow the UC01 A2 rule, the same as registration)

`profile` = `{ id, role, email, fullName, phone, avatarVersion, createdAt, distributor, preferredGenreIds, genreOptions }`.
`distributor` is `{ companyName, representativeName, taxCode, approvalStatus, rejectionReason }` for a
Distributor and `null` otherwise. `preferredGenreIds` / `genreOptions` are empty for non-Customers.
The password hash and the avatar's file path are never returned.

### Editable fields (`PATCH /`, all bodies `.strict()`): UC03 step 2

- Customer: `fullName`, `phone`, `preferredGenreIds` (optional; replaces the whole set). Email read-only.
- Distributor: `representativeName`, `phone` (the company phone). Email, company name and tax code read-only.
- Administrator: `fullName` (the display name). Email and role read-only.
- The avatar is the third editable item for every role (see below).

Anything else (`email`, `role`, `status`, `taxCode`, `avatarPath`, a field of another role) is a 400.
One request is one transaction: an unknown genre id rolls the name and phone back too.
UC03 special requirement "Data Integrity": email and tax code can never be changed here.
A Distributor that is `PENDING_APPROVAL` or `REJECTED` can edit exactly like an approved one; the
approval status only restricts the Distributor Portal (UC11-UC14).

### Avatar

- Body is the raw file (`Content-Type: image/jpeg`, `image/png` or `image/webp`), under 5 MB (UC03
  step 4; exactly 5 MB is refused). The type is decided from the first bytes (magic numbers), not from the header or the
  file name.
- The header shows the avatar (or the initial) and the name, and links to the profile. If the file
  is missing (for example, saved under `uploads/` on another machine), the initial is shown.
- A change of the avatar alone does not send or validate the text fields.
- On the page the avatar is chosen (preview) or removed and is **saved together with the other
  fields by "Lưu thay đổi"**: the text fields are sent first, then the avatar. If the avatar is
  rejected (UC03 A1) the previous avatar is kept and the message is shown.
- Stored as `<userId>-<uuid>.<ext>` in the private Supabase Storage bucket `SUPABASE_AVATAR_BUCKET`
  (default `avatars`) when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set, so the file stays
  with the project, not the machine. Without them the file is kept in `AVATAR_DIR`
  (default `<repo>/uploads/avatars`, git-ignored). Only the file name is kept in
  `users.avatar_path`. Replacing or removing deletes the old file.
- Served only to its owner through `GET /avatar` with `nosniff` and a sandbox CSP. The client adds
  `?v=<avatarVersion>`, which changes on every upload, so the browser cache never shows a stale image.
- Production: use Supabase Storage, or point `AVATAR_DIR` at a persistent volume. nginx allows 6 MB bodies on `/api/`.

### Change password

Verifies the current password, validates the new one with the strength rule of UC01 A2 (8+
characters, at least 1 uppercase letter, 1 number and 1 special character; at most 72 bytes) and a
matching confirmation, rejects a new password equal to the old one, then in **one transaction** stores the new
hash, releases the seat holds of every other session of the user (the same hook as logout) and
revokes those sessions. The current session stays signed in. If the hook fails, nothing changes.
On the page this is the "Đổi mật khẩu" tab (UC03 A2); both tabs stay mounted so nothing typed is lost.

## Database

**No migration needed.** Already in `db/migrations/001` and `002`: `users.avatar_path`, `users.phone`,
`users.full_name`, `distributor_profiles.*`, `user_genre_preferences`.

## Fixes made along the way (existing code)

1. `registerCustomer` / `registerDistributor` accepted `phone` but never stored it, so a profile
   would always show an empty phone. `insertUser` now stores it, and the API phone rule is the DB
   CHECK (`^0[0-9]{9}$`; the old rule allowed 9-15 characters, which would have become a 500).
2. `databaseId` ran `BigInt()` even when the regex had failed, so a non-numeric id threw (500)
   instead of failing validation (400). Genre ids come from the client, so this is fixed at the source.

## Notes against UCS v1.2

1. The ticket text says "personal or company data"; UC03 step 2 is more precise and is what is
   implemented: a Distributor edits **Rep Name and Company Phone** (not the company name or full
   name), an Administrator edits **only the Display Name** (no phone). To allow more, extend the
   schema in `profile.types.ts` and `updateDistributorProfile`.
2. Texts: the UCS quotes messages in English; `profileValidation.ts` holds their Vietnamese
   rendering (UC03 step 6, A1, A2; UC01 A2 for the phone and password rules).
3. UC01 A2 requires the same password strength at registration, but the existing registration code
   only checks 8+ characters. Change Password enforces the full rule; aligning UC01 is a separate fix.
4. UC24 A3 ("You have unsaved changes. Log out anyway?") is not done: it belongs to Log Out and needs
   a shared dirty-form flag. The Profile form already knows when it is dirty.
5. Step 1 (open the profile from the avatar/name in the header) is done since SCRUM-185; the
   "Hồ sơ" link stays as well.
6. The `genres` table has no reference seed (only `database/seeds/demo.sql` fills it), so on a clean
   database the Customer sees "Hiện chưa có thể loại nào để chọn". Genre seeding belongs to the catalogue.
7. Not done: rate limiting of the current-password check (`login_attempts`, open item 1 of
   `accounts-integration.md`).

## Verification

```bash
npm ci && npm run lint && npm run format:check && npm run typecheck
TEST_DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/cinehub_test npm test
```

`avatar.storage.test.ts` and `profile.types.test.ts` need no database. `profile.http.test.ts` builds
a random schema (001 fixture plus the two genre tables) and a temporary avatar directory.
