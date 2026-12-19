# Shuffles.88 platform (backend + website)

One Node.js app that serves both the API and the website pages. Node 22.13+, Express, SQLite (one file, easy to back up). Dates are stored in UTC; default time zone Africa/Lagos, currency NGN. Prices are stored in kobo (₦5,000 = 500000).

## Run it
1. `npm install`
2. Copy `.env.example` to `.env` and fill it in on the server (never share or commit it).
3. `npm test` runs 194 automated checks (fake Paystack, fake email, simulated browser). No money or internet needed.
4. `node --env-file=.env server.js`, then open the site. Log in with the `ADMIN_EMAIL` and `ADMIN_PASSWORD` you set.
5. Admin > Settings: set the monthly and per-session prices. Until you do, payment buttons stay disabled.

## Pages (in `public/`)
Home, About, Articles, Create account, Log in, Reset password, Verify email, Member dashboard, Payment result, Admin dashboard (Overview, Members, Attendance, Payments, Birthdays, Reports, Articles, Chat moderation, Data & privacy, Settings) and Community chat.

**About page:** edit `public/about.html` for your story, names and bios (text in square brackets). Drop photos into `public/img/` named `founder.jpg`, `gm1.jpg`, `gm2.jpg`, `gm3.jpg`. Until a photo exists a grey placeholder is shown. To add more game masters, copy one `<figure>` block.

## Paystack (start with TEST keys)
- Dashboard > Settings > API Keys: put the TEST secret key in `PAYSTACK_SECRET_KEY`.
- Set the webhook URL to `https://YOUR-DOMAIN/api/paystack/webhook`.
- Going live = replace the key and webhook URL. No code changes.
- A payment is only marked successful by a signed Paystack webhook or a server-side verify call, with amount and currency checked.

## Email (Resend)
Create a Resend account and API key, set up your sending domain as Resend instructs, then fill `RESEND_API_KEY` and `MAIL_FROM`. Without them NO email is sent, which also means verification and reset emails will not arrive. Failed sends are logged, not retried.

## Chat
Text, emoji, six stickers, pictures, videos (mp4, webm, mov) and voice notes. Limits are admin settings (defaults 5 MB, 25 MB, 5 MB). Files are checked by their contents, not their names, and are only viewable by logged-in members. Members can delete their own messages, report messages and block members. Admins can delete messages, mute members and review reports. New messages appear within about 4 seconds (the page checks regularly); the nav bar shows an unread count.

## Security built in
Server-side validation, hashed passwords, signed login cookies, role checks on every admin route, login and upload rate limits, a strict content-security policy and other security headers, audit log of admin actions, consent recorded at registration.

## Articles (partnerships, news, announcements, events)
- **Public page** `/articles.html` lists published articles with category filters (All, Partnerships, News, Announcements, Events). Each opens at `/article.html?id=...`. Pinned articles stay at the top.
- **Admin > Articles:** write, edit, delete, publish or hide (draft) any article. Fields: title, category, short summary, text (a blank line starts a new paragraph), partner name and website (shown as a "Visit" button), optional cover picture, who can read it (anyone, or members only), and "pin to top".
- **Notify members:** tick the box when publishing and every active member gets an in-app notification, once (saving again never repeats it).
- Article text is plain text, shown safely: markup and scripts typed into an article are displayed as ordinary words and never run. Partner links must start with http:// or https://.
- Cover pictures of published public articles can be seen by anyone; drafts and members-only pictures stay private.

## Free (complimentary) premium
Admin > Members > View > "Give free premium": choose 1 to 366 days and an optional reason. It is recorded as a ₦0 payment, so reminders, expiry, reports and attendance treat the member as premium, but it never counts as revenue. A second grant adds on after the first. "End free premium" stops it immediately. The member is notified and every grant is in the audit log.

## Backups
- A backup (a safe copy of the database plus all uploaded files) is made automatically every night after 2am Lagos time, and on demand under Admin > Data & privacy. The newest 14 are kept (change in Settings).
- Backups go to `BACKUP_DIR` (default `./backups`). Set it to a different disk or mounted volume if you can.
- **A backup on the same server does not protect you if you lose the server.** Download one regularly from Admin > Data & privacy, or copy the backup folder elsewhere on a schedule (for example with `rclone` or `rsync`, or your host's snapshot feature).
- Backups contain personal data. Keep them private.
- **To restore:** stop the app, replace `data/shuffles.db` with the backup's `shuffles.db`, replace `data/uploads` with the backup's `uploads` folder, then start the app. Anyone erased since that backup comes back, so erase them again (the audit log lists erasures).

## Data protection tools
- **Members can** download all their data (`Download my data`) and delete their own account (password required).
- **Admins can** export a member's data (for a request by email) and erase a member's personal data (type the member ID to confirm), from Members > View.
- **What erasing does:** removes name, email, phone, birth date, picture, chat messages and their media files, notifications and consent record; the account can never log in again. Payment and attendance records are kept, with no name attached, because financial records usually must be kept.
- **Automatic clean-up (daily, all adjustable in Settings; 0 = keep forever):** chat messages older than 365 days, notifications older than 90 days, sign-ups never verified after 7 days, log entries older than 3 years, and uploads that were never sent. It never deletes payments or attendance.
- **Members to review:** the Data & privacy tab lists members with no check-in or payment for 24 months so you can decide whether to erase them.
- These defaults are my suggestions, not legal advice. Ask a lawyer or accountant how long you must keep payment records and what your privacy notice should say under Nigerian data-protection law.

## Known limits (stated plainly)
- Not yet tested against the real Paystack or Resend, or on real phones and browsers. Please click through every screen on a phone and make one test-mode payment.
- Chat uses regular refreshing, not instant push. That is fine for a community this size.
- Photos and chat media live on the server disk (`data/uploads`), so you need hosting with a persistent disk.
- Deleted chat messages are hidden at once and their files are removed by the daily clean-up or erasure.
- Restoring a backup is a manual procedure (above).
- Put the app behind HTTPS (your host, or a proxy such as Caddy) before launch.
- Optional extras from your brief (QR check-in, loyalty, referrals, leaderboards) are NOT included, pending your approval.
