# SocialHub setup (one time, about 10 minutes)

1. In Google Drive, create a new Google Sheet named **SocialHub Data**.
2. In that sheet: **Extensions > Apps Script**. Delete what's there, paste all of `backend/Code.gs`, and save.
3. In the Apps Script editor, pick the function **setup** in the toolbar and press **Run**. Approve the permissions prompt (it's your own script).
4. **Deploy > New deployment**, type **Web app**. Execute as: **Me**. Who has access: **Anyone**. Deploy and copy the Web app URL.
5. Send that URL to Claude (or paste it into `app/config.js` as `API_URL`).
6. Open the app and sign in with your name and a PIN. **The first person to sign in becomes the owner.** Do this right away.

After that, add crew from **Owner > Crew** with a starting PIN each, and share the app link.
